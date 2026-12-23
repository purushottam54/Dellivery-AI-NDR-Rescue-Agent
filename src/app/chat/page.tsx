"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

interface ChatMsg {
  id: string;
  sender: "customer" | "agent" | "ops";
  body: string;
  created_at: string;
}

interface SampleShipment {
  awb: string;
  brand: string;
  reason_code: string;
  preferred_language: string | null;
}

export default function CustomerChatPage() {
  const [awbInput, setAwbInput] = useState("");
  const [sampleShipments, setSampleShipments] = useState<SampleShipment[]>([]);
  const [convId, setConvId] = useState<string | null>(null);
  const [activeAwb, setActiveAwb] = useState("");
  const [activeBrand, setActiveBrand] = useState("");
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [text, setText] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/chat/start")
      .then((r) => r.json())
      .then((d: { shipments?: SampleShipment[] }) => {
        if (d.shipments) setSampleShipments(d.shipments);
      })
      .catch(() => {});
  }, []);

  // Poll for ops replies every 4 seconds while a chat is open
  useEffect(() => {
    if (!convId) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch(`/api/chat/${convId}/messages`);
        if (res.ok) {
          const data = (await res.json()) as { messages?: ChatMsg[] };
          if (data.messages) setMessages(data.messages);
        }
      } catch {
        // ignore transient poll errors
      }
    }, 4000);
    return () => clearInterval(timer);
  }, [convId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function startChat(awbToStart: string) {
    setError("");
    setLoading(true);
    try {
      const res = await fetch("/api/chat/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ awb: awbToStart }),
      });
      const data = (await res.json()) as {
        conversation_id?: string;
        awb?: string;
        brand?: string;
        messages?: ChatMsg[];
        error?: string;
      };
      if (!res.ok || !data.conversation_id) {
        setError(data.error ?? "Could not start chat");
        return;
      }
      setConvId(data.conversation_id);
      setActiveAwb(data.awb ?? awbToStart);
      setActiveBrand(data.brand ?? "Dellivery");
      setMessages(data.messages ?? []);
    } catch {
      setError("Network error starting chat");
    } finally {
      setLoading(false);
    }
  }

  async function sendMessage(e: FormEvent) {
    e.preventDefault();
    if (!convId || !text.trim() || loading) return;
    const msgText = text.trim();
    const optimisticMsg: ChatMsg = {
      id: `optimistic-${Date.now()}`,
      sender: "customer",
      body: msgText,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticMsg]);
    setText("");
    setError("");
    setLoading(true);
    try {
      const res = await fetch(`/api/chat/${convId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: msgText }),
      });
      const data = (await res.json()) as {
        messages?: ChatMsg[];
        error?: string;
      };
      if (!res.ok) {
        setError(data.error ?? "Failed to send");
        return;
      }
      if (data.messages) setMessages(data.messages);
    } catch {
      setError("Network error sending message");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "#d1d7db",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        fontFamily: "system-ui, sans-serif",
        padding: "1rem",
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 460,
          height: "88vh",
          background: "#efeae2",
          borderRadius: 14,
          overflow: "hidden",
          display: "flex",
          flexDirection: "column",
          boxShadow: "0 10px 30px rgba(0,0,0,0.18)",
        }}
      >
        {/* WhatsApp-style header */}
        <header
          style={{
            background: "#075e54",
            color: "#fff",
            padding: "0.85rem 1rem",
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <div>
            <div style={{ fontWeight: 700, fontSize: "1rem" }}>
              {convId ? `${activeBrand} · Dellivery` : "Dellivery Delivery Support"}
            </div>
            <div style={{ fontSize: "0.75rem", opacity: 0.85 }}>
              {convId ? `AWB: ${activeAwb}` : "Enter an AWB to start customer chat"}
            </div>
          </div>
          {convId && (
            <button
              type="button"
              onClick={() => {
                setConvId(null);
                setMessages([]);
                setError("");
              }}
              style={{
                background: "rgba(255,255,255,0.18)",
                color: "#fff",
                border: "none",
                borderRadius: 6,
                padding: "0.35rem 0.65rem",
                cursor: "pointer",
                fontSize: "0.78rem",
              }}
            >
              Switch AWB
            </button>
          )}
        </header>

        {!convId ? (
          <div style={{ padding: "1.25rem", overflowY: "auto", flex: 1 }}>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (awbInput.trim()) void startChat(awbInput.trim());
              }}
              style={{ display: "flex", gap: 8, marginBottom: "1rem" }}
            >
              <input
                type="text"
                placeholder="Enter AWB (e.g. DLVSAMPLE...)"
                value={awbInput}
                onChange={(e) => setAwbInput(e.target.value)}
                style={{
                  flex: 1,
                  padding: "0.6rem 0.75rem",
                  borderRadius: 8,
                  border: "1px solid #cbd5e1",
                }}
              />
              <button
                type="submit"
                disabled={loading}
                style={{
                  background: "#075e54",
                  color: "#fff",
                  border: "none",
                  borderRadius: 8,
                  padding: "0.6rem 1rem",
                  fontWeight: 600,
                  cursor: "pointer",
                }}
              >
                Start
              </button>
            </form>

            {error && (
              <p style={{ color: "#dc2626", fontSize: "0.85rem" }}>{error}</p>
            )}

            {sampleShipments.length > 0 && (
              <div>
                <p
                  style={{
                    fontSize: "0.8rem",
                    color: "#475569",
                    marginBottom: 8,
                    fontWeight: 600,
                  }}
                >
                  Recent synced open NDRs:
                </p>
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {sampleShipments.map((s) => (
                    <button
                      key={s.awb}
                      type="button"
                      onClick={() => void startChat(s.awb)}
                      style={{
                        textAlign: "left",
                        padding: "0.6rem 0.75rem",
                        background: "#fff",
                        border: "1px solid #e2e8f0",
                        borderRadius: 8,
                        cursor: "pointer",
                        fontSize: "0.83rem",
                      }}
                    >
                      <strong>{s.awb}</strong> · {s.brand} ({s.reason_code})
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : (
          <>
            {/* Message list */}
            <div
              style={{
                flex: 1,
                overflowY: "auto",
                padding: "1rem",
                display: "flex",
                flexDirection: "column",
                gap: "0.55rem",
              }}
            >
              {messages.map((m) => {
                const isCustomer = m.sender === "customer";
                return (
                  <div
                    key={m.id}
                    style={{
                      alignSelf: isCustomer ? "flex-end" : "flex-start",
                      maxWidth: "80%",
                      background: isCustomer ? "#d9fdd3" : "#ffffff",
                      padding: "0.55rem 0.75rem",
                      borderRadius: 10,
                      boxShadow: "0 1px 2px rgba(0,0,0,0.08)",
                      fontSize: "0.9rem",
                      lineHeight: 1.4,
                    }}
                  >
                    {!isCustomer && (
                      <div
                        style={{
                          fontSize: "0.7rem",
                          fontWeight: 700,
                          color: m.sender === "ops" ? "#0369a1" : "#075e54",
                          marginBottom: 2,
                        }}
                      >
                        {m.sender === "ops" ? "Support Desk" : "Dellivery Assistant"}
                      </div>
                    )}
                    <div>{m.body}</div>
                    <div
                      style={{
                        fontSize: "0.68rem",
                        color: "#64748b",
                        textAlign: "right",
                        marginTop: 4,
                      }}
                    >
                      {new Date(m.created_at).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </div>
                  </div>
                );
              })}
              {loading && (
                <div
                  style={{
                    alignSelf: "flex-start",
                    background: "#ffffff",
                    padding: "0.5rem 0.85rem",
                    borderRadius: 10,
                    boxShadow: "0 1px 2px rgba(0,0,0,0.08)",
                    fontSize: "0.85rem",
                    color: "#64748b",
                    fontStyle: "italic",
                  }}
                >
                  typing...
                </div>
              )}
              <div ref={bottomRef} />
            </div>

            {error && (
              <div
                style={{
                  background: "#fee2e2",
                  color: "#b91c1c",
                  padding: "0.4rem 0.75rem",
                  fontSize: "0.8rem",
                }}
              >
                {error}
              </div>
            )}

            {/* Message composer */}
            <form
              onSubmit={sendMessage}
              style={{
                background: "#f0f2f5",
                padding: "0.65rem",
                display: "flex",
                gap: 8,
              }}
            >
              <input
                type="text"
                placeholder="Type a message..."
                value={text}
                onChange={(e) => setText(e.target.value)}
                disabled={loading}
                style={{
                  flex: 1,
                  padding: "0.6rem 0.85rem",
                  borderRadius: 20,
                  border: "none",
                  outline: "none",
                  fontSize: "0.92rem",
                }}
              />
              <button
                type="submit"
                disabled={loading || !text.trim()}
                style={{
                  background: "#075e54",
                  color: "#fff",
                  border: "none",
                  borderRadius: 20,
                  padding: "0.6rem 1.1rem",
                  fontWeight: 600,
                  cursor: loading ? "not-allowed" : "pointer",
                }}
              >
                Send
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}
