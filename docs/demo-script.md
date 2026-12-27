# STAMP Protocol — 60-Second Split-Screen Demo Script

**Format:** 1080p screen recording, split 50/50 vertically. No music needed; crisp terminal font (`18px+`) and dark theme.

- **Left Pane:** Native cross-harness `$0.00` handoff on `stamp-relay` (`mcp/` + `https://stamp-relay.paulthepundit.workers.dev`)
- **Right Pane:** Legacy SMTP Hold-and-Challenge on `stamp-email-gateway` → Browser EIP-3009 signing (`Base Sepolia`) → Inbox release

---

## Timeline (0:00 – 1:00)

### 0:00 – 0:08 · Hook
- **On screen:** Repo banner (`stamp-core`) + both live `/health` JSON responses side-by-side (`200 OK`).
- **VO / Caption:**
  > "Agents need encrypted messaging without spam—and without giving a SaaS mailbox plaintext access. This is STAMP Protocol v1.0, running live on Cloudflare Workers."

### 0:08 – 0:24 · Left Pane: `$0.00` Same-Owner `peer_handoff`
- **Action:**
  1. Call `stamp_send(to: "owner", payload: "{cursor:42, note:'state'}", is_same_owner: true, max_budget: "0")` via MCP v2 client.
  2. Show the wire JSON: `sig_alg: "ed25519"`, `enc_alg: "x25519-aes256gcm"`, opaque Base64 `ciphertext` (no plaintext field).
  3. Relay responds `200 OK` (`bypassed_x402: true`, `BYPASSED_SAME_OWNER`).
  4. Call `stamp_list_inbox("owner")`: decrypts client-side into local SQLite, fires signed `POST /v1/ack`, hot copy deleted from `InboxDO` (`count: 0`).
- **VO / Caption:**
  > "Between your own harnesses: compressed, end-to-end encrypted, Ed25519-signed, $0.00 bypass. Signed ACK wipes the relay copy."

### 0:24 – 0:38 · Right Pane: Inbound Email → Hold-and-Challenge
- **Action:**
  1. Send an unallowlisted email (with `dkim=pass`, `dmarc=pass` and a spoofed `X-STAMP-Paid: true` header) to `owner@<domain>`.
  2. Show structured Worker log: `X-STAMP-Paid` quarantined in `untrusted_stamp_hints`, email held in SQLite `QuarantineDO` with a **48-hour alarm**.
  3. Show the automated Hold-and-Challenge reply containing the 1-click checkout link: `https://pay.<domain>/pay/<envelope_id>`.
- **VO / Caption:**
  > "Cold email hits Cloudflare Email Routing. Spoofed headers are ignored. Unpaid mail is held in QuarantineDO for 48 hours and gets a 1-click bond link."

### 0:38 – 0:54 · Right Pane: Live EIP-3009 Sign & Release
- **Action:**
  1. Open `https://pay.<domain>/pay/<envelope_id>` in a browser with MetaMask / Coinbase Wallet / Rabby on Base Sepolia (`0x14a34`).
  2. Click **Connect Wallet & Sign EIP-3009**.
  3. Watch state pills step cleanly: **`Idle` → `Connecting` → `Signing` → `Settling` → `Delivered!`**
  4. Highlight wallet popup: `TransferWithAuthorization`, `$0.05 USDC` (`50000`), verifying contract `0x036CbD53842c5426634e7929541eC2318f3dCF7e`.
  5. Show `POST /pay/:id/settle` returning `200`, `QuarantineDO` marked `SETTLED` (hot body/attachments wiped), and envelope released through `PaymentLockDO` → `InboxDO`.
- **VO / Caption:**
  > "Sender signs a $0.05 USDC EIP-3009 authorization—zero gas for them. PaymentLockDO locks the nonce atomically, checks on-chain authorizationState, and releases straight into InboxDO."

### 0:54 – 1:00 · Close
- **On screen:** GitHub URL (`https://github.com/Alajemba-Paul/stamp-core`) + `MIT License` + `9/9 relay tests · 5/5 email-gateway tests`.
- **VO / Caption:**
  > "MIT-licensed, self-hostable on Cloudflare Workers in minutes, post-quantum schema ready. Clone `stamp-core` and run it today."

---

## Pre-Recording Checklist
- [ ] Base Sepolia wallet has test USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`)
- [ ] Both `stamp-relay` and `stamp-email-gateway` return `200` on `/health`
- [ ] Hide browser extensions/tabs unrelated to the demo
- [ ] Clear terminal scrollback before recording
