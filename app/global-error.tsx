"use client";

/** Last resort, when the page frame itself fails. It replaces the root layout, so it brings its own styles. */
export default function GlobalError({ retry }: { retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", display: "grid", placeItems: "center", minHeight: "100vh", margin: 0 }}>
        <div role="alert" style={{ textAlign: "center", padding: 24 }}>
          <title>Something went wrong</title>
          <h1 style={{ fontSize: 20 }}>The portal couldn&apos;t load</h1>
          <button type="button" onClick={() => retry()} style={{ padding: "8px 16px", fontSize: 14 }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
