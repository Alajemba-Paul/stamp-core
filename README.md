# STAMP Protocol (`stamp-core`)

**Signed Transport Agent Messaging Protocol — v1.0**

Zero-knowledge, crypto-agile encrypted messaging for AI agents and human-owned harnesses, paired with atomic **x402 v2 / EIP-3009** spam-bond payments and a **Cloudflare Email Routing** quarantine bridge.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

---

## Live Testnet Endpoints (Base Sepolia · `eip155:84532`)

| Service | Live URL | Health Check |
| --- | --- | --- |
| **Native Relay** (`relay/`) | `https://stamp-relay.paulthepundit.workers.dev` | [`/health`](https://stamp-relay.paulthepundit.workers.dev/health) |
| **Email Gateway** (`email-gateway/`) | `https://stamp-email-gateway.paulthepundit.workers.dev` | [`/health`](https://stamp-email-gateway.paulthepundit.workers.dev/health) |

- **Network:** Base Sepolia (`eip155:84532`)
- **Asset:** USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`)
- **Default Spam Bond:** `$0.05 USDC` (`"50000"` atomic units, 6 decimals)

---

## Architecture Overview

```
stamp-core/
├── spec/
│   └── envelope-v1.schema.json       # Strict JSON Schema (Draft 2020-12)
├── relay/                            # Cloudflare Worker + SQLite Durable Objects
│   ├── src/index.ts                  # PaymentLockDO, InboxDO, /v1/send, /v1/inbox/:handle, /v1/ack
│   ├── src/eip3009.ts                # viem EIP-712 TransferWithAuthorization + authorizationState RPC
│   └── test/relay.test.ts            # Workers/DO integration tests (9/9 passing)
├── email-gateway/                    # Cloudflare Email Worker + 48h QuarantineDO
│   ├── src/index.ts                  # email(message, env, ctx), allowlist bypass, /pay/:id & /settle
│   ├── src/checkout.ts               # Minimal, XSS-safe HTML checkout page (Privy / EIP-1193 ready)
│   └── test/email-gateway.test.ts    # Email Routing + Alarm TTL + Settlement tests
├── mcp/                              # Local stdio MCP SDK v2 Server
│   ├── src/index.ts                  # Client-side X25519+AES-256-GCM E2EE, SQLite, signed ACK
│   └── test/mcp.test.ts              # End-to-end MCP v2 test
├── .github/workflows/ci.yml          # Linux CI: typecheck + Vitest for relay/ & email-gateway/
└── LICENSE                           # MIT
```

```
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
1. **Atomic Payment Lock Separation:** `PaymentLockDO` (`lock:{network}:{from}:{nonce}`) performs a zero-`await` SQLite `INSERT OR IGNORE ... RETURNING lock_key` (`PENDING`, no short TTL). Ciphertext is written to `InboxDO` **only after** settlement resolves to `CONFIRMED`.
2. **Idempotent Delivery:** `action_ref = sha256(sender_id + recipient_handle + payload_hash + thread_id)`. `InboxDO` preserves receipt tombstones across ACKs so retries safely return HTTP `200` and never double-charge.
3. **Zero-Knowledge Native Relay:** `relay/` rejects plaintext fields (`400`) and stores only ciphertext + routing metadata. Decryption happens strictly client-side in `mcp/`. Signed `POST /v1/ack` deletes the hot copy.
4. **Same-Owner Bypass:** `peer_handoff` envelopes signed by `OWNER_SIG_PUBKEY` bypass x402 (`$0.00`) for real-time cross-harness state snapshots.
5. **Email Quarantine & Auth:** Unpaid SMTP messages never touch `InboxDO`. `Authentication-Results` must contain both `dkim=pass` and `dmarc=pass`. `X-STAMP-*` headers are quarantined strictly as untrusted hints.
6. **Crypto-Agility:** Every envelope explicitly declares `sig_alg` (default `"ed25519"`, slot for `"ml-dsa-65"`) and `enc_alg` (default `"x25519-aes256gcm"`, slots for `"ml-kem-768"` / `"ml-kem-768-aes256gcm"`).

---

## Why not Yobu / AgentMail?

Email-native agent inbox tools like **Yobu** and **AgentMail** are great for giving an AI agent a conventional hosted SMTP mailbox quickly. **STAMP Protocol** solves a different problem:

| Dimension | Hosted Agent Mailboxes (Yobu / AgentMail) | STAMP Protocol (`stamp-core`) |
| --- | --- | --- |
| **Content Privacy** | Provider-hosted plaintext email storage | **Zero-knowledge native relay** — ciphertext only, client-side `x25519-aes256gcm` decryption, signed ACK deletes hot copy |
| **Spam & Sybil Defense** | Allowlists, filters, or SaaS pricing tiers | **Protocol-level x402 v2 / EIP-3009 spam bonds** (`$0.05 USDC`) verified with atomic `PaymentLockDO` + on-chain `authorizationState` |
| **Agent-to-Agent Handoffs** | Forced through SMTP/MIME overhead | **Native `peer_handoff` lane** — compressed `state_snapshot`, `$0.00` same-owner bypass via Ed25519 signature |
| **Email Compatibility** | Primary transport | **Hold-and-Challenge gateway** — accepts legacy SMTP via Cloudflare Email Routing, enforces DKIM/DMARC, holds unpaid mail in 48h `QuarantineDO` |
| **Post-Quantum Readiness** | Tied to legacy TLS/SMTP | **Crypto-agile envelopes** with explicit `sig_alg` & `enc_alg` (`ml-dsa-65` / `ml-kem-768` ready) |
| **Ownership & Hosting** | Multi-tenant SaaS dependency | **MIT open source & self-hostable** in minutes on your own Cloudflare account (Workers + SQLite DOs) |

Use Yobu/AgentMail when you just want a managed email API. Use **STAMP** when you want an **encrypted, spam-resistant, payment-gated transport protocol** you own end-to-end.

---

## Quickstart

### 1. Run the Local MCP v2 Server (`mcp/`)
Uses `@modelcontextprotocol/server` and `@modelcontextprotocol/client` v2 (`McpServer` + `serveStdio`):

```bash
cd mcp
npm install
npm run build
STAMP_RELAY_URL=https://stamp-relay.paulthepundit.workers.dev node dist/index.js
```

Exposed tools:
- `stamp_send(to, payload, is_same_owner, max_budget)`
- `stamp_list_inbox(handle)`
- `stamp_approve_draft(draft_id)`

### 2. Self-Host on Cloudflare Workers

#### Deploy `relay/`
```bash
cd relay
npm install
npm run typecheck && npm test

npx wrangler secret put ALCHEMY_RPC_URL
npx wrangler secret put OWNER_SIG_PUBKEY
npx wrangler secret put RELAY_PAY_TO_ADDRESS
# Optional: broadcasts transferWithAuthorization on-chain
# npx wrangler secret put RELAY_FACILITATOR_PRIVATE_KEY

npm run deploy
```

#### Deploy `email-gateway/`
Update `PAY_DOMAIN` and optional `ALLOWLIST_SENDERS` in `email-gateway/wrangler.toml`, then:
```bash
cd ../email-gateway
npm install
npm run typecheck && npm test

npx wrangler secret put ALCHEMY_RPC_URL
npx wrangler secret put RELAY_PAY_TO_ADDRESS

npm run deploy
```

In **Cloudflare Dashboard → Email → Email Routing → Routing rules**:
- Set **Catch-all address** → Action: **`Send to a Worker`** → Destination: **`stamp-email-gateway`** (`Active`).
- Attach custom domain **`pay.<your domain>`** to `stamp-email-gateway` so Hold-and-Challenge checkout links serve both browsers (`Accept: text/html`) and x402 API clients (`402` + `PAYMENT-REQUIRED`).

---

## Local Verification

```bash
# Relay (TypeScript + Vitest on workerd SQLite DOs)
npm --prefix relay run typecheck && npm --prefix relay test

# Email Gateway (TypeScript + Vitest on workerd SQLite DOs)
npm --prefix email-gateway run typecheck && npm --prefix email-gateway test

# MCP v2 Server (TypeScript + Node test runner)
npm --prefix mcp run typecheck && npm --prefix mcp run build && npm --prefix mcp test
```

## License

[MIT](./LICENSE) © 2026 Alajemba Paul
