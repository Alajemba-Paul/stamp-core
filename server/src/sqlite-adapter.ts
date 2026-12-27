import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AcquirePaymentLockInput,
  AcquirePaymentLockResult,
  LockStatus,
  PaymentLockRecord,
  QuarantineRecordInput,
  QuarantineStoredRecord,
  StorageAdapter,
} from "../../shared/adapters/storage.js";

export interface InboxReceiptRecord {
  action_ref: string;
  recipient_handle: string;
  sender_id: string;
  thread_id: string;
  payload_hash: string;
  type: "peer_handoff" | "external_dm";
  payment_status: string;
  payment_lock_key: string | null;
  payment_tx_hash: string | null;
  trust_level: "owner_verified" | "untrusted_external";
  received_at: number;
  acked_at: number | null;
}

export interface InboxMessageInput {
  action_ref: string;
  version: string;
  type: "peer_handoff" | "external_dm";
  sender_id: string;
  recipient_handle: string;
  thread_id: string;
  timestamp: string;
  payload_hash: string;
  sig_alg: string;
  enc_alg: string;
  sender_pubkey: string;
  signature: string;
  ciphertext: string;
  nonce: string;
  ephemeral_pubkey?: string | null;
  encapsulated_key?: string | null;
  is_same_owner: boolean;
  payment_status: string;
  payment_lock_key: string | null;
  payment_tx_hash: string | null;
  trust_level: "owner_verified" | "untrusted_external";
  metadata_json?: string | null;
}

export class NodeSqliteStorageAdapter implements StorageAdapter {
  private readonly db: DatabaseSync;

  constructor(dbPath = "./data/stamp.db") {
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(resolve(dbPath)), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS kv_store (
        namespace TEXT NOT NULL,
        key TEXT NOT NULL,
        value TEXT NOT NULL,
        expires_at INTEGER,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (namespace, key)
      );

      CREATE TABLE IF NOT EXISTS payment_locks (
        lock_key TEXT PRIMARY KEY,
        network TEXT NOT NULL,
        payment_from TEXT NOT NULL,
        nonce TEXT NOT NULL,
        action_ref TEXT NOT NULL,
        amount TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('PENDING', 'CONFIRMED', 'REVERTED')),
        tx_hash TEXT,
        error_reason TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS receipts (
        action_ref TEXT PRIMARY KEY,
        recipient_handle TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('peer_handoff', 'external_dm')),
        payment_status TEXT NOT NULL,
        payment_lock_key TEXT,
        payment_tx_hash TEXT,
        trust_level TEXT NOT NULL CHECK (trust_level IN ('owner_verified', 'untrusted_external')),
        received_at INTEGER NOT NULL,
        acked_at INTEGER
      );

      CREATE TABLE IF NOT EXISTS messages (
        action_ref TEXT PRIMARY KEY,
        version TEXT NOT NULL,
        type TEXT NOT NULL CHECK (type IN ('peer_handoff', 'external_dm')),
        sender_id TEXT NOT NULL,
        recipient_handle TEXT NOT NULL,
        thread_id TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        payload_hash TEXT NOT NULL,
        sig_alg TEXT NOT NULL,
        enc_alg TEXT NOT NULL,
        sender_pubkey TEXT NOT NULL,
        signature TEXT NOT NULL,
        ciphertext TEXT NOT NULL,
        nonce TEXT NOT NULL,
        ephemeral_pubkey TEXT,
        encapsulated_key TEXT,
        is_same_owner INTEGER NOT NULL,
        payment_status TEXT NOT NULL,
        payment_lock_key TEXT,
        payment_tx_hash TEXT,
        trust_level TEXT NOT NULL CHECK (trust_level IN ('owner_verified', 'untrusted_external')),
        metadata_json TEXT,
        received_at INTEGER NOT NULL,
        acked_at INTEGER
      );

      CREATE INDEX IF NOT EXISTS idx_messages_recipient_received
        ON messages (recipient_handle, received_at);

      CREATE TABLE IF NOT EXISTS quarantine_entries (
        envelope_id TEXT PRIMARY KEY,
        quarantine_token_hash TEXT,
        mail_from TEXT NOT NULL,
        rcpt_to TEXT NOT NULL,
        message_id TEXT,
        in_reply_to TEXT,
        references_first TEXT,
        thread_id TEXT NOT NULL,
        subject TEXT,
        text_body TEXT,
        html_body TEXT,
        stamp_envelope_json TEXT NOT NULL,
        dkim_pass INTEGER NOT NULL,
        dmarc_pass INTEGER NOT NULL,
        auth_results_json TEXT NOT NULL,
        untrusted_stamp_hints_json TEXT NOT NULL,
        trust_level TEXT NOT NULL CHECK (trust_level = 'untrusted_external'),
        payment_status TEXT NOT NULL CHECK (payment_status IN ('UNPAID_QUARANTINED', 'SETTLED')),
        settlement_tx_hash TEXT,
        received_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        settled_at INTEGER
      );
    `);
    try {
      this.db.exec("ALTER TABLE quarantine_entries ADD COLUMN quarantine_token_hash TEXT");
    } catch {
      // Column already exists.
    }
  }

  // -------------------------------------------------------------------------
  // Generic KV
  // -------------------------------------------------------------------------

  async get(namespace: string, key: string): Promise<string | null> {
    const row = this.db
      .prepare("SELECT value, expires_at FROM kv_store WHERE namespace = ? AND key = ?")
      .get(namespace, key) as { value: string; expires_at: number | null } | undefined;
    if (!row) return null;
    if (row.expires_at !== null && Date.now() >= row.expires_at) {
      this.db.prepare("DELETE FROM kv_store WHERE namespace = ? AND key = ?").run(namespace, key);
      return null;
    }
    return row.value;
  }

  async put(
    namespace: string,
    key: string,
    value: string,
    expiresAt: number | null = null
  ): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO kv_store (namespace, key, value, expires_at, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(namespace, key) DO UPDATE SET
           value = excluded.value,
           expires_at = excluded.expires_at,
           updated_at = excluded.updated_at`
      )
      .run(namespace, key, value, expiresAt, Date.now());
  }

  async delete(namespace: string, key: string): Promise<boolean> {
    const removed = this.db
      .prepare("DELETE FROM kv_store WHERE namespace = ? AND key = ? RETURNING key")
      .all(namespace, key);
    return removed.length > 0;
  }

  // -------------------------------------------------------------------------
  // Atomic Payment Lock / CAS (PaymentLockDO parity)
  // -------------------------------------------------------------------------

  async acquirePaymentLock(input: AcquirePaymentLockInput): Promise<AcquirePaymentLockResult> {
    const now = Date.now();
    const inserted = this.db
      .prepare(
        `INSERT OR IGNORE INTO payment_locks (
          lock_key, network, payment_from, nonce, action_ref, amount,
          status, tx_hash, error_reason, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', NULL, NULL, ?, ?)
        RETURNING lock_key`
      )
      .all(
        input.lock_key,
        input.network,
        input.payment_from,
        input.nonce,
        input.action_ref,
        input.amount,
        now,
        now
      );

    const row = this.db
      .prepare("SELECT * FROM payment_locks WHERE lock_key = ?")
      .get(input.lock_key) as unknown as PaymentLockRecord;

    return {
      acquired: inserted.length === 1,
      lock: row,
    };
  }

  async resolvePaymentLock(
    lockKey: string,
    expectedStatus: LockStatus,
    nextStatus: "CONFIRMED" | "REVERTED",
    txHash: string | null,
    errorReason: string | null
  ): Promise<PaymentLockRecord | null> {
    const now = Date.now();
    const updated = this.db
      .prepare(
        `UPDATE payment_locks
         SET status = ?, tx_hash = ?, error_reason = ?, updated_at = ?
         WHERE lock_key = ? AND status = ?
         RETURNING *`
      )
      .get(nextStatus, txHash, errorReason, now, lockKey, expectedStatus) as
      | unknown
      | undefined;

    return (updated as PaymentLockRecord) ?? null;
  }

  async getPaymentLock(lockKey: string): Promise<PaymentLockRecord | null> {
    const row = this.db
      .prepare("SELECT * FROM payment_locks WHERE lock_key = ?")
      .get(lockKey) as unknown as PaymentLockRecord | undefined;
    return row ?? null;
  }

  // -------------------------------------------------------------------------
  // Inbox (InboxDO parity — ciphertext + idempotent receipts)
  // -------------------------------------------------------------------------

  getReceipt(actionRef: string): InboxReceiptRecord | null {
    const row = this.db
      .prepare("SELECT * FROM receipts WHERE action_ref = ?")
      .get(actionRef) as unknown as InboxReceiptRecord | undefined;
    return row ?? null;
  }

  storeInboxMessage(input: InboxMessageInput): { inserted: boolean; receipt: InboxReceiptRecord } {
    const now = Date.now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const insertedRows = this.db
        .prepare(
          `INSERT OR IGNORE INTO receipts (
            action_ref, recipient_handle, sender_id, thread_id, payload_hash, type,
            payment_status, payment_lock_key, payment_tx_hash, trust_level, received_at, acked_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
          RETURNING action_ref`
        )
        .all(
          input.action_ref,
          input.recipient_handle,
          input.sender_id,
          input.thread_id,
          input.payload_hash,
          input.type,
          input.payment_status,
          input.payment_lock_key,
          input.payment_tx_hash,
          input.trust_level,
          now
        );

      const inserted = insertedRows.length === 1;
      if (inserted) {
        this.db
          .prepare(
            `INSERT OR IGNORE INTO messages (
              action_ref, version, type, sender_id, recipient_handle, thread_id, timestamp,
              payload_hash, sig_alg, enc_alg, sender_pubkey, signature, ciphertext, nonce,
              ephemeral_pubkey, encapsulated_key, is_same_owner, payment_status,
              payment_lock_key, payment_tx_hash, trust_level, metadata_json, received_at, acked_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
          )
          .run(
            input.action_ref,
            input.version,
            input.type,
            input.sender_id,
            input.recipient_handle,
            input.thread_id,
            input.timestamp,
            input.payload_hash,
            input.sig_alg,
            input.enc_alg,
            input.sender_pubkey,
            input.signature,
            input.ciphertext,
            input.nonce,
            input.ephemeral_pubkey ?? null,
            input.encapsulated_key ?? null,
            input.is_same_owner ? 1 : 0,
            input.payment_status,
            input.payment_lock_key,
            input.payment_tx_hash,
            input.trust_level,
            input.metadata_json ?? null,
            now
          );
      }

      const receipt = this.db
        .prepare("SELECT * FROM receipts WHERE action_ref = ?")
        .get(input.action_ref) as unknown as InboxReceiptRecord;
      this.db.exec("COMMIT");
      return { inserted, receipt };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  listInboxMessages(recipientHandle: string, limit = 50): Array<Record<string, unknown>> {
    const safeLimit = Math.max(1, Math.min(limit, 100));
    const rows = this.db
      .prepare(
        `SELECT * FROM messages
         WHERE recipient_handle = ? AND acked_at IS NULL
         ORDER BY received_at ASC
         LIMIT ?`
      )
      .all(recipientHandle, safeLimit) as Array<Record<string, unknown>>;

    return rows.map((row) => ({
      action_ref: row.action_ref,
      version: row.version,
      type: row.type,
      sender_id: row.sender_id,
      recipient_handle: row.recipient_handle,
      thread_id: row.thread_id,
      timestamp: row.timestamp,
      payload_hash: row.payload_hash,
      sig_alg: row.sig_alg,
      enc_alg: row.enc_alg,
      sender_pubkey: row.sender_pubkey,
      signature: row.signature,
      ciphertext: row.ciphertext,
      nonce: row.nonce,
      ephemeral_pubkey: row.ephemeral_pubkey ?? undefined,
      encapsulated_key: row.encapsulated_key ?? undefined,
      is_same_owner: row.is_same_owner === 1,
      payment_status: row.payment_status,
      payment_tx_hash: row.payment_tx_hash ?? undefined,
      trust_level: row.trust_level,
      metadata:
        typeof row.metadata_json === "string" ? JSON.parse(row.metadata_json) : undefined,
      received_at: row.received_at,
    }));
  }

  ackAndDelete(
    actionRef: string,
    recipientHandle: string
  ): { found: boolean; deletedHotCopy: boolean; receipt: InboxReceiptRecord | null } {
    const now = Date.now();
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const existing = this.db
        .prepare("SELECT * FROM receipts WHERE action_ref = ? AND recipient_handle = ?")
        .get(actionRef, recipientHandle) as unknown as InboxReceiptRecord | undefined;
      if (!existing) {
        this.db.exec("COMMIT");
        return { found: false, deletedHotCopy: false, receipt: null };
      }
      const deleted = this.db
        .prepare(
          "DELETE FROM messages WHERE action_ref = ? AND recipient_handle = ? RETURNING action_ref"
        )
        .all(actionRef, recipientHandle);
      this.db
        .prepare(
          "UPDATE receipts SET acked_at = COALESCE(acked_at, ?) WHERE action_ref = ? AND recipient_handle = ?"
        )
        .run(now, actionRef, recipientHandle);
      const updated = this.db
        .prepare("SELECT * FROM receipts WHERE action_ref = ? AND recipient_handle = ?")
        .get(actionRef, recipientHandle) as unknown as InboxReceiptRecord;
      this.db.exec("COMMIT");
      return { found: true, deletedHotCopy: deleted.length > 0, receipt: updated };
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  // -------------------------------------------------------------------------
  // Quarantine (QuarantineDO parity — 48h TTL + periodic sweep)
  // -------------------------------------------------------------------------

  async putQuarantine(
    input: QuarantineRecordInput
  ): Promise<{ stored: boolean; expires_at: number }> {
    const now = Date.now();
    const expiresAt = now + input.ttl_ms;
    const inserted = this.db
      .prepare(
        `INSERT OR IGNORE INTO quarantine_entries (
          envelope_id, quarantine_token_hash, mail_from, rcpt_to, message_id, in_reply_to, references_first,
          thread_id, subject, text_body, html_body, stamp_envelope_json,
          dkim_pass, dmarc_pass, auth_results_json, untrusted_stamp_hints_json,
          trust_level, payment_status, settlement_tx_hash, received_at, expires_at, settled_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'untrusted_external', 'UNPAID_QUARANTINED', NULL, ?, ?, NULL)
        RETURNING envelope_id`
      )
      .all(
        input.envelope_id,
        input.quarantine_token_hash ?? null,
        input.mail_from,
        input.rcpt_to,
        input.message_id,
        input.in_reply_to,
        input.references_first,
        input.thread_id,
        input.subject,
        input.text_body,
        input.html_body,
        input.stamp_envelope_json,
        input.dkim_pass ? 1 : 0,
        input.dmarc_pass ? 1 : 0,
        input.auth_results_json,
        input.untrusted_stamp_hints_json,
        now,
        expiresAt
      );
    return { stored: inserted.length === 1, expires_at: expiresAt };
  }

  async getQuarantine(envelopeId: string): Promise<QuarantineStoredRecord | null> {
    const row = this.db
      .prepare("SELECT * FROM quarantine_entries WHERE envelope_id = ?")
      .get(envelopeId) as Record<string, unknown> | undefined;
    if (!row) return null;
    if (
      row.payment_status === "UNPAID_QUARANTINED" &&
      Date.now() >= Number(row.expires_at)
    ) {
      await this.deleteQuarantine(envelopeId);
      return null;
    }
    return {
      envelope_id: String(row.envelope_id),
      quarantine_token_hash: (row.quarantine_token_hash as string | null) ?? null,
      mail_from: String(row.mail_from),
      rcpt_to: String(row.rcpt_to),
      message_id: (row.message_id as string | null) ?? null,
      in_reply_to: (row.in_reply_to as string | null) ?? null,
      references_first: (row.references_first as string | null) ?? null,
      thread_id: String(row.thread_id),
      subject: (row.subject as string | null) ?? null,
      text_body: (row.text_body as string | null) ?? null,
      html_body: (row.html_body as string | null) ?? null,
      stamp_envelope_json: String(row.stamp_envelope_json),
      dkim_pass: row.dkim_pass === 1,
      dmarc_pass: row.dmarc_pass === 1,
      auth_results_json: String(row.auth_results_json),
      untrusted_stamp_hints_json: String(row.untrusted_stamp_hints_json),
      trust_level: "untrusted_external",
      payment_status: row.payment_status as "UNPAID_QUARANTINED" | "SETTLED",
      settlement_tx_hash: (row.settlement_tx_hash as string | null) ?? null,
      received_at: Number(row.received_at),
      expires_at: Number(row.expires_at),
      settled_at: (row.settled_at as number | null) ?? null,
      ttl_ms: Number(row.expires_at) - Number(row.received_at),
    };
  }

  async markQuarantineSettled(
    envelopeId: string,
    txHash: string | null
  ): Promise<{ updated: boolean }> {
    const updated = this.db
      .prepare(
        `UPDATE quarantine_entries
         SET payment_status = 'SETTLED',
             settlement_tx_hash = ?,
             settled_at = ?,
             text_body = NULL,
             html_body = NULL
         WHERE envelope_id = ? AND payment_status = 'UNPAID_QUARANTINED'
         RETURNING envelope_id`
      )
      .all(txHash, Date.now(), envelopeId);
    return { updated: updated.length === 1 };
  }

  async deleteQuarantine(envelopeId: string): Promise<boolean> {
    const removed = this.db
      .prepare("DELETE FROM quarantine_entries WHERE envelope_id = ? RETURNING envelope_id")
      .all(envelopeId);
    return removed.length > 0;
  }

  async purgeExpiredQuarantine(nowMs = Date.now()): Promise<number> {
    const removed = this.db
      .prepare(
        `DELETE FROM quarantine_entries
         WHERE payment_status = 'UNPAID_QUARANTINED' AND expires_at <= ?
         RETURNING envelope_id`
      )
      .all(nowMs);
    // Also clean expired KV records opportunistically.
    this.db
      .prepare("DELETE FROM kv_store WHERE expires_at IS NOT NULL AND expires_at <= ?")
      .run(nowMs);
    return removed.length;
  }

  close(): void {
    this.db.close();
  }
}
