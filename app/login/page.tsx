"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import { login, type LoginState } from "./actions";
import { AuthShell } from "@/components/auth-shell";

const initialState: LoginState = { error: null };

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="s23-btn mt-2">
      {pending ? "Signing in…" : "Sign in"}
    </button>
  );
}

export default function LoginPage() {
  const [state, formAction] = useActionState(login, initialState);

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to the Herbal Deck employee portal."
      footer="Accounts are provisioned by an administrator. Contact your admin if you need access."
    >
      <form action={formAction} className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <label htmlFor="email" className="s23-label">
            Email
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            placeholder="you@herbaldeck.com"
            aria-describedby={state.error ? "login-error" : undefined}
            className="s23-field"
          />
        </div>

        <div className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <label htmlFor="password" className="s23-label">
              Password
            </label>
            {/* Negative margin keeps the row's height while the link stays a 44px touch target. */}
            <Link
              href="/forgot-password"
              className="-my-3 inline-flex min-h-11 items-center rounded-lg px-1 text-[13px] font-medium text-brand-link transition hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Forgot password?
            </Link>
          </div>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            placeholder="••••••••"
            aria-describedby={state.error ? "login-error" : undefined}
            className="s23-field"
          />
        </div>

        {state.error && (
          <p id="login-error" role="alert" className="s23-alert">
            {state.error}
          </p>
        )}

        <SubmitButton />
      </form>
    </AuthShell>
  );
}
