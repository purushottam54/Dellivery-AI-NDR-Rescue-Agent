"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

interface Metrics {
  totalShipments: number;
  contactedCount: number;
  resolvedCount: number;
  rescuedCount: number;
  rescuedPct: number;
  avgResolveMinutes: number | null;
  costPerRescuedInr: number | null;
  costAssumptions?: {
    perMessageInr: number;
    perHandoverInr: number;
    llmDeterministicNote: string;
  };
  rtoCount: number;
  handoverCount: number;
  optOutCount: number;
}

interface ConvSummary {
  id: string;
  awb: string;
  language: string;
  status: string;
  state: string;
  taken_over_by: string | null;
  reminder_sent_at: string | null;
  updated_at: string;
  shipments:
    | {
        brand: string;
        reason_code: string;
        city: string;
        cod_amount: number;
        status: string;
        outcome: string | null;
      }
    | Array<{
        brand: string;
        reason_code: string;
        city: string;
        cod_amount: number;
        status: string;
        outcome: string | null;
      }>;
}

interface ConvDetail {
  conversation: {
    id: string;
    awb: string;
    language: string;
    status: string;
    state: string;
    taken_over_by: string | null;
    reminder_sent_at: string | null;
  };
  shipment: {
    awb: string;
    ndr_id: string;
    brand: string;
    reason_code: string;
    courier_remark: string | null;
    attempt_no: number;
    payment_mode: string;
    cod_amount: number;
    city: string;
    pincode: string;
    status: string;
    outcome: string | null;
  } | null;
  messages: Array<{
    id: string;
    sender: "customer" | "agent" | "ops";
    body: string;
    created_at: string;
  }>;
  timeline: Array<{
    id: string;
    event_type: string;
    idempotency_key: string | null;
    payload: Record<string, unknown>;
    created_at: string;
  }>;
}

export default function DashboardClient({ userName }: { userName: string }) {
  const router = useRouter();
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [conversations, setConversations] = useState<ConvSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ConvDetail | null>(null);

  const [statusFilter, setStatusFilter] = useState("all");
  const [reasonFilter, setReasonFilter] = useState("all");
  const [langFilter, setLangFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [replyText, setReplyText] = useState("");
  const [bookDate, setBookDate] = useState("");
  const [bookSlot, setBookSlot] = useState<"morning" | "afternoon" | "evening">("morning");
  const [banner, setBanner] = useState("");

  const loadList = useCallback(async () => {
    const qs = new URLSearchParams({
      status: statusFilter,
      reason_code: reasonFilter,
      language: langFilter,
      search,
    });
    const res = await fetch(`/api/dashboard/conversations?${qs.toString()}`);
    if (res.status === 401) {
      router.push("/login");
      return;
    }
    if (res.ok) {
      const data = (await res.json()) as {
        metrics: Metrics;
        conversations: ConvSummary[];
      };
      setMetrics(data.metrics);
      setConversations(data.conversations);
    }
  }, [statusFilter, reasonFilter, langFilter, search, router]);

  const loadDetail = useCallback(async (id: string) => {
    const res = await fetch(`/api/dashboard/conversations/${id}`);
    if (res.ok) {
      const data = (await res.json()) as ConvDetail;
      setDetail(data);
    }
  }, []);

  useEffect(() => {
    void loadList();
    const timer = setInterval(() => {
      void loadList();
    }, 3000);
    return () => clearInterval(timer);
  }, [loadList]);

  useEffect(() => {
    if (!selectedId) return;
    void loadDetail(selectedId);
    const timer = setInterval(() => {
      void loadDetail(selectedId);
    }, 3000);
    return () => clearInterval(timer);
  }, [selectedId, loadDetail]);

  async function handleTakeover() {
    if (!selectedId) return;
    const res = await fetch(`/api/dashboard/conversations/${selectedId}/takeover`, {
      method: "POST",
    });
    if (res.ok) {
      setBanner(`Taken over by ${userName}`);
      await Promise.all([loadList(), loadDetail(selectedId)]);
    }
  }

  async function handleReturnToBot() {
    if (!selectedId) return;
    const res = await fetch(
      `/api/dashboard/conversations/${selectedId}/return-to-bot`,
      { method: "POST" }
    );
    if (res.ok) {
      setBanner("Returned conversation to bot");
      await Promise.all([loadList(), loadDetail(selectedId)]);
    }
  }

  async function handleBookForCustomer(e: FormEvent) {
    e.preventDefault();
    if (!selectedId || !bookDate) return;
    const res = await fetch(`/api/dashboard/conversations/${selectedId}/book`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ date: bookDate, slot: bookSlot }),
    });
    const data = (await res.json()) as { error?: string; confirmation?: string };
    if (!res.ok) {
      setBanner(data.error ?? "Booking failed");
      return;
    }
    setBanner(`Booked ${bookDate} (${bookSlot}) and sent confirmation`);
    await Promise.all([loadList(), loadDetail(selectedId)]);
  }

  async function handleSendReply(e: FormEvent) {
    e.preventDefault();
    if (!selectedId || !replyText.trim()) return;
    const res = await fetch(`/api/dashboard/conversations/${selectedId}/reply`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: replyText.trim() }),
    });
    const data = (await res.json()) as { error?: string };
    if (!res.ok) {
      setBanner(data.error ?? "Failed to send reply");
      return;
    }
    setReplyText("");
    setBanner("Reply sent");
    await Promise.all([loadList(), loadDetail(selectedId)]);
  }

  async function handleRunReminders() {
    const res = await fetch("/api/dashboard/reminders?minAgeMinutes=30", {
      method: "POST",
    });
    if (res.ok) {
      const d = (await res.json()) as {
        remindersSent: number;
        escalatedToHandover: number;
      };
      setBanner(
        `Reminders sent: ${d.remindersSent}, escalated to desk: ${d.escalatedToHandover}`
      );
      await loadList();
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
  }

  return (
    <main
      style={{
        minHeight: "100vh",
        background: "#f8fafc",
        fontFamily: "system-ui, sans-serif",
        color: "#0f172a",
      }}
    >
      {/* Top Bar */}
      <header
        style={{
          background: "#0f172a",
          color: "#fff",
          padding: "0.85rem 1.5rem",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
        }}
      >
        <div>
          <strong style={{ fontSize: "1.1rem" }}>Dellivery NDR Desk</strong>
          <span style={{ marginLeft: 12, fontSize: "0.85rem", color: "#94a3b8" }}>
            Signed in as {userName}
          </span>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <a
            href="/chat"
            style={{
              color: "#e2e8f0",
              textDecoration: "none",
              padding: "0.4rem 0.75rem",
              border: "1px solid #334155",
              borderRadius: 6,
              fontSize: "0.85rem",
            }}
          >
            Customer Chat
          </a>
          <button
            type="button"
            onClick={() => void handleRunReminders()}
            style={{
              background: "#0f766e",
              color: "#fff",
              border: "none",
              borderRadius: 6,
              padding: "0.4rem 0.75rem",
              cursor: "pointer",
              fontSize: "0.85rem",
            }}
          >
            Run No-Reply Reminders
          </button>
          <button
            type="button"
            onClick={() => void handleLogout()}
            style={{
              background: "#334155",
              color: "#fff",
              border: "none",
              borderRadius: 6,
              padding: "0.4rem 0.75rem",
              cursor: "pointer",
              fontSize: "0.85rem",
            }}
          >
            Logout
          </button>
        </div>
      </header>

      {/* Metrics Row */}
      {metrics && (
        <section
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
            gap: "0.75rem",
            padding: "1rem 1.5rem 0.5rem",
          }}
        >
          {[
            ["Total Shipments", metrics.totalShipments],
            ["Contacted", metrics.contactedCount],
            ["Resolved", metrics.resolvedCount],
            ["Rescued %", `${metrics.rescuedPct}%`],
            [
              "Avg Time to Resolve",
              metrics.avgResolveMinutes !== null
                ? `${metrics.avgResolveMinutes} min`
                : "—",
            ],
            [
              "Est. Cost / Rescued",
              metrics.costPerRescuedInr !== null
                ? `INR ${metrics.costPerRescuedInr}`
                : "—",
            ],
            ["RTO", metrics.rtoCount],
            ["Handover Queue", metrics.handoverCount],
            ["Opt-Outs (STOP)", metrics.optOutCount],
          ].map(([label, val]) => (
            <div
              key={String(label)}
              style={{
                background: "#fff",
                border: "1px solid #e2e8f0",
                borderRadius: 10,
                padding: "0.85rem 1rem",
              }}
            >
              <div style={{ fontSize: "0.78rem", color: "#64748b" }}>{label}</div>
              <div style={{ fontSize: "1.4rem", fontWeight: 700, marginTop: 4 }}>
                {val}
              </div>
            </div>
          ))}
        </section>
      )}

      {metrics?.costAssumptions && (
        <div
          style={{
            padding: "0.25rem 1.5rem 0",
            fontSize: "0.78rem",
            color: "#64748b",
          }}
        >
          Cost assumptions (target ≤ INR 10/rescued): INR {metrics.costAssumptions.perMessageInr}/message + INR {metrics.costAssumptions.perHandoverInr}/desk handover; {metrics.costAssumptions.llmDeterministicNote}.
        </div>
      )}

      {banner && (
        <div
          style={{
            margin: "0.5rem 1.5rem 0",
            padding: "0.55rem 0.9rem",
            background: "#ecfeff",
            border: "1px solid #a5f3fc",
            borderRadius: 8,
            fontSize: "0.85rem",
            display: "flex",
            justifyContent: "space-between",
          }}
        >
          <span>{banner}</span>
          <button
            type="button"
            onClick={() => setBanner("")}
            style={{ background: "none", border: "none", cursor: "pointer" }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Main 2-column workspace */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "360px 1fr",
          gap: "1rem",
          padding: "1rem 1.5rem",
          minHeight: "72vh",
        }}
      >
        {/* Left: Filters & Chat List */}
        <section
          style={{
            background: "#fff",
            border: "1px solid #e2e8f0",
            borderRadius: 10,
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          <div
            style={{
              padding: "0.75rem",
              borderBottom: "1px solid #e2e8f0",
              display: "grid",
              gap: 6,
            }}
          >
            <input
              type="text"
              placeholder="Search AWB or brand..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{
                padding: "0.45rem 0.6rem",
                borderRadius: 6,
                border: "1px solid #cbd5e1",
                fontSize: "0.85rem",
              }}
            />
            <div style={{ display: "flex", gap: 6 }}>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                style={{ flex: 1, padding: "0.35rem", fontSize: "0.8rem" }}
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="reminder_sent">Reminder Sent</option>
                <option value="handover">Handover</option>
                <option value="resolved">Resolved</option>
                <option value="opted_out">Opted Out</option>
                <option value="closed">Closed</option>
              </select>
              <select
                value={langFilter}
                onChange={(e) => setLangFilter(e.target.value)}
                style={{ flex: 1, padding: "0.35rem", fontSize: "0.8rem" }}
              >
                <option value="all">All langs</option>
                <option value="en">en</option>
                <option value="hinglish">hinglish</option>
                <option value="hi">hi</option>
                <option value="ta">ta</option>
              </select>
            </div>
            <select
              value={reasonFilter}
              onChange={(e) => setReasonFilter(e.target.value)}
              style={{ padding: "0.35rem", fontSize: "0.8rem" }}
            >
              <option value="all">All NDR reasons</option>
              <option value="CUSTOMER_NOT_REACHABLE">CUSTOMER_NOT_REACHABLE</option>
              <option value="ADDRESS_ISSUE">ADDRESS_ISSUE</option>
              <option value="FUTURE_DELIVERY_REQUESTED">FUTURE_DELIVERY_REQUESTED</option>
              <option value="CUSTOMER_REFUSED">CUSTOMER_REFUSED</option>
              <option value="COD_NOT_READY">COD_NOT_READY</option>
            </select>
          </div>

          <div style={{ overflowY: "auto", flex: 1 }}>
            {conversations.length === 0 ? (
              <p style={{ padding: "1rem", color: "#64748b", fontSize: "0.85rem" }}>
                No conversations match these filters.
              </p>
            ) : (
              conversations.map((c) => {
                const ship = Array.isArray(c.shipments)
                  ? c.shipments[0]
                  : c.shipments;
                const active = c.id === selectedId;
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setSelectedId(c.id)}
                    style={{
                      width: "100%",
                      textAlign: "left",
                      padding: "0.75rem",
                      border: "none",
                      borderBottom: "1px solid #f1f5f9",
                      background: active ? "#f0fdfa" : "#fff",
                      cursor: "pointer",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: "0.85rem",
                        fontWeight: 600,
                      }}
                    >
                      <span>{c.awb}</span>
                      <span
                        style={{
                          fontSize: "0.72rem",
                          padding: "0.1rem 0.45rem",
                          borderRadius: 99,
                          background: "#e2e8f0",
                        }}
                      >
                        {c.status}
                      </span>
                    </div>
                    <div style={{ fontSize: "0.78rem", color: "#475569", marginTop: 3 }}>
                      {ship?.brand ?? "—"} · {ship?.reason_code ?? "—"} · {c.language}
                    </div>
                    {c.taken_over_by && (
                      <div style={{ fontSize: "0.72rem", color: "#0369a1", marginTop: 2 }}>
                        Owner: {c.taken_over_by}
                      </div>
                    )}
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right: Chat Detail + Takeover + Timeline */}
        <section
          style={{
            background: "#fff",
            border: "1px solid #e2e8f0",
            borderRadius: 10,
            padding: "1rem",
            display: "flex",
            flexDirection: "column",
            gap: "1rem",
          }}
        >
          {!detail ? (
            <p style={{ color: "#64748b" }}>
              Select a conversation from the left to view messages, take over, or inspect the timeline.
            </p>
          ) : (
            <>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  borderBottom: "1px solid #e2e8f0",
                  paddingBottom: "0.75rem",
                }}
              >
                <div>
                  <h2 style={{ margin: 0, fontSize: "1.05rem" }}>
                    {detail.conversation.awb} · {detail.shipment?.brand ?? ""}
                  </h2>
                  <div style={{ fontSize: "0.82rem", color: "#64748b", marginTop: 3 }}>
                    Reason: {detail.shipment?.reason_code} · City: {detail.shipment?.city} ·
                    COD: INR {detail.shipment?.cod_amount ?? 0} · State: {detail.conversation.state}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => void handleTakeover()}
                    style={{
                      background: "#0369a1",
                      color: "#fff",
                      border: "none",
                      borderRadius: 8,
                      padding: "0.5rem 0.9rem",
                      fontWeight: 600,
                      cursor: "pointer",
                      fontSize: "0.85rem",
                    }}
                  >
                    {detail.conversation.taken_over_by
                      ? `Taken over (${detail.conversation.taken_over_by})`
                      : "Take Over"}
                  </button>
                  {detail.conversation.taken_over_by && (
                    <button
                      type="button"
                      onClick={() => void handleReturnToBot()}
                      style={{
                        background: "#0f766e",
                        color: "#fff",
                        border: "none",
                        borderRadius: 8,
                        padding: "0.5rem 0.9rem",
                        fontWeight: 600,
                        cursor: "pointer",
                        fontSize: "0.85rem",
                      }}
                    >
                      Return to bot
                    </button>
                  )}
                </div>
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 300px",
                  gap: "1rem",
                  flex: 1,
                }}
              >
                {/* Messages + Ops Reply */}
                <div style={{ display: "flex", flexDirection: "column", gap: "0.75rem" }}>
                  <div
                    style={{
                      flex: 1,
                      minHeight: 280,
                      maxHeight: 420,
                      overflowY: "auto",
                      background: "#f8fafc",
                      borderRadius: 8,
                      padding: "0.75rem",
                      display: "flex",
                      flexDirection: "column",
                      gap: 8,
                    }}
                  >
                    {detail.messages.map((m) => (
                      <div
                        key={m.id}
                        style={{
                          alignSelf:
                            m.sender === "customer" ? "flex-start" : "flex-end",
                          maxWidth: "80%",
                          padding: "0.5rem 0.75rem",
                          borderRadius: 8,
                          background:
                            m.sender === "customer"
                              ? "#fff"
                              : m.sender === "ops"
                                ? "#dbeafe"
                                : "#d1fae5",
                          border: "1px solid #e2e8f0",
                          fontSize: "0.86rem",
                        }}
                      >
                        <div style={{ fontSize: "0.7rem", fontWeight: 700, color: "#475569" }}>
                          {m.sender.toUpperCase()}
                        </div>
                        <div>{m.body}</div>
                      </div>
                    ))}
                  </div>

                  <form onSubmit={handleSendReply} style={{ display: "flex", gap: 8 }}>
                    <input
                      type="text"
                      placeholder={
                        detail.conversation.state === "OPTED_OUT"
                          ? "Customer opted out (STOP) — replies blocked"
                          : "Send manual ops reply..."
                      }
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      disabled={detail.conversation.state === "OPTED_OUT"}
                      style={{
                        flex: 1,
                        padding: "0.55rem 0.75rem",
                        borderRadius: 8,
                        border: "1px solid #cbd5e1",
                      }}
                    />
                    <button
                      type="submit"
                      disabled={
                        detail.conversation.state === "OPTED_OUT" || !replyText.trim()
                      }
                      style={{
                        background: "#0f766e",
                        color: "#fff",
                        border: "none",
                        borderRadius: 8,
                        padding: "0.55rem 1rem",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      Send
                    </button>
                  </form>

                  {/* Book for customer (staff) */}
                  <form
                    onSubmit={handleBookForCustomer}
                    style={{
                      display: "flex",
                      gap: 8,
                      alignItems: "center",
                      padding: "0.6rem 0.75rem",
                      background: "#f1f5f9",
                      borderRadius: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    <span style={{ fontSize: "0.8rem", fontWeight: 600 }}>
                      Book for customer:
                    </span>
                    <input
                      type="date"
                      value={bookDate}
                      onChange={(e) => setBookDate(e.target.value)}
                      disabled={detail.conversation.state === "OPTED_OUT"}
                      style={{ padding: "0.35rem 0.5rem", borderRadius: 6, border: "1px solid #cbd5e1" }}
                    />
                    <select
                      value={bookSlot}
                      onChange={(e) =>
                        setBookSlot(e.target.value as "morning" | "afternoon" | "evening")
                      }
                      disabled={detail.conversation.state === "OPTED_OUT"}
                      style={{ padding: "0.35rem 0.5rem", borderRadius: 6, border: "1px solid #cbd5e1" }}
                    >
                      <option value="morning">morning</option>
                      <option value="afternoon">afternoon</option>
                      <option value="evening">evening</option>
                    </select>
                    <button
                      type="submit"
                      disabled={detail.conversation.state === "OPTED_OUT" || !bookDate}
                      style={{
                        background: "#1d4ed8",
                        color: "#fff",
                        border: "none",
                        borderRadius: 6,
                        padding: "0.4rem 0.8rem",
                        fontWeight: 600,
                        cursor: "pointer",
                        fontSize: "0.82rem",
                      }}
                    >
                      Book & Confirm
                    </button>
                  </form>
                </div>

                {/* Timeline Events */}
                <div
                  style={{
                    borderLeft: "1px solid #e2e8f0",
                    paddingLeft: "1rem",
                    overflowY: "auto",
                    maxHeight: 480,
                  }}
                >
                  <h3 style={{ margin: "0 0 0.75rem", fontSize: "0.92rem" }}>
                    Timeline Events
                  </h3>
                  {detail.timeline.length === 0 ? (
                    <p style={{ fontSize: "0.8rem", color: "#64748b" }}>
                      No timeline events recorded yet.
                    </p>
                  ) : (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      {detail.timeline.map((ev) => (
                        <div
                          key={ev.id}
                          style={{
                            padding: "0.55rem",
                            background: "#f8fafc",
                            borderRadius: 6,
                            border: "1px solid #e2e8f0",
                            fontSize: "0.78rem",
                          }}
                        >
                          <div style={{ fontWeight: 700 }}>{ev.event_type}</div>
                          <div style={{ color: "#64748b", fontSize: "0.72rem" }}>
                            {new Date(ev.created_at).toLocaleString()}
                          </div>
                          {ev.payload && Object.keys(ev.payload).length > 0 && (
                            <div style={{ color: "#334155", fontSize: "0.72rem", marginTop: 3 }}>
                              {Object.entries(ev.payload)
                                .map(([k, v]) => `${k}: ${String(v)}`)
                                .join(" · ")}
                            </div>
                          )}
                          {ev.idempotency_key && (
                            <div style={{ color: "#475569", fontSize: "0.7rem", marginTop: 2 }}>
                              Key: {ev.idempotency_key.slice(0, 18)}…
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </main>
  );
}
