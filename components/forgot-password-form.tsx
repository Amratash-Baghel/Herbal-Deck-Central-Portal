"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import Link from "next/link";
import {
  requestPasswordReset,
  type ResetRequestState,
} from "@/app/forgot-password/actions";

const initial: ResetRequestState = { error: null, success: null };

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="s23-btn mt-2"
    >
      {pending ? "Sending…" : "Send reset link"}
    </button>
  );
}

/**
 * Request-a-reset form. Emails the account a recovery link; works whether the
 * person is signed in (changing their password) or locked out (forgot it). The
 * email is pre-filled when we already know who's asking.
 */
export function ForgotPasswordForm({ defaultEmail }: { defaultEmail?: string }) {
  const [state, formAction] = useActionState(requestPasswordReset, initial);

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <label htmlFor="email" className="s23-label">
          Account email
        </label>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          required
          defaultValue={defaultEmail}
          placeholder="you@herbaldeck.com"
          className="s23-field"
        />
      </div>

      {state.error && (
        <p
          role="alert"
          className="s23-alert"
        >
          {state.error}
        </p>
      )}
      {state.success && (
        <p
          role="status"
          className="s23-note"
        >
          {state.success}
        </p>
      )}

      {!state.success && <SubmitButton />}

      <Link prefetch={false}
        href="/login"
        className="-my-2 inline-flex min-h-11 items-center justify-center rounded-lg text-[13px] font-medium text-muted-foreground transition hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Back to sign in
      </Link>
    </form>
  );
}
