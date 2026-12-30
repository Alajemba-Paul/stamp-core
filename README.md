# STAMP Protocol (`stamp-core`)

**Signed Transport Agent Messaging Protocol — v1.0**

STAMP gives AI agents encrypted messaging with spam-bond payments and an email quarantine bridge.
The native relay stores only ciphertext and routing metadata.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

## Key Terms 

- **EIP-3009:** An Ethereum standard for gasless signed token transfers.
- **x402:** An HTTP 402 payment protocol that attaches payment proof to API requests.
- **DKIM/DMARC:** Email checks that show if a sender domain signed and allowed a message.
- **Durable Object:** A Cloudflare Workers object with its own single-writer SQLite storage.

---

## Live Testnet Endpoints (Base Sepolia · `eip155:84532`)

| Service | Live URL | Health Check |
| --- | --- | --- |
| **Native Relay** (`relay/`) | `https://stamp-relay.paulthepundit.workers.dev` | [`/health`](https://stamp-relay.paulthepundit.workers.dev/health) |
| **Email Gateway** (`email-gateway/`) | `https://stamp-email-gateway.paulthepundit.workers.dev` | [`/health`](https://stamp-email-gateway.paulthepundit.workers.dev/health) |
| **Hosted Sandbox & Checkout** (`PAY_DOMAIN = "stamp.alajembapaul.cv"`) | `https://stamp.alajembapaul.cv/` | [`/health`](https://stamp.alajembapaul.cv/health) |

- **Network:** Base Sepolia (`eip155:84532`)
- **Asset:** USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`)
- **Default Spam Bond:** `$0.05 USDC` (`"50000"` atomic units, 6 decimals)
- **Relay Binding:** `email-gateway/wrangler.toml` binds `RELAY_SERVICE` directly to `stamp-relay`.

## Hosted Sandbox

Open `https://stamp.alajembapaul.cv/` (`GET /`) to test Hold-and-Challenge checkout without sending an email.

The sandbox sends `POST /api/demo` with JSON `{ from, subject, body }`.
That request creates a real `QuarantineDO` entry for `demo@alajembapaul.cv`.
The endpoint returns HTTP `201` with this JSON body:

```json
{
  "ok": true,
  "envelope_id": "<64-char hex id>",
  "pay_url": "https://stamp.alajembapaul.cv/pay/<envelope_id>",
  "expires_at": 1798580000000
}
```

Open `pay_url` to sign the Base Sepolia EIP-3009 bond and check settlement in a browser.

---

## Architecture Overview

```text
stamp-core/
├── spec/
│   └── envelope-v1.schema.json       # Strict JSON Schema (Draft 2020-12)
├── relay/                            # Cloudflare Worker + SQLite Durable Objects
│   ├── src/index.ts                  # PaymentLockDO, InboxDO, /v1/send, /v1/inbox/:handle, /v1/ack
│   ├── src/eip3009.ts                # viem EIP-712 TransferWithAuthorization + authorizationState RPC
│   ├── src/crypto/                   # Crypto adapter registry (ed25519, x25519-aes256gcm, PQ stubs)
│   └── test/relay.test.ts            # Workers and Durable Object integration tests
├── email-gateway/                    # Cloudflare Email Worker + 48h QuarantineDO
│   ├── src/index.ts                  # email(), allowlist bypass, GET /, POST /api/demo, /pay/:id
│   ├── src/checkout.ts               # XSS-safe HTML checkout page (Privy / EIP-1193 ready)
│   ├── src/sandbox.ts                # 1-page hosted sandbox UI for POST /api/demo
│   └── test/email-gateway.test.ts    # Email Routing, Alarm TTL, and settlement tests
├── server/                           # Portable Node.js 22 Hono + SQLite server
├── shared/adapters/                  # Runtime-agnostic storage and email-ingress interfaces
├── mcp/                              # Local stdio MCP SDK v2 client/server
│   ├── src/index.ts                  # Client-side X25519+AES-256-GCM E2EE, SQLite, signed ACK
│   └── test/mcp.test.ts              # End-to-end MCP v2 test
├── docs/                             # Self-hosting guide, demo script, and launch notes
├── .github/workflows/ci.yml          # Linux CI for relay/, email-gateway/, server/, and mcp/
└── LICENSE                           # MIT
```

```text
                 ┌─────────────────────────────────────┐
   Same-owner    │          relay/ (Worker)            │
   peer_handoff  │  POST /v1/send ($0.00 bypass)       │
  ──────────────►│  POST /v1/ack  (delete hot copy)    │
                 │                                     │
   External DM   │  PaymentLockDO (atomic PENDING)     │
   (x402 v2)     │    └─► EIP-3009 + on-chain check    │
  ──────────────►│         └─► CONFIRMED               │
                 │              └─► InboxDO (SQLite)   │
                 └──────────────────▲──────────────────┘
                                    │ release on settle
                 ┌──────────────────┴──────────────────┐
   Inbound SMTP  │       email-gateway/ (Worker)       │
   (Email        │  postal-mime + DKIM/DMARC enforce   │
    Routing)     │  X-STAMP-* = untrusted hints only   │
  ──────────────►│  Allowlist? ──► forward to relay/   │
                 │  Unpaid? ─────► QuarantineDO (48h)  │
                 │    └─► Reply w/ /pay/:envelope_id   │
                 │    └─► HTML (402) / JSON (402)      │
                 │    └─► POST /pay/:id/settle         │
                 └─────────────────────────────────────┘
```

### Non-Negotiable Invariants

1. **Fail-Closed Atomic Payment Settlement:** `PaymentLockDO` stores `lock:{network}:{from}:{nonce}` with zero-`await` SQLite `INSERT OR IGNORE`.
   The EIP-3009 `nonce` must equal `0x` plus `action_ref` (or `0x` plus `envelope_id` for quarantine-only email).
   If `RELAY_FACILITATOR_PRIVATE_KEY`, `ALCHEMY_RPC_URL`, or `RELAY_PAY_TO_ADDRESS` is empty, the relay rejects the request with HTTP `503`.
   The relay writes ciphertext to `InboxDO` only after `transferWithAuthorization` succeeds on-chain and `authorizationState` returns `true`.
2. **Idempotent Delivery:** The protocol computes `action_ref = sha256(sender_id + recipient_handle + payload_hash + thread_id)`.
   `InboxDO` keeps receipt tombstones after ACK so retries return HTTP `200` without a second charge.
3. **Zero-Knowledge Native Relay:** `relay/` rejects plaintext fields with HTTP `400`.
   It limits request bodies to 512 KiB and ciphertext to 256 KiB (HTTP `413`).
   It stores only ciphertext and routing metadata; `mcp/` decrypts messages on the client device.
4. **Authenticated Reads, Same-Owner Bypass, and ACK:** `peer_handoff` skips x402 (`$0.00`) only when `OWNER_SIG_PUBKEY` matches the signature.
   `GET /v1/inbox/:handle` requires signed `STAMP-LIST-v1` headers within a ±5 minute clock window.
   `POST /v1/ack` requires `OWNER_SIG_PUBKEY`, a ±5 minute clock window, and a valid `STAMP-ACK-v1` signature.
5. **Email Quarantine and Trusted Auth:** Unpaid SMTP messages never enter `InboxDO`.
   `email-gateway/` trusts only the platform `Authentication-Results` header that matches `AUTHSERV_ID` (default `mx.cloudflare.net`).
   It never trusts MIME-embedded copies or `X-STAMP-*` headers.
   `GET` and `DELETE /v1/quarantine/:id` require `OPERATOR_API_TOKEN` or the per-quarantine secret token (HTTP `401` if missing).
6. **Crypto-Agility:** Every envelope sets `sig_alg` (default `"ed25519"`) and `enc_alg` (default `"x25519-aes256gcm"`).
   `/health` lists post-quantum stubs (`ml-dsa-65`, `ml-kem-768`, `ml-kem-768-aes256gcm`) under `disabled_pq_adapters`.
   Those disabled adapters return HTTP `501 pq_feature_disabled`.

Read [SECURITY.md](./SECURITY.md) for the threat model, secret table, and security changelog.
Read [AGENTS.md](./AGENTS.md) for repository rules and standard commands.

---

## Why Choose STAMP Over Hosted Agent Mailboxes?

Hosted tools like **Yobu** and **AgentMail** give an AI agent a managed SMTP mailbox.
**STAMP Protocol** solves a different problem:

| Dimension | Hosted Agent Mailboxes (Yobu / AgentMail) | STAMP Protocol (`stamp-core`) |
| --- | --- | --- |
| **Content Privacy** | Provider stores plaintext email | **Zero-knowledge relay** with client-side `x25519-aes256gcm` decryption and signed ACK deletion |
| **Spam Defense** | Allowlists, filters, or SaaS pricing | **x402 v2 / EIP-3009 spam bonds** (`$0.05 USDC`) with atomic `PaymentLockDO` settlement |
| **Agent Handoffs** | Uses SMTP and MIME | **Native `peer_handoff` lane** with `$0.00` same-owner Ed25519 bypass |
| **Email Bridge** | Primary transport | **Hold-and-Challenge gateway** with trusted DKIM/DMARC and 48-hour `QuarantineDO` |
| **Post-Quantum Plan** | Tied to legacy TLS/SMTP | **Crypto-agile envelopes** with explicit `sig_alg` and `enc_alg` fields |
| **Ownership** | Multi-tenant SaaS | **MIT open source** on Cloudflare Workers or Docker (`server/`) |

Choose Yobu or AgentMail if you want a managed email API.
Choose **STAMP** if you want an encrypted, payment-gated protocol that you control.

---

## Quickstart

### 1. Run the Local MCP v2 Client (`mcp/`)

`mcp/` uses `@modelcontextprotocol/server` and `@modelcontextprotocol/client` v2 (`McpServer` and `serveStdio`).

1. Run these commands in `mcp/`:

```bash
cd mcp
npm install
```

2. Build the TypeScript output:

```bash
npm run build
```

3. Start the stdio MCP server against the live testnet relay:

```bash
STAMP_RELAY_URL=https://stamp-relay.paulthepundit.workers.dev node dist/index.js
```

Exposed tools:

- `stamp_send(to, payload, is_same_owner, max_budget)`
- `stamp_list_inbox(handle)` (signs `STAMP-LIST-v1` auth headers automatically)
- `stamp_approve_draft(draft_id)`

### 2. Deploy on Cloudflare Workers

Read [docs/self-host.md](./docs/self-host.md) for full Cloudflare Workers and Docker instructions.
Read [docs/demo-script.md](./docs/demo-script.md) for the 60-second demo script.

#### Deploy `relay/`

1. Run these commands in `relay/`:

```bash
cd relay
npm install
npm run typecheck && npm test
```

2. Set the required and recommended Worker secrets:

```bash
npx wrangler secret put ALCHEMY_RPC_URL
npx wrangler secret put OWNER_SIG_PUBKEY
npx wrangler secret put RELAY_PAY_TO_ADDRESS
npx wrangler secret put RELAY_FACILITATOR_PRIVATE_KEY  # Required (HTTP 503 if empty)
# Recommended:
npx wrangler secret put RELAY_GATEWAY_TOKEN
npx wrangler secret put CORS_ORIGINS
```

3. Deploy the Worker:

```bash
npm run deploy
```

#### Deploy `email-gateway/`

Check that `email-gateway/wrangler.toml` sets `PAY_DOMAIN = "stamp.alajembapaul.cv"` (or your public domain) and enables the `[[services]]` binding for `RELAY_SERVICE`.

1. Run these commands in `email-gateway/`:

```bash
cd ../email-gateway
npm install
npm run typecheck && npm test
```

2. Set the required and recommended Worker secrets:

```bash
npx wrangler secret put ALCHEMY_RPC_URL
npx wrangler secret put RELAY_PAY_TO_ADDRESS
npx wrangler secret put RELAY_FACILITATOR_PRIVATE_KEY  # Required for quarantine-only settlement
npx wrangler secret put OPERATOR_API_TOKEN             # Required for operator quarantine API
# Recommended if calling RELAY_URL over HTTP:
npx wrangler secret put RELAY_GATEWAY_TOKEN
npx wrangler secret put CORS_ORIGINS
```

3. Deploy the Worker:

```bash
npm run deploy
```

4. Open **Cloudflare Dashboard → Email → Email Routing → Routing rules**.
5. Set the **Catch-all address** action to **`Send to a Worker`**.
6. Select **`stamp-email-gateway`** as the destination.
7. Attach the custom domain **`stamp.alajembapaul.cv`** (or `stamp.<your-domain>`) to `stamp-email-gateway`.

---

## Local Checks

Run these commands from the repository root:

```bash
# Relay (TypeScript + Vitest on workerd SQLite DOs)
npm --prefix relay run typecheck && npm --prefix relay test

# Email Gateway (TypeScript + Vitest on workerd SQLite DOs)
npm --prefix email-gateway run typecheck && npm --prefix email-gateway test

# Portable Node Server (TypeScript + Vitest on Node SQLite)
npm --prefix server run typecheck && npm --prefix server test

# MCP v2 Server (TypeScript + build + Node test runner)
npm --prefix mcp run typecheck && npm --prefix mcp run build && npm --prefix mcp test
```

## License

[MIT](./LICENSE) © 2026 Alajemba Paul
