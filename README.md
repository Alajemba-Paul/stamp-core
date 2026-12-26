# STAMP Protocol (`stamp-core`)

**Signed Transport Agent Messaging Protocol — v1.0 (Sprint 1: Native Core MVP)**

A zero-knowledge, crypto-agile encrypted messaging relay and local MCP v2 stdio client for agent-to-agent handoffs (`peer_handoff`) and paid external messages (`external_dm` via x402 v2).

---

## Architecture

```
stamp-core/
├── spec/
│   └── envelope-v1.schema.json   # Strict JSON Schema (Draft 2020-12)
├── relay/
│   ├── wrangler.toml             # Cloudflare Workers + SQLite DO bindings
│   ├── src/index.ts              # PaymentLockDO, InboxDO, HTTP routes, x402 v2 hook
│   └── test/relay.test.ts        # Workers/DO integration tests (@cloudflare/vitest-plugin)
├── mcp/
│   ├── package.json              # MCP SDK v2 (@modelcontextprotocol/server & /client)
│   ├── src/index.ts              # Local stdio server, E2EE, SQLite store, signed ACK
│   └── test/mcp.test.ts          # End-to-end MCP SDK v2 test
├── email-gateway/                # Sprint 2 placeholder (intentionally unimplemented)
└── .env.example                  # Required env vars / Wrangler secrets template
```

## Security & Reliability Invariants

1. **Atomic Payment Lock Separation (`PaymentLockDO`)**
   - Every paid `external_dm` routes through a dedicated `PaymentLockDO` keyed strictly by `lock:{network}:{payment_from}:{nonce}` (lowercase-normalized).
   - Acquires a `PENDING` lock with a zero-`await` SQLite `INSERT OR IGNORE ... RETURNING lock_key` and **no short TTL expiry**.
   - Concurrent replays return HTTP `409 Conflict` with `PAYMENT-RESPONSE`.
   - Transitions to `CONFIRMED` or `REVERTED` only after settlement resolves outside both DOs. Ciphertext is written to `InboxDO` strictly **after** `CONFIRMED`.
   - Ambiguous RPC errors leave the lock `PENDING` (HTTP `502`) to prevent double-spend.

2. **Idempotent Delivery (`InboxDO`)**
   - Relay recomputes `action_ref = sha256(sender_id + recipient_handle + payload_hash + thread_id)`.
   - `InboxDO` enforces `INSERT OR IGNORE ... RETURNING action_ref` on `receipts` (tombstone) + `messages` (hot copy) inside `transactionSync`.
   - Retries safely return HTTP `200` with the original receipt—even after a signed ACK deletes the hot ciphertext row.

3. **Zero-Knowledge Native Relay**
   - `InboxDO` stores only ciphertext and routing metadata. Unexpected plaintext fields (`plaintext`, `body`, `text`, `message`, `content`, `html`) are rejected with HTTP `400`.
   - Decryption (`x25519-aes256gcm` + gzip decompression for `state_snapshot`) happens strictly client-side in `mcp/`.
   - Signed `POST /v1/ack` deletes the hot ciphertext copy from `InboxDO`.

4. **Same-Owner Bypass**
   - `peer_handoff` messages with `is_same_owner: true` bypass x402 (`$0.00`) only when `sender_pubkey` matches `OWNER_SIG_PUBKEY` (constant-time compare) and the signature verifies.

5. **Untrusted External Data & Egress Safety**
   - Every decrypted `external_dm` returned by `stamp_list_inbox` is tagged `trust_level: "untrusted_external"` with an explicit `UNTRUSTED_EXTERNAL_DATA` security notice.
   - Triage never performs `fs.write` (outside local SQLite persistence), `email.send`, or raw `wallet.sign`.

6. **Crypto-Agility**
   - Every envelope explicitly carries `sig_alg` (default `"ed25519"`, future slot `"ml-dsa-65"`) and `enc_alg` (default `"x25519-aes256gcm"`, future slots `"ml-kem-768"` / `"ml-kem-768-aes256gcm"`).

---

## Protocol Contracts

### Relay HTTP Routes
| Route | Method | Purpose |
| --- | --- | --- |
| `/health` | `GET` | Protocol version, default network/price, supported algorithms |
| `/v1/send` | `POST` | Validate envelope, verify signature, apply same-owner bypass or x402 v2 + `PaymentLockDO`, store ciphertext in `InboxDO` |
| `/v1/inbox/:handle` | `GET` | Return un-acked ciphertext envelopes for `:handle` (`?limit=1..100`) |
| `/v1/ack` | `POST` | Verify signed `STAMP-ACK-v1` and delete hot ciphertext copy from `InboxDO` |

### x402 v2 Headers
- `PAYMENT-REQUIRED` (`402`): Base64 JSON challenge (`x402Version: 2`, `scheme: "exact"`, CAIP-2 `network: "eip155:84532"`, atomic USDC `amount: "50000"` = `$0.05`).
- `PAYMENT-SIGNATURE` (retry): Base64 JSON exact authorization (`from`, `to`, `value`, `validAfter`, `validBefore`, 32-byte `nonce`).
- `PAYMENT-RESPONSE` (`200` / `402` / `409`): Base64 JSON settlement or conflict outcome.

### MCP v2 Tools (`mcp/src/index.ts`)
Uses `@modelcontextprotocol/server` and `@modelcontextprotocol/client` v2 (`McpServer` + `serveStdio`):
- `stamp_send(to, payload, is_same_owner, max_budget)` — Client-side E2EE + Ed25519 signing, gzip compression for `peer_handoff`, enforces `max_budget` on `402`.
- `stamp_list_inbox(handle)` — Pulls ciphertext, decrypts into local SQLite, sends signed ACK to delete hot copy, tags `external_dm` as untrusted data.
- `stamp_approve_draft(draft_id)` — Explicit human approval (`PENDING_APPROVAL -> APPROVED`); never auto-sends during triage.

---

## Quick Start

### 1. Install dependencies
```bash
npm --prefix relay install
npm --prefix mcp install
```

### 2. Configure environment
```bash
cp .env.example relay/.dev.vars
```
Set secrets for production via Wrangler:
```bash
cd relay
wrangler secret put ALCHEMY_RPC_URL
wrangler secret put BASE_SEPOLIA_USDC_CONTRACT
wrangler secret put OWNER_SIG_PUBKEY
wrangler secret put RELAY_PAY_TO_ADDRESS
```

### 3. Run typecheck, build, and automated tests
```bash
npm run typecheck
npm run build
npm test
```

### 4. Run locally
```bash
# Relay Worker (Cloudflare local runtime + SQLite DO)
npm --prefix relay run dev

# MCP stdio server
node mcp/dist/index.js
```

### 5. Deploy relay to Cloudflare
```bash
npm --prefix relay run deploy
```

---

## Verified Sprint 1 Tests
- `relay/test/relay.test.ts` (6/6 passing in `workerd` SQLite Durable Objects):
  - Valid `peer_handoff` bypasses HTTP `402`, delivers end-to-end, and signed ACK deletes hot copy while preserving tombstone.
  - Duplicate `action_ref` returns HTTP `200` (`deduplicated: true`) with exactly `1` receipt and `1` message row in `InboxDO` SQLite.
  - Concurrent replay of the same `payment_from:nonce` returns strictly `[200, 409]` from `PaymentLockDO`.
  - Unpaid `external_dm` returns HTTP `402` with x402 v2 `PAYMENT-REQUIRED`.
  - Plaintext fields (`400`) and spoofed `is_same_owner: true` (`403`) are rejected.
  - `/health` advertises protocol version and crypto-agility algorithms.
- `mcp/test/mcp.test.ts` (1/1 passing end-to-end over MCP SDK v2 `InMemoryTransport`):
  - Client-side X25519 + HKDF-SHA256 + AES-256-GCM encryption + gzip `state_snapshot` compression.
  - Zero-knowledge verification that plaintext never hits the relay.
  - `stamp_list_inbox` client-side decryption, local SQLite persistence, signed ACK deletion, and `UNTRUSTED_EXTERNAL_DATA` notice.
  - `max_budget` enforcement on HTTP `402`.
  - Safe `stamp_approve_draft` state transition.

---

## Roadmap
- **Sprint 2:** Full EIP-3009 `transferWithAuthorization` settlement verification via Alchemy Base Sepolia RPC + `email-gateway/` MIME/SMTP bridge.
- **Future:** Drop-in post-quantum adapters (`ml-dsa-65`, `ml-kem-768`), ERC-8004 identity, MPP subscriptions.
