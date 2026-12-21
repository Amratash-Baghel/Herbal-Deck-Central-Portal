import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";
import { NextResponse } from "next/server";

/**
 * Next.js 16 "proxy" convention (formerly `middleware`). Runs before requests
 * to keep the Supabase session fresh and enforce coarse route protection.
 */
export async function proxy(request: NextRequest) {
  if (process.env.NODE_ENV === "development" && request.nextUrl.pathname === "/preview/chat") {
    return NextResponse.next();
  }
  // Vercel Cron calls these with `Authorization: Bearer <CRON_SECRET>` and no
  // session cookie; the login redirect would stop them before they run. Each
  // cron route checks the secret itself and refuses everything else.
  if (request.nextUrl.pathname.startsWith("/api/cron/")) {
    return NextResponse.next();
  }
  return await updateSession(request);
}

export const config = {
  /**
   * Run on all paths except Next.js internals and static assets. This keeps the
   * auth session fresh everywhere the user actually navigates.
   */
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
