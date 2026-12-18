"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import {
  updatePassword,
  type UpdatePasswordState,
} from "@/app/reset-password/actions";

const initial: UpdatePasswordState = { error: null };

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="s23-btn mt-2"
    >
      {pending ? "Saving…" : "Set new password"}
    </button>
  );
}

const inputClass =
  "s23-field";

/** New-password form, submitted to the updatePassword action. */
export function ResetPasswordForm() {
  const [state, formAction] = useActionState(updatePassword, initial);

  return (
    <form action={formAction} className="flex flex-col gap-5">
      <div className="flex flex-col gap-2">
        <label htmlFor="password" className="s23-label">
          New password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          placeholder="At least 8 characters"
          className={inputClass}
        />
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="confirm" className="s23-label">
          Confirm new password
        </label>
        <input
          id="confirm"
          name="confirm"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          placeholder="Re-enter your new password"
          className={inputClass}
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

      <SubmitButton />
    </form>
  );
}
