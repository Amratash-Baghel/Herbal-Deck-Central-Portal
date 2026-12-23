import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { mustSignInAgain } from "@/lib/sign-in-again";

/**
 * Refreshes the Supabase auth session on every request and enforces coarse
 * route protection:
 *   - Unauthenticated users are redirected to /login (except on public routes).
 *   - Authenticated users visiting /login are sent to the dashboard.
 *
 * This runs in the Edge middleware. Fine-grained, per-row data access is still
 * enforced by Row Level Security in the database.
 */
export async function updateSession(request: NextRequest) {
  // Expose the current path to Server Components (for passive activity logging).
  // Setting it on the forwarded request headers is the supported way to read a
  // pathname from a layout, which otherwise doesn't receive it.
  request.headers.set("x-pathname", request.nextUrl.pathname);

  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // IMPORTANT: do not run code between createServerClient and getClaims().
  // getClaims() refreshes an expired session like getUser() does, but then
  // verifies the JWT locally against the project's published signing keys
  // instead of asking the Auth server — one network round trip saved on every
  // request. (With legacy symmetric keys it falls back to the Auth server, so
  // it is never slower than getUser().)
  const { data } = await supabase.auth.getClaims();
  let user = data?.claims ?? null;
  // Not on /auth: a recovery link needs the cookies signOut would clear.
  if (user && !request.nextUrl.pathname.startsWith("/auth") && mustSignInAgain(user)) {
    // Ends this session and clears its cookies (through setAll above).
    await supabase.auth.signOut({ scope: "local" });
    user = null;
  }

  const { pathname } = request.nextUrl;
  // Public routes: the login screen, the "forgot password" request page, and
  // everything under /auth (the recovery-link confirm handler + sign-out).
  // Note: /reset-password is intentionally NOT public — you reach it only with
  // the temporary session the recovery link establishes.
  const isPublicRoute =
    pathname === "/login" ||
    pathname === "/forgot-password" ||
    pathname.startsWith("/auth");

  // Not signed in and trying to reach a protected route → go to login.
  if (!user && !isPublicRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    const redirect = NextResponse.redirect(url);
    supabaseResponse.cookies.getAll().forEach((cookie) => redirect.cookies.set(cookie));
    return redirect;
  }

  // Already signed in but on the login page → go to the dashboard. Only if the
  // account is still active: the pages send a deactivated one (or one whose
  // profile can't be read) back here, and the two redirects would never end.
  if (user && pathname === "/login") {
    const { data: profile } = await supabase
      .from("profiles").select("deactivated_at").eq("id", user.sub).maybeSingle();
    if (profile && !profile.deactivated_at) {
      const url = request.nextUrl.clone();
      url.pathname = "/dashboard";
      return NextResponse.redirect(url);
    }
  }

  return supabaseResponse;
}
