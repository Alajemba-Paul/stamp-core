# STAMP Protocol — 60-Second Split-Screen Demo Script

Record at 1080p with a 50/50 vertical split screen.
Use a dark terminal theme with font size `18px` or larger.

## Key Terms

- **EIP-3009:** An Ethereum standard for gasless signed token transfers.
- **x402:** An HTTP 402 payment protocol that attaches payment proof to API requests.
- **DKIM/DMARC:** Email checks that show if a sender domain signed and allowed a message.
- **Durable Object:** A Cloudflare Workers object with its own single-writer SQLite storage.

- **Left Pane:** `$0.00` same-owner handoff on `stamp-relay` (`mcp/` and `https://stamp-relay.paulthepundit.workers.dev`).
- **Right Pane:** Hold-and-Challenge checkout on `stamp-email-gateway` (`https://stamp.alajembapaul.cv/`) with EIP-3009 signing on Base Sepolia.

---

## Timeline (0:00 – 1:00)

### 0:00 – 0:08 · Hook

- **On screen:** Show the `stamp-core` banner and both live `/health` JSON responses (`200 OK`).
- **Voiceover:**
  > "Agents need encrypted messaging without spam and without plaintext SaaS mailboxes. This is STAMP Protocol v1.0, live on Cloudflare Workers."

### 0:08 – 0:24 · Left Pane: `$0.00` Same-Owner `peer_handoff`

1. Call `stamp_send(to: "owner", payload: "{cursor:42, note:'state'}", is_same_owner: true, max_budget: "0")` from the MCP v2 client.
2. Show the JSON envelope: `sig_alg: "ed25519"`, `enc_alg: "x25519-aes256gcm"`, and Base64 `ciphertext` (no plaintext field).
3. Show the relay response: `200 OK` with `bypassed_x402: true` and `BYPASSED_SAME_OWNER`.
4. Call `stamp_list_inbox("owner")`.
   The client decrypts locally into SQLite and sends a signed `POST /v1/ack`.
   `InboxDO` deletes the hot copy (`count: 0`).

- **Voiceover:**
  > "Your own agents share encrypted, Ed25519-signed snapshots with a $0.00 bypass. A signed ACK deletes the relay copy."

### 0:24 – 0:38 · Right Pane: Inbound Email or Sandbox → Hold-and-Challenge

1. Send an unallowlisted email with `dkim=pass`, `dmarc=pass`, and a spoofed `X-STAMP-Paid: true` header to `owner@alajembapaul.cv`.
   Or open the hosted sandbox at `https://stamp.alajembapaul.cv/` and send `POST /api/demo` for `demo@alajembapaul.cv`.
2. Show the Worker log: the gateway stores `X-STAMP-Paid` inside `untrusted_stamp_hints`.
   It holds the message in SQLite `QuarantineDO` with a 48-hour alarm.
3. Show the challenge reply link: `https://stamp.alajembapaul.cv/pay/<envelope_id>`.

- **Voiceover:**
  > "Cold email enters Cloudflare Email Routing. The gateway ignores spoofed headers. QuarantineDO holds unpaid mail for 48 hours and replies with a bond link."

### 0:38 – 0:54 · Right Pane: Live EIP-3009 Sign and Release

1. Open `https://stamp.alajembapaul.cv/pay/<envelope_id>` in a browser wallet on Base Sepolia (`0x14a34`).
2. Click **Connect Wallet & Sign EIP-3009**.
3. Show the state pills change: **`Idle` → `Connecting` → `Signing` → `Settling` → `Delivered!`**.
4. Point to the wallet prompt: `TransferWithAuthorization`, `$0.05 USDC` (`50000`), and contract `0x036CbD53842c5426634e7929541eC2318f3dCF7e`.
5. Show `POST /pay/:id/settle` returning `200`.
   `QuarantineDO` marks the entry `SETTLED` and deletes the hot body and attachments.
   `RELAY_SERVICE` sends the envelope through `PaymentLockDO` into `InboxDO`.

- **Voiceover:**
  > "The sender signs a $0.05 USDC EIP-3009 authorization with zero gas. PaymentLockDO checks on-chain authorizationState and releases the message into InboxDO."

### 0:54 – 1:00 · Close

- **On screen:** Show `https://github.com/Alajemba-Paul/stamp-core`, `MIT License`, and passing CI output.
- **Voiceover:**
  > "STAMP is MIT-licensed and deploys on Cloudflare Workers or Docker. Clone stamp-core and try the live sandbox today."

---

## Pre-Recording Checklist

1. Fund a Base Sepolia wallet with test USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`).
2. Check that `https://stamp-relay.paulthepundit.workers.dev/health` returns `200`.
3. Check that `https://stamp-email-gateway.paulthepundit.workers.dev/health` returns `200`.
4. Check that `https://stamp.alajembapaul.cv/` loads the hosted sandbox.
5. Hide extra browser tabs and extensions.
6. Clear terminal history on screen before you start recording.

See [README.md](../README.md) for endpoints and [docs/self-host.md](./self-host.md) for setup steps.
