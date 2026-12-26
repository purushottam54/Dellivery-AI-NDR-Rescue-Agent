# Dellivery NDR Rescue Agent

An automated WhatsApp-style NDR (Non-Delivery Report) rescue agent and operations console built with **Next.js (TypeScript)** and **Supabase Postgres**, ready for Vercel.

---

## Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```
2. **Create `.env` from `.env.example`**:
   ```bash
   cp .env.example .env
   ```
   Fill in all values (see table below). Never commit `.env`.
3. **Run Supabase migrations** (in order, via Supabase Dashboard → SQL Editor):
   - `supabase/migrations/20261223000000_phase1_schema.sql`
   - `supabase/migrations/20261223010000_phase2_conversations.sql`
   - `supabase/migrations/20261223020000_grant_service_role.sql`
   - `supabase/migrations/20261224000000_opt_outs_per_tms_key.sql`
4. **Start the app locally**:
   ```bash
   npm run dev
   ```
5. **Sync open NDRs from the TMS**:
   ```bash
   curl -X POST http://localhost:3000/api/sync -H "Authorization: Bearer <SYNC_CRON_SECRET>"
   ```

---

## Environment Variables (`.env.example`)

| Variable | Required | Purpose |
|---|---|---|
| `TMS_BASE_URL` | Yes | Dellivery TMS sandbox base URL (`https://d2fx6o52qv8n2b.cloudfront.net`) |
| `TMS_API_KEY` | Yes | Tenant bearer key for TMS calls (`POST /v1/sandbox/tenants`) |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | Your Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Yes | Supabase publishable key |
| `SUPABASE_SECRET_KEY` | Yes | Server-only Supabase secret key (`sb_secret_...` / `service_role`) |
| `SYNC_CRON_SECRET` | Yes | Bearer secret required by `/api/sync` and `/api/reminders` |
| `SYNC_PAGES_PER_RUN` | No | NDR pages fetched per `/api/sync` call (default `3`) |
| `EVAL_API_ENABLED` | No | Set `true` to enable `/api/eval/conversations` endpoints |
| `ENCRYPTION_KEY` | Yes (Eval) | 32-byte hex or base64 key for AES-256-GCM encrypting per-conversation `tms_api_key` |
| `GEMINI_API_KEY` | No | Optional LLM fallback for non-PII ambiguous messages |
| `DASHBOARD_PASSWORD` | Yes (UI) | Password required to sign in at `/login` and access `/dashboard` |

---

## Live Deployment & Demo Login

- **Live App**: https://dellivery-ai-ndr-rescue-agent.vercel.app/
- **Customer Chat**: https://dellivery-ai-ndr-rescue-agent.vercel.app/chat
- **Team Dashboard**: https://dellivery-ai-ndr-rescue-agent.vercel.app/dashboard
- **Demo Login**: Open https://dellivery-ai-ndr-rescue-agent.vercel.app/login, enter any agent name (e.g. `Fatima`), and sign in with your configured `DASHBOARD_PASSWORD` (stored in Vercel Environment Variables / `.env`).
 ### Live demo login (for judges)
- URL: https://dellivery-ai-ndr-rescue-agent.vercel.app/login
- Agent name: Fatima
- Password: 123

---

## Test Logins & Links (Local)

- **Home**: http://localhost:3000
- **Customer Chat**: http://localhost:3000/chat — pick any synced AWB (or type one) to chat in English, Hinglish, Hindi, or Tamil.
- **Team Dashboard Login**: http://localhost:3000/login — enter any agent name (e.g. `Fatima`) and the `DASHBOARD_PASSWORD`is `123`
- **Team Dashboard**: http://localhost:3000/dashboard — view metrics, filter chats, take over conversations, send manual replies, and inspect timeline events.

---

## Feature Status

- **Phase 1 (Foundation & TMS)**: Done
  - `TmsClient` with per-instance API key, 30 req/min per-key rate limiter, bounded `5xx`/timeout retries, `429 Retry-After` handling, non-retryable `4xx`, deterministic SHA-256 `Idempotency-Key`, and `GET /v1/shipments/{awb}` timeline reconciliation.
  - Supabase Postgres schema with RLS enabled and resumable `POST /api/sync`.
- **Phase 2 (Conversation Agent & Eval API)**: Done
  - Flag-gated `POST /api/eval/conversations` and `POST /api/eval/conversations/{id}/messages`.
  - Encrypted per-conversation `tms_api_key`, expiring conversation lock (`locked_until`), per-write idempotency deduplication, cross-order `STOP` opt-out enforcement, IST date rules (today–3 days, no Sunday), pincode serviceability check, and brand settings (`tone`, `allowedActions`, `languages`).
  - Eval accuracy: **200/200 (100.0%)** on tune split, **99/100 (99.0%)** on 100-sample holdout, **40/40** on noisy/typo/slang cases.
- **Phase 3 (Chat UI, Dashboard & Reminders)**: Done
  - WhatsApp-style `/chat` with instant customer bubbles and `typing...` indicator.
  - Password-protected `/dashboard` with filters, live auto-refresh, takeover, manual ops reply, full timeline, and pilot cost-per-rescued-shipment metrics.
  - `POST /api/reminders` (and dashboard button) for one polite no-reply reminder before desk handover.

---

## AI Usage Log

- **Deterministic-first design**: All common intents across `en`, `hinglish`, `hi`, and `ta` (slots, dates, prepaid, RTO, STOP, abuse, off-topic, discount refusals, and all addresses) are parsed in TypeScript (`src/lib/agent/parsers.ts`) with **zero LLM calls** and **zero free-form LLM replies** (all replies come from fixed templates).
- **Optional LLM fallback (`src/lib/agent/llm-fallback.ts`)**: When `GEMINI_API_KEY` is set and deterministic parsing returns `unknown`, Gemini is asked to return **JSON only** (`intent`, `day_offset`, `slot`).
- **Strict PII boundary**: Messages containing phone numbers or addresses (or received while `state === "AWAITING_ADDRESS"`) are **never** sent to the LLM and are **never** logged.
- **No direct TMS access**: The LLM has no tools or credentials and can never call the TMS directly.

---

## Proof

- **TypeScript & Automated Tests**: `npm run typecheck` passed (0 errors); `npm test` passed **23/23** tests across `tms-client.test.ts` (7), `dates-and-parsers.test.ts` (4), and `eval-api.test.ts` (12, including all 5 failure reasons × 4 languages, per-key `STOP` isolation, lost-response timeline reconciliation, double `"yes"`, and PII/LLM isolation).
- **Sample Dataset Eval (`sample_conversations.jsonl`)**: **200/200 (100.0%)** on the 200-sample tune split, **99/100 (99.0%)** on the 100-sample holdout split, and **40/40** on noisy/typo/slang Hinglish messages.
- **Live Localhost & Vercel Verification**:
  - Live Vercel (`/api/eval/conversations` + `/api/eval/conversations/{id}/messages` on `https://dellivery-ai-ndr-rescue-agent.vercel.app/`): **PASS** on `ADDRESS_PINCODE` (5-digit rejection → full address confirmation → `Done!`), `HINDI` (`हो गया!`), `TAMIL` (`முடிந்தது!`), and `STOP` (opt-out confirmation once, then `[]`). `/chat` and `/login` both returned HTTP `200`.
  - Local `/api/sync` synced pages from the TMS sandbox, auto-started chats, and recorded `tms_reattempt` (`result: "success"`) and `ops_takeover` in `timeline_events`; `DLVE4E9100001` was verified on the TMS (`status: REATTEMPT_SCHEDULED`).
- **Limitation**: The 30 req/min per-key rate limiter (`PerKeyRateLimiter`) runs in process memory, so on multi-instance Vercel deployments concurrent serverless functions do not share the counter and rely on `TmsClient`'s `429 Retry-After` handling within the capped wait budget.
