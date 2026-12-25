export type NdrReasonCode =
  | "CUSTOMER_NOT_REACHABLE"
  | "ADDRESS_ISSUE"
  | "FUTURE_DELIVERY_REQUESTED"
  | "CUSTOMER_REFUSED"
  | "COD_NOT_READY"
  | (string & {});

export type DeliverySlot = "morning" | "afternoon" | "evening";

export interface NdrItem {
  sku: string;
  name: string;
  qty: number;
}

export interface NdrCustomer {
  name: string;
  phone: string;
  preferred_language: string | null;
}

export interface NdrAddress {
  line1: string;
  city: string;
  pincode: string;
}

export interface NdrEvent {
  ndr_id: string;
  awb: string;
  brand: string;
  reason_code: NdrReasonCode;
  courier_remark: string | null;
  attempt_no: number;
  attempted_at: string;
  payment_mode: string;
  cod_amount: number;
  customer: NdrCustomer;
  address: NdrAddress;
  items: NdrItem[];
}

export interface NdrListResponse {
  events?: NdrEvent[];
  data?: NdrEvent[];
  next_page: number | null;
  page?: number;
  per_page?: number;
}

export interface ShipmentTimelineEntry {
  event?: string;
  type?: string;
  action?: string;
  idempotency_key?: string;
  created_at?: string;
  timestamp?: string;
  date?: string;
  slot?: string;
  pincode?: string;
  mode?: string;
  reason?: string;
  [key: string]: unknown;
}

export interface Shipment {
  awb: string;
  status: string;
  payment_mode?: string;
  timeline?: ShipmentTimelineEntry[];
  [key: string]: unknown;
}

export interface PincodeServiceability {
  pincode: string;
  valid?: boolean;
  serviceable: boolean;
  city?: string;
  state?: string;
  [key: string]: unknown;
}

export interface ReattemptPayload {
  date: string; // YYYY-MM-DD
  slot: DeliverySlot;
  note?: string;
}

export interface AddressUpdatePayload {
  line1: string;
  landmark: string;
  city: string;
  pincode: string;
}

export interface PaymentModePayload {
  mode: "prepaid";
}

export interface RtoPayload {
  reason: string;
}

export type OptOutPayload = Record<string, never>;

export type TmsWriteAction =
  | "reattempt"
  | "address"
  | "payment-mode"
  | "rto"
  | "opt-out";

export interface TmsWriteResult<T = unknown> {
  ok: true;
  reconciled: boolean;
  idempotencyKey: string;
  data: T;
}

export interface TmsClientOptions {
  apiKey: string;
  baseUrl?: string;
  timeoutMs?: number;
  maxRetries?: number;
  maxTotalWaitMs?: number;
  baseBackoffMs?: number;
  maxRequestsPerMinute?: number;
  fetchImpl?: typeof fetch;
  nowImpl?: () => number;
  sleepImpl?: (ms: number) => Promise<void>;
  randomImpl?: () => number;
}
