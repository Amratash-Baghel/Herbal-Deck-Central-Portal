"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";

export interface LoginState {
  error: string | null;
}

/**
 * Server Action: sign in with email + password via Supabase Auth.
 *
 * On success the session cookie is set and the user is redirected to the
 * dashboard. On failure a friendly error message is returned to the form.
 * There is intentionally no sign-up action — accounts are created by admins.
 */
export async function login(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    return { error: "Please enter both your email and password." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    return { error: "Incorrect email or password. Please try again." };
  }

  // Say so, rather than sending them back to an empty form (lib/auth.ts would).
  const { data: profile, error: unread } = await supabase
    .from("profiles").select("deactivated_at").eq("id", data.user.id).maybeSingle();
  if (!unread && (!profile || profile.deactivated_at)) {
    await supabase.auth.signOut({ scope: "local" });
    return { error: "This account is no longer active. Contact your admin if you need access." };
  }

  revalidatePath("/", "layout");
  redirect("/dashboard");
}
