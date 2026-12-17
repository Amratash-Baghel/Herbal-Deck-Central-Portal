import { AuthShell } from "@/components/auth-shell";
import { ForgotPasswordForm } from "@/components/forgot-password-form";
import { createClient } from "@/lib/supabase/server";

/**
 * Forgot / change password — request a reset link by email. Public, and also
 * reachable while signed in (the "Change password" link), in which case we
 * pre-fill the current account's email.
 */
export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <AuthShell
      title="Reset your password"
      subtitle="We'll email you a link to set a new password."
      notice={
        error === "expired" ? (
          <p
            role="alert"
            className="mb-4 rounded-2xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300"
          >
            That reset link has expired or was already used. Request a new one
            below.
          </p>
        ) : null
      }
    >
      <ForgotPasswordForm defaultEmail={user?.email ?? undefined} />
    </AuthShell>
  );
}
