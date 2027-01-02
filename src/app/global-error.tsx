"use client";

/**
 * Root error boundary — renders when the root layout itself throws.
 * It must be fully self-contained (no layout, no providers, no Node APIs) because the tree
 * above it failed, which is precisely how a Pages deployment ends up showing the browser
 * error page instead of an app screen.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: "#f8fafc", fontFamily: "system-ui, sans-serif" }}>
        <main style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ maxWidth: 460, width: "100%", background: "#fff", border: "1px solid #fecdd3", borderRadius: 16, padding: 24 }}>
            <h1 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "#be123c" }}>The application could not start</h1>
            <p style={{ marginTop: 8, fontSize: 13, lineHeight: 1.6, color: "#475569" }}>
              {error?.message || "Unexpected error"}
            </p>
            <button
              type="button"
              onClick={reset}
              style={{ marginTop: 16, background: "#1d4ed8", color: "#fff", border: 0, borderRadius: 12, padding: "10px 16px", fontSize: 13, fontWeight: 700, cursor: "pointer" }}
            >
              Retry
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
