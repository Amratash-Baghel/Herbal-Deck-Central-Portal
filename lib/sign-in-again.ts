/**
 * Everyone signs in again for the Studio 23 release: from this moment, a session
 * whose sign-in is older than it is ended (lib/supabase/middleware.ts). Move it
 * forward to do the same again. Sign-ins after it are not affected.
 */
export const SIGN_IN_AGAIN_AT = Date.parse("2026-12-22T18:05:00+05:30");

/**
 * `amr` in the session's verified claims says when the person actually signed
 * in; refreshing a token keeps it. With no such time the session is left alone,
 * so a change in the token's shape can never lock people out in a loop.
 */
export function mustSignInAgain(
  claims: { amr?: unknown } | null | undefined,
  now = Date.now(),
  cutoff = SIGN_IN_AGAIN_AT,
): boolean {
  if (now < cutoff || !Array.isArray(claims?.amr)) return false;
  const times = claims.amr
    .map((m: { timestamp?: unknown } | string | null) => (typeof m === "object" ? Number(m?.timestamp) : NaN))
    .filter((t) => t > 0);
  return times.length > 0 && Math.max(...times) * 1000 < cutoff;
}
