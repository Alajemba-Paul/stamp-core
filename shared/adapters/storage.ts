/**
 * Runtime-agnostic storage adapter for STAMP Protocol v1.0.
 *
 * Implemented by:
 *  - Cloudflare Workers Durable Objects SQLite (`InboxDO`, `PaymentLockDO`, `QuarantineDO`)
 *  - Portable Node.js SQLite (`server/src/sqlite-adapter.ts`)
 */

export type LockStatus = "PENDING" | "CONFIRMED" | "REVERTED";

export interface PaymentLockRecord {
  lock_key: string;
  network: string;
  payment_from: string;
  nonce: string;
  action_ref: string;
  amount: string;
  status: LockStatus;
  tx_hash: string | null;
  error_reason: string | null;
  created_at: number;
  updated_at: number;
}

export interface AcquirePaymentLockInput {
  lock_key: string;
  network: string;
  payment_from: string;
  nonce: string;
  action_ref: string;
  amount: string;
}

export interface AcquirePaymentLockResult {
  acquired: boolean;
  lock: PaymentLockRecord;
}

export interface KvGetOptions {
  namespace: string;
  key: string;
}

export interface KvPutOptions {
  namespace: string;
  key: string;
  value: string;
  expiresAt?: number | null;
}

export interface QuarantineRecordInput {
  envelope_id: string;
  quarantine_token_hash?: string | null;
  mail_from: string;
  rcpt_to: string;
  message_id: string | null;
  in_reply_to: string | null;
  references_first: string | null;
  thread_id: string;
  subject: string | null;
  text_body: string | null;
  html_body: string | null;
  stamp_envelope_json: string;
  dkim_pass: boolean;
  dmarc_pass: boolean;
  auth_results_json: string;
  untrusted_stamp_hints_json: string;
  ttl_ms: number;
}

export interface QuarantineStoredRecord extends QuarantineRecordInput {
  trust_level: "untrusted_external";
  payment_status: "UNPAID_QUARANTINED" | "SETTLED";
  settlement_tx_hash: string | null;
  received_at: number;
  expires_at: number;
  settled_at: number | null;
}

export interface StorageAdapter {
  // Generic namespaced key-value primitives (with optional TTL expiry)
  get(namespace: string, key: string): Promise<string | null>;
  put(namespace: string, key: string, value: string, expiresAt?: number | null): Promise<void>;
  delete(namespace: string, key: string): Promise<boolean>;

  // Atomic payment lock / compare-and-swap (CAS) equivalent to PaymentLockDO
  acquirePaymentLock(input: AcquirePaymentLockInput): Promise<AcquirePaymentLockResult>;
  resolvePaymentLock(
    lockKey: string,
    expectedStatus: LockStatus,
    nextStatus: "CONFIRMED" | "REVERTED",
    txHash: string | null,
    errorReason: string | null
  ): Promise<PaymentLockRecord | null>;
  getPaymentLock(lockKey: string): Promise<PaymentLockRecord | null>;

  // Quarantine lifecycle equivalent to QuarantineDO (48h TTL + sweep)
  putQuarantine(input: QuarantineRecordInput): Promise<{ stored: boolean; expires_at: number }>;
  getQuarantine(envelopeId: string): Promise<QuarantineStoredRecord | null>;
  markQuarantineSettled(
    envelopeId: string,
    txHash: string | null
  ): Promise<{ updated: boolean }>;
  deleteQuarantine(envelopeId: string): Promise<boolean>;
  purgeExpiredQuarantine(nowMs?: number): Promise<number>;
}
