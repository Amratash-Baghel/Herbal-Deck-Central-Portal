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
    <button
      type="submit"
      disabled={pending}
      className="mt-2 min-h-11 w-full rounded-full bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground shadow-sm transition hover:opacity-90 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-60"
    >
      {pending ? "Signing in…" : "Sign in"}
    </button>
  );
}

export default function LoginPage() {
  const [state, formAction] = useActionState(login, initialState);

  return (
    <AuthShell
      title="Herbal Deck"
      subtitle="Sign in to the employee portal"
      footer="Accounts are provisioned by an administrator. Contact your admin if you need access."
    >
        <form action={formAction} className="flex flex-col gap-4">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="email" className="text-sm font-medium">
              Email
            </label>
            <input
              id="email"
              name="email"
              type="email"
              autoComplete="email"
              required
              placeholder="you@herbaldeck.com"
              className="min-h-11 rounded-full border bg-background px-4 py-2 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="password" className="text-sm font-medium">
                Password
              </label>
              {/* Negative margin keeps the row's visual height unchanged
                  while the link itself is a full 44px touch target. */}
              <Link
                href="/forgot-password"
                className="-my-3 inline-flex min-h-11 items-center rounded-lg px-1 text-xs font-medium text-brand-link transition hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
              className="min-h-11 rounded-full border bg-background px-4 py-2 text-sm outline-none transition focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>

          {state.error && (
            <p
              role="alert"
              className="rounded-2xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300"
            >
              {state.error}
            </p>
          )}

          <SubmitButton />
        </form>
    </AuthShell>
  );
}
