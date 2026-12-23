export default function HomePage() {
  return (
    <main
      style={{
        fontFamily: "system-ui, sans-serif",
        padding: "2.5rem",
        maxWidth: 640,
        margin: "0 auto",
      }}
    >
      <h1 style={{ marginBottom: "0.5rem" }}>Dellivery NDR Rescue</h1>
      <p style={{ color: "#475569", marginBottom: "1.5rem" }}>
        Choose a workspace to open:
      </p>
      <div style={{ display: "flex", gap: "1rem", flexWrap: "wrap" }}>
        <a
          href="/chat"
          style={{
            padding: "0.75rem 1.25rem",
            background: "#075e54",
            color: "#fff",
            borderRadius: 8,
            textDecoration: "none",
            fontWeight: 600,
          }}
        >
          Customer Chat (/chat)
        </a>
        <a
          href="/dashboard"
          style={{
            padding: "0.75rem 1.25rem",
            background: "#0f172a",
            color: "#fff",
            borderRadius: 8,
            textDecoration: "none",
            fontWeight: 600,
          }}
        >
          Team Dashboard (/dashboard)
        </a>
      </div>
    </main>
  );
}
