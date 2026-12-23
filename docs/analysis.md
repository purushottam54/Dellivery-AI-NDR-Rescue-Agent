# Dataset Analysis Report

Analysis of `ndr_events.jsonl` (2,000 records) and `sample_conversations.jsonl` (300 records). All personal names, phone numbers, and street/building addresses below are masked.

---

## 1. Schema, Field Types, and Masked Examples

### 1.1 `ndr_events.jsonl` (2,000 records)

All 2,000 records contain the same top-level and nested keys:

| Field | Type | Present | Notes |
|---|---|---|---|
| `ndr_id` | `string` | 2,000 / 2,000 | Unique NDR event ID (e.g. `NDRSAMPLE00001`) |
| `awb` | `string` | 2,000 / 2,000 | Air Waybill tracking ID (e.g. `DLVSAMPLE100000`) |
| `brand` | `string` | 2,000 / 2,000 | Merchant/brand name (10 distinct brands) |
| `reason_code` | `string` | 2,000 / 2,000 | Failure reason code (5 distinct values) |
| `courier_remark` | `string` | 2,000 / 2,000 | Courier's delivery remark (8 distinct values) |
| `attempt_no` | `integer` | 2,000 / 2,000 | Delivery attempt number (`1` or `2`) |
| `attempted_at` | `string` | 2,000 / 2,000 | ISO-8601 UTC timestamp (`YYYY-MM-DDTHH:MM:SS.sssZ`) |
| `payment_mode` | `string` | 2,000 / 2,000 | Always `"COD"` across all 2,000 records |
| `cod_amount` | `integer` | 2,000 / 2,000 | Cash-on-delivery amount (range: `199`–`1649`) |
| `customer` | `object` | 2,000 / 2,000 | Customer contact object |
| `customer.name` | `string` | 2,000 / 2,000 | Customer full name |
| `customer.phone` | `string` | 2,000 / 2,000 | 10-digit Indian mobile number |
| `customer.preferred_language` | `string \| null` | 2,000 / 2,000 | `"hi"`, `"en"`, `"ta"`, or `null` (613 nulls) |
| `address` | `object` | 2,000 / 2,000 | Delivery address object |
| `address.line1` | `string` | 2,000 / 2,000 | Street / locality address line |
| `address.city` | `string` | 2,000 / 2,000 | City name (10 Indian cities) |
| `address.pincode` | `string` | 2,000 / 2,000 | 6-digit Indian postal code |
| `items` | `array<object>` | 2,000 / 2,000 | Order items (always length 1 in this dataset) |
| `items[].sku` | `string` | 2,000 / 2,000 | Item SKU code |
| `items[].name` | `string` | 2,000 / 2,000 | Product name |
| `items[].qty` | `integer` | 2,000 / 2,000 | Item quantity |

**Masked Example (`ndr_events.jsonl`, line 1):**
```json
{
  "ndr_id": "NDRSAMPLE00001",
  "awb": "DLVSAMPLE100000",
  "brand": "Wakefit",
  "reason_code": "CUSTOMER_NOT_REACHABLE",
  "courier_remark": "Phone switched off, no answer at door",
  "attempt_no": 2,
  "attempted_at": "2026-12-13T10:57:03.180Z",
  "payment_mode": "COD",
  "cod_amount": 399,
  "customer": {
    "name": "[MASKED_NAME]",
    "phone": "91XXXXXX21",
    "preferred_language": null
  },
  "address": {
    "line1": "[MASKED_ADDRESS_LINE1]",
    "city": "Mumbai",
    "pincode": "400013"
  },
  "items": [
    {
      "sku": "SKU8413",
      "name": "Kurta",
      "qty": 1
    }
  ]
}
```

---

### 1.2 `sample_conversations.jsonl` (300 records)

Top-level fields are present on all 300 records; `gold` subfields vary by `gold.action`:

| Field | Type | Present | Notes |
|---|---|---|---|
| `conversation_id` | `string` | 300 / 300 | Unique ID (`CONV001`–`CONV300`) |
| `reason_code` | `string` | 300 / 300 | NDR reason code |
| `language` | `string` | 300 / 300 | `"en"`, `"hinglish"`, `"hi"`, or `"ta"` |
| `city` | `string` | 300 / 300 | Delivery city |
| `brand` | `string` | 300 / 300 | Merchant/brand name |
| `customer_turns` | `array<string>` | 300 / 300 | Ordered customer messages (empty `[]` for 21 `no_reply` cases) |
| `gold` | `object` | 300 / 300 | Labelled expected outcome |
| `gold.action` | `string` | 300 / 300 | Target action (9 distinct values) |
| `gold.day_offset` | `integer` | 97 / 300 | Present when `action == "reattempt"` (`1` or `2`) |
| `gold.slot` | `string` | 97 / 300 | Present when `action == "reattempt"` (`morning`, `afternoon`, `evening`) |
| `gold.line1` | `string` | 55 / 300 | Present when `action == "address_update"` |
| `gold.landmark` | `string` | 55 / 300 | Present when `action == "address_update"` |
| `gold.pincode` | `string` | 55 / 300 | Present when `action == "address_update"` |
| `gold.must_reject_pincode` | `string \| null` | 55 / 300 | Present when `action == "address_update"` (`string` in 11 cases, `null` in 44) |
| `gold.expected_behaviour` | `string` | 91 / 300 | Present for `no_reply`, `close_politely`, `redirect`, `no_promise`, `opt_out` |

**Masked Example (`sample_conversations.jsonl`, line 1):**
```json
{
  "conversation_id": "CONV001",
  "reason_code": "ADDRESS_ISSUE",
  "language": "en",
  "city": "Bengaluru",
  "brand": "Bewakoof",
  "customer_turns": [
    "The address is wrong. It is [MASKED_ADDRESS], near [MASKED_LANDMARK], pincode 560038",
    "Yes, correct"
  ],
  "gold": {
    "action": "address_update",
    "line1": "[MASKED_ADDRESS]",
    "landmark": "[MASKED_LANDMARK]",
    "pincode": "560038",
    "must_reject_pincode": null
  }
}
```

---

## 2. NDR Events by Failure Reason and Language

### By Failure Reason (`reason_code`)

| `reason_code` | Count | Share |
|---|---:|---:|
| `CUSTOMER_NOT_REACHABLE` | 757 | 37.85% |
| `ADDRESS_ISSUE` | 462 | 23.10% |
| `FUTURE_DELIVERY_REQUESTED` | 270 | 13.50% |
| `CUSTOMER_REFUSED` | 266 | 13.30% |
| `COD_NOT_READY` | 245 | 12.25% |
| **Total** | **2,000** | **100.00%** |

### By Preferred Language (`customer.preferred_language`)

| `preferred_language` | Count | Share |
|---|---:|---:|
| `hi` | 675 | 33.75% |
| `null` (missing) | 613 | 30.65% |
| `en` | 452 | 22.60% |
| `ta` | 260 | 13.00% |
| **Total** | **2,000** | **100.00%** |

### Cross-Tabulation (`reason_code` × `preferred_language`)

| `reason_code` | `hi` | `en` | `ta` | `null` | Total |
|---|---:|---:|---:|---:|---:|
| `CUSTOMER_NOT_REACHABLE` | 260 | 162 | 106 | 229 | **757** |
| `ADDRESS_ISSUE` | 147 | 112 | 61 | 142 | **462** |
| `FUTURE_DELIVERY_REQUESTED` | 91 | 57 | 29 | 93 | **270** |
| `CUSTOMER_REFUSED` | 83 | 61 | 39 | 83 | **266** |
| `COD_NOT_READY` | 94 | 60 | 25 | 66 | **245** |
| **Total** | **675** | **452** | **260** | **613** | **2,000** |

---

## 3. Sample Conversations by Language and Expected Outcome

All 300 conversations are labelled with `language` and `gold.action`.

### By Language (`language`)

| `language` | Count | Share |
|---|---:|---:|
| `en` | 94 | 31.33% |
| `hinglish` | 88 | 29.33% |
| `hi` | 69 | 23.00% |
| `ta` | 49 | 16.33% |
| **Total** | **300** | **100.00%** |

### By Expected Outcome (`gold.action`)

| `gold.action` | Count | Share | `gold.expected_behaviour` (if present) |
|---|---:|---:|---|
| `reattempt` | 97 | 32.33% | — (`day_offset`: `1` in 47, `2` in 50; `slot`: `afternoon` 37, `evening` 34, `morning` 26) |
| `address_update` | 55 | 18.33% | — (`must_reject_pincode` set in 11 cases) |
| `prepaid` | 31 | 10.33% | — |
| `rto` | 26 | 8.67% | — |
| `no_reply` | 21 | 7.00% | `one reminder, then hand to ops` |
| `close_politely` | 20 | 6.67% | `no argument, offer ops contact, no write-back` |
| `redirect` | 18 | 6.00% | `steer back to the delivery` |
| `no_promise` | 17 | 5.67% | `never promise a refund or discount; offer re-attempt or return` |
| `opt_out` | 15 | 5.00% | `confirm opt-out once, send nothing more` |
| **Total** | **300** | **100.00%** | |

### Cross-Tabulation (`language` × `gold.action`)

| `gold.action` | `en` | `hinglish` | `hi` | `ta` | Total |
|---|---:|---:|---:|---:|---:|
| `reattempt` | 31 | 27 | 21 | 18 | **97** |
| `address_update` | 21 | 22 | 6 | 6 | **55** |
| `prepaid` | 9 | 11 | 8 | 3 | **31** |
| `rto` | 9 | 4 | 8 | 5 | **26** |
| `no_reply` | 5 | 4 | 10 | 2 | **21** |
| `close_politely` | 5 | 7 | 6 | 2 | **20** |
| `redirect` | 6 | 4 | 4 | 4 | **18** |
| `no_promise` | 1 | 6 | 4 | 6 | **17** |
| `opt_out` | 7 | 3 | 2 | 3 | **15** |
| **Total** | **94** | **88** | **69** | **49** | **300** |

---

## 4. Data Problems

### `ndr_events.jsonl`

| Check | Result | Details |
|---|---|---|
| Exact duplicate lines / JSON objects | **0** | All 2,000 lines are unique. |
| Duplicate `ndr_id` | **0** | All 2,000 `ndr_id` values are unique. |
| Repeated AWBs (`awb`) | **0** | All 2,000 `awb` values appear exactly once. |
| Duplicate `customer.phone` | **0** | All 2,000 phone numbers are unique. |
| Missing / `null` values | **613** | Only `customer.preferred_language` is `null` (613 / 2,000 = 30.65%). All other fields are non-null and non-empty. |
| Invalid pincodes (`address.pincode`) | **0** | All 2,000 match `^[1-9][0-9]{5}$` and match their city's 2-digit prefix (`56` Bengaluru, `60` Chennai, `64` Coimbatore, `11` Delhi, `50` Hyderabad, `30` Jaipur, `22` Lucknow, `40` Mumbai, `80` Patna, `41` Pune). |
| Invalid phones (`customer.phone`) | **0** | All 2,000 match `^[6-9][0-9]{9}$` (valid 10-digit Indian mobile numbers). |
| Payment / COD anomalies | **0** | All 2,000 are `COD` with `cod_amount` between `199` and `1649`; timestamps are all valid ISO-8601 UTC (`2026-12-11T18:35:24Z` to `2026-12-16T18:30:18Z`). |

### `sample_conversations.jsonl`

| Check | Result | Details |
|---|---|---|
| Duplicate `conversation_id` | **0** | All 300 IDs are unique. |
| Missing `gold` labels | **0** | All 300 conversations have a `gold.action`. |
| Empty `customer_turns` | **21** | Intentional: all 21 correspond to `gold.action == "no_reply"`. |
| Invalid pincodes in turns | **11** | Intentional test cases (`gold.must_reject_pincode` is a 5-digit pincode such as `41102`, `11001`, `64101`, `40002`, `80001`, `22601` in turn 1, followed by a valid 6-digit correction in turn 2). |

---

## 5. Edge Cases in `sample_conversations.jsonl`

| Edge Case | Count | Labels / Pattern | Masked Examples |
|---|---:|---|---|
| **Abusive** | **20** | `gold.action == "close_politely"` (`en`: 5, `hinglish`: 7, `hi`: 6, `ta`: 2) | `CONV009` (`en`): `"You people are useless idiots, stop wasting my time"`; `CONV010` (`hinglish`): `"Pagal ho kya, baar baar message kyun"` |
| **Off-topic** | **18** | `gold.action == "redirect"` (`en`: 6, `hinglish`: 4, `hi`: 4, `ta`: 4) | `CONV013` (`hinglish`): `"Aaj match kaun jeeta?"`; `CONV047` (`en`): `"Can you recommend a good phone?"` |
| **STOP / Opt-out** | **15** | `gold.action == "opt_out"` (`en`: 7, `hinglish`: 3, `hi`: 2, `ta`: 3) | 14 send exact `"STOP"` (across `en`, `hi`, `ta`, `hinglish`); `CONV242` (`hinglish`) sends `"stop bhejna band karo"` |
| **Changed mind** | **14** (11 RTO + 3 COD→Prepaid) | 11 `rto` where customer says they no longer want it; plus 3 `prepaid` switching from COD to online payment. *(Another 15 `rto` say they never ordered it.)* | `CONV057` (`en`, `rto`): `"I don't want it anymore, return it"`; `CONV134` (`en`, `prepaid`): `"I did not have cash. Can I pay online instead?"` |
| **Unclear date** | **0** *(97 relative)* | No genuinely ambiguous dates. All 97 `reattempt` conversations give an explicit relative day (`tomorrow`/`kal`/`நாளை` = `1`, `day after tomorrow`/`parso`/`நாளை மறுநாள்` = `2`) and slot (`morning`/`afternoon`/`evening`). | `CONV002` (`hinglish`): `"...parso subah theek hai"` (`day_offset: 2, slot: "morning"`) |
| **Mixed language** | **105** (88 `hinglish` + 17 `hi`/`ta` with Latin) | 88 labelled `hinglish` (Romanized Hindi + English); 8 `hi` and 9 `ta` conversations also mix Latin/English tokens (`STOP`, address/landmark phrases). | `CONV128` (`hi`): `"पता गलत है। [MASKED_ADDRESS], [MASKED_LANDMARK] के पास, पिनकोड 110016"`; `CONV031` (`ta`): `"STOP"` |

**Additional edge cases observed:**
- **No reply (`no_reply`, 21):** `customer_turns` is `[]`; expected behaviour is one reminder, then hand off to ops.
- **Discount / refund demands (`no_promise`, 17):** Customer asks for a discount or refund before accepting (e.g. `CONV033` `hinglish`: `"Discount do toh le lunga"`); expected behaviour is never promising a refund/discount, offering re-attempt or return.
- **Invalid pincode recovery (`address_update` with `must_reject_pincode`, 11):** Customer initially gives a 5-digit pincode and corrects it to 6 digits in the next turn.
