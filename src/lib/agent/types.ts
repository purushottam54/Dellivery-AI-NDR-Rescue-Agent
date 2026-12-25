import type { DeliverySlot, NdrReasonCode } from "@/lib/tms/types";

export type Language = "en" | "hinglish" | "hi" | "ta";

export type ConversationState =
  | "AWAITING_SLOT"
  | "AWAITING_ADDRESS"
  | "AWAITING_PAYMENT_CHOICE"
  | "AWAITING_RTO_CONFIRM"
  | "AWAITING_CONFIRMATION"
  | "RESOLVED"
  | "OPTED_OUT"
  | "CLOSED"
  | "HANDOVER";

export type PendingAction = "reattempt" | "address_update" | "prepaid" | "rto";

export interface ReattemptPendingPayload {
  date: string; // YYYY-MM-DD in IST
  day_offset: number;
  slot: DeliverySlot;
}

export interface AddressPendingPayload {
  line1: string;
  landmark: string;
  city: string;
  pincode: string;
  rejected_pincode_count?: number;
}

export interface PrepaidPendingPayload {
  mode: "prepaid";
}

export interface RtoPendingPayload {
  reason: string;
}

export type PendingPayload =
  | ReattemptPendingPayload
  | AddressPendingPayload
  | PrepaidPendingPayload
  | RtoPendingPayload;

export interface ConversationRecord {
  id: string;
  shipment_id: string;
  awb: string;
  language: Language;
  status: string;
  state: ConversationState;
  pending_action: PendingAction | null;
  pending_payload: PendingPayload | null;
  tms_api_key_enc: string | null;
  turn_count: number;
}

export interface ShipmentContext {
  id: string;
  awb: string;
  brand: string;
  reason_code: NdrReasonCode;
  city: string;
  customer_phone: string;
  preferred_language: string | null;
}

export type ClassifiedIntent =
  | { type: "opt_out" }
  | { type: "abuse" }
  | { type: "no_promise" }
  | { type: "off_topic" }
  | { type: "confirm_yes" }
  | { type: "confirm_no" }
  | { type: "reattempt"; dayOffset: number; slot: DeliverySlot }
  | { type: "reattempt_incomplete"; dayOffset?: number; slot?: DeliverySlot }
  | { type: "address_update"; line1?: string; landmark?: string; pincode?: string; rawPincode?: string }
  | { type: "prepaid" }
  | { type: "rto"; neverOrdered: boolean }
  | { type: "delivery_status_query" }
  | { type: "unsupported_language" }
  | { type: "switch_language"; language: Language }
  | { type: "unknown" };
