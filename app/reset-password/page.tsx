import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth-shell";
import { ResetPasswordForm } from "@/components/reset-password-form";
import { createClient } from "@/lib/supabase/server";

/**
 * Set-a-new-password screen. Only reachable with the session the recovery link
 * established (via `/auth/confirm`); without it, we send the user back to
 * request a fresh link rather than show a form they couldn't submit.
 */
export default async function ResetPasswordPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/forgot-password?error=expired");

  return (
    <AuthShell title="Choose a new password" subtitle="Enter and confirm your new password below.">
      <ResetPasswordForm />
    </AuthShell>
  );
}
