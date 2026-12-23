# Discovery note: Dellivery NDR rescue pilot

## Users
| User | Need |
|---|---|
| Customer (COD order failed) | Fix the delivery quickly, in their own language |
| NDR desk (40 people, lead: Fatima) | See every chat, take over, handle non-replies |
| Ops head (Ritu) | Rescue numbers and cost per rescued shipment |
| TMS engineer (Karan) | No duplicate writes, no overload |

## Today's process
A courier attempt fails, an NDR is raised, and the desk calls from a spreadsheet. They reach about 35% of customers, usually after the shipment is already marked for return. Each RTO costs the brand INR 150-200.

## Success metrics
| Metric | Baseline | Target (4 weeks) |
|---|---|---|
| RTO rate on pilot brands | 31% | below 24% |
| Re-attempt success | to be measured | above 70% |
| Median time to resolve | to be measured | under 2 hours |
| Time to first message | to be measured | within 30 minutes |
| Cost per rescued shipment | to be measured | INR 10 or less |

Week 1 guardrails: duplicate or wrong TMS writes (target 0), messages after STOP (target 0), takeover rate, reply rate.

"Rescued" in the console means a fix was written to the TMS. Real success is confirmed only when the re-attempt delivers.

## Scope
- Poll NDRs (webhook optional, as it drops events).
- WhatsApp-style web chat in English, Hinglish, Hindi and Tamil.
- Outcomes: new slot, corrected address, switch to prepaid, RTO, opt-out, handover to desk.
- One reminder for no reply, then the desk's queue.
- Ops console with filters, takeover, timeline and metrics.

## Non-scope
- Real WhatsApp Business integration.
- Voice calls.
- Refunds, discounts, free delivery, or order disputes.
- Collecting payments (the TMS sends the payment link).

## Business rules
- Re-attempt: today to 3 days ahead (IST), no Sundays; morning, afternoon or evening.
- Address: house number, landmark and pincode. Check the pincode before writing.
- "I never ordered this": ask once; if they insist, mark RTO without arguing.
- Abuse: end politely.
- STOP: call opt-out and never message again.

## Risks
| Risk | Mitigation |
|---|---|
| Write succeeds but response is lost | Same Idempotency-Key on every retry; check the timeline |
| 30 requests/min and random 500s | Rate limiter, backoff, resumable sync |
| Phone or address reaching AI logs | Mask before the LLM; capture addresses in code |
| Unwanted promises | Fixed reply templates; the LLM only classifies |
| LLM unavailable | Keyword fallback, then handover to desk |

## Assumptions to confirm
- An abusive message ends the chat without marking RTO.
- An unclear date gets one clarifying question, then goes to the desk.
- After a non-reply, the desk decides; the agent never marks RTO on silence.
