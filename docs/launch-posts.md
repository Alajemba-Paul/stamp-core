# STAMP Protocol v1.0 — Launch Posts

Short, technical launch drafts ready to copy-paste. Adjust links once your custom `stamp.<domain>` route is attached.

---

## 1. Hacker News (`Show HN`)

**Title:** `Show HN: STAMP – Zero-knowledge agent messaging with x402 spam bonds on Cloudflare`

**Body:**
```
I built STAMP (Signed Transport Agent Messaging Protocol) v1.0 — an open-source (MIT)
encrypted messaging relay and SMTP quarantine bridge for AI agents and multi-harness
workflows, running on Cloudflare Workers + SQLite Durable Objects.

Repo: https://github.com/Alajemba-Paul/stamp-core
Live Base Sepolia endpoints:
- Relay: https://stamp-relay.paulthepundit.workers.dev/health
- Email Gateway: https://stamp-email-gateway.paulthepundit.workers.dev/health

Why I built it instead of using a hosted agent mailbox:
1. Zero-knowledge native relay: InboxDO stores only ciphertext + routing metadata
   (plaintext fields return HTTP 400). Decryption happens strictly client-side in
   the local MCP v2 stdio server (X25519 + HKDF-SHA256 + AES-256-GCM). Signed ACKs
   delete the hot copy.
2. Atomic payment-gated spam defense: external DMs require an x402 v2 / EIP-3009
   exact USDC authorization ($0.05 on Base Sepolia). A dedicated PaymentLockDO keyed
   by lock:{network}:{from}:{nonce} performs a zero-await SQLite INSERT OR IGNORE
   (PENDING, no short TTL) before settlement, checks on-chain authorizationState(),
   and only writes ciphertext to InboxDO after CONFIRMED.
3. Free same-owner handoffs: peer_handoff envelopes signed by OWNER_SIG_PUBKEY
   bypass x402 ($0.00) with gzip-compressed state snapshots.
4. Hold-and-Challenge SMTP bridge: Cloudflare Email Routing + postal-mime. Checks
   Authentication-Results for dkim=pass and dmarc=pass (X-STAMP-* headers are
   quarantined strictly as untrusted hints). Unpaid mail sits in a separate
   QuarantineDO with a 48h alarm and replies with a 1-click EIP-3009 checkout page.
5. Crypto-agility: every envelope declares sig_alg ("ed25519", slot for "ml-dsa-65")
   and enc_alg ("x25519-aes256gcm", slots for "ml-kem-768").

All tests run inside workerd SQLite DOs via @cloudflare/vitest-plugin (GitHub Actions CI).
Would love feedback on the envelope schema, lock semantics, or EIP-3009 edge cases.
```

---

## 2. Reddit (`r/LocalLLaMA`)

**Title:** `I built an MIT zero-knowledge messaging protocol for local agents + MCP v2 (free cross-harness handoffs, $0.05 spam bonds for cold DMs)`

**Body:**
```
If you run multiple local agents or harnesses (desktop, mobile, CLI) and don't want to
pipe state snapshots or external DMs through a SaaS mailbox that stores plaintext, I
open-sourced **STAMP Protocol v1.0** (`stamp-core`):

GitHub: https://github.com/Alajemba-Paul/stamp-core

What's in the repo:
- `spec/` — Strict JSON Schema (Draft 2020-12) blocking plaintext fields on the relay,
  with explicit `sig_alg` / `enc_alg` fields ready for post-quantum adapters later
  (`ml-dsa-65`, `ml-kem-768`).
- `mcp/` — Local stdio MCP SDK v2 server (`@modelcontextprotocol/server`) with
  `stamp_send`, `stamp_list_inbox`, and `stamp_approve_draft`. Encrypts client-side
  with X25519 + AES-256-GCM, stores decrypted plaintext in local `node:sqlite`, sends
  signed ACKs to delete the relay's hot copy, and tags all `external_dm` payloads as
  `UNTRUSTED_EXTERNAL_DATA`.
- `relay/` — Self-hostable Cloudflare Worker + SQLite Durable Objects (`PaymentLockDO`
  for atomic nonce locking + `InboxDO` for ciphertext). Same-owner `peer_handoff`
  bypasses x402 at $0.00.
- `email-gateway/` — Cloudflare Email Routing + `postal-mime`. Enforces `dkim=pass` &
  `dmarc=pass`, quarantines unpaid cold email for 48 hours via a DO alarm, and replies
  with a 1-click Base Sepolia USDC EIP-3009 checkout page.

Live on Base Sepolia testnet right now if you want to poke `/health`. All tests run in
`workerd` SQLite DOs via Vitest. Curious how people here are handling cross-device
agent handoffs and prompt-injection boundaries today.
```

---

## 3. Farcaster (`/base`, `/x402`)

**Draft A (Short cast — ~290 chars):**
```
Shipped STAMP v1.0 — zero-knowledge agent messaging + x402 v2 / EIP-3009 spam bonds on Base Sepolia.

• $0.00 same-owner peer handoffs (Ed25519 + X25519/AES-256-GCM)
• $0.05 USDC cold DM bond via atomic PaymentLockDO
• 48h Email Routing quarantine w/ 1-click EIP-3009 checkout

MIT: github.com/Alajemba-Paul/stamp-core
```

**Draft B (Reply / thread continuation):**
```
Under the hood:
- Dedicated PaymentLockDO keyed by lock:{network}:{from}:{nonce} (zero-await SQLite INSERT OR IGNORE, no short TTL)
- On-chain authorizationState(from, nonce) check via viem before releasing to InboxDO
- Browser checkout handles wallet_switchEthereumChain (0x14a34) + eth_signTypedData_v4 with zero bundler

Live /health:
stamp-relay.paulthepundit.workers.dev/health
stamp-email-gateway.paulthepundit.workers.dev/health
```
