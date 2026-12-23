# Architecture

## System Diagram

```mermaid
flowchart LR
  Customer["Customer (/chat or Eval API)"] --> NextAPI["Next.js App Router API"]
  Ops["NDR Desk (/dashboard)"] --> NextAPI
  Cron["Sync & Reminders (/api/sync, /api/reminders)"] --> NextAPI

  NextAPI --> Gate["STOP -> Abuse -> PII Gate"]
  Gate -->|No PII & Unknown| LLM["Optional Gemini JSON Classifier"]
  Gate -->|Deterministic / Address| StateMachine["State Machine + Fixed Templates"]
  LLM --> StateMachine

  StateMachine --> DB["Supabase Postgres (RLS Enabled)"]
  StateMachine --> TmsClient["TmsClient (Rate Limiter, Retry, Idempotency)"]
  TmsClient --> TMS["Dellivery TMS API"]
```

---

## Data Model (Supabase Postgres)

All tables live in `public` with Row Level Security (RLS) enabled and are accessed exclusively from server-side Next.js routes using `SUPABASE_SECRET_KEY`.

| Table | Purpose | Key Columns |
|---|---|---|
| `shipments` | Synced NDR orders | `id`, `awb` (unique), `ndr_id` (unique), `brand`, `reason_code`, `city`, `pincode`, `status`, `outcome` |
| `conversations` | Per-order chat state | `id`, `shipment_id` (FK), `awb`, `language`, `state`, `status`, `pending_action`, `pending_payload`, `tms_api_key_enc`, `locked_until`, `taken_over_by`, `reminder_sent_at` |
| `messages` | Chat transcript | `id`, `conversation_id` (FK), `sender` (`customer` \| `agent` \| `ops`), `body`, `template_id` |
| `timeline_events` | Full audit & write log | `id`, `shipment_id` (FK), `awb`, `event_type`, `idempotency_key` (unique per shipment when non-null), `payload` |
| `opt_outs` | Cross-order STOP registry | `id`, `phone` (unique), `awb`, `reason`, `tms_synced` |
| `sync_state` | Resumable NDR cursor | `id` (`ndr_open`), `next_page`, `last_run_at`, `total_synced` |

---

## Key Trade-Offs

1. **In-memory per-key rate limiter vs. Vercel serverless instances**:
   - `PerKeyRateLimiter` enforces 30 req/min per API key in Node process memory, which keeps single-instance bursts under limit with zero external Redis dependency.
   - *Trade-off*: Vercel cold starts and parallel instances do not share memory, so `TmsClient` also handles HTTP `429` + `Retry-After` everywhere within a capped `maxTotalWaitMs` budget.
2. **Deterministic rules + fixed templates vs. end-to-end LLM**:
   - Deterministic parsers handle 99%+ of customer turns at zero AI cost, guaranteed no-promise compliance, and zero PII leakage.
   - *Trade-off*: Unusual phrasing falls back to the optional JSON-only LLM classifier (for non-PII messages) or hands over to the ops desk.
3. **Resumable polling (`/api/sync`) vs. webhooks**:
   - The TMS webhook can drop events, so `/api/sync` polls a bounded number of pages (`SYNC_PAGES_PER_RUN=3`) per run and saves `next_page` in `sync_state` to stay well inside Vercel function timeouts.
4. **Expiring conversation lock + per-write idempotency**:
   - `locked_until` (30s TTL, always released in `finally`) prevents concurrent requests on the same conversation from overlapping, while `unique(shipment_id, idempotency_key)` prevents duplicate TMS writes for the same `AWB + action + payload` without blocking different later writes.
5. **Latency optimization**:
   - Parallelized independent Supabase reads/writes (`Promise.all`) to cut server round-trips, paired with optimistic customer message rendering and a `typing...` indicator in `/chat`.
