# Eval API & Phase 2 Specification

EXACT eval API (enabled by env flag, e.g. `EVAL_API_ENABLED=true`):

## Endpoints

### `POST /api/eval/conversations`
- **Body:** `{"awb": "...", "tms_api_key": "..."}`
- Read that shipment's NDR from the TMS using that `tms_api_key`.
- **Response:** `{"conversation_id": "...", "messages": [{"text": "..."}]}`

### `POST /api/eval/conversations/{id}/messages`
- **Body:** `{"text": "..."}`
- **Response:** `{"messages": [{"text": "..."}]}`
- Return only after all actions, including TMS writes, finish.

## Rules & Requirements
1. Do not accept `reason_code` or other fields in place of `{"awb", "tms_api_key"}` and `{"text"}`.
2. Use the conversation's `tms_api_key` for all its TMS calls. Store it encrypted; never log it.
3. Tests play customers in English, Hinglish, Hindi, and Tamil, then check the TMS, which may lose the response to a successful write. No duplicate writes, including when a customer says "yes" twice or two requests arrive together.
4. `reason_code` only picks the opening message. The customer can choose any outcome from any state (slot, address, prepaid, RTO, opt-out).
5. While collecting an address, never send the message to the LLM.
6. "I never ordered this": confirm once, then RTO.
7. Add end-to-end tests for both endpoints.
