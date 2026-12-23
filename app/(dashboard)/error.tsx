"use client";

/** A page that fails shows this inside the portal; the sidebar keeps working. */
export default function PageError({ retry }: { retry: () => void }) {
  return (
    <div role="alert" className="rounded-2xl border bg-card p-6 shadow-sm">
      <h1 className="text-base font-semibold tracking-tight">This page couldn&apos;t load</h1>
      <p className="mt-1 text-sm text-muted-foreground">Try again. If it keeps happening, tell your manager which page it was.</p>
      <button
        type="button"
        onClick={() => retry()}
        className="mt-4 rounded-xl bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-90"
      >
        Try again
      </button>
    </div>
  );
}
