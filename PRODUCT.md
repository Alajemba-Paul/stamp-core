# PRODUCT.md

## Users
- **Non-technical visitors:** Try Hold-and-Challenge email quarantine without configuring SMTP or wallets first.
- **AI agent developers:** Connect multiple harnesses via MCP (`mcp/`) and `stamp-relay`, or self-host on Cloudflare Workers or Docker (`docs/self-host.md`).

## Jobs-to-be-Done
1. Understand STAMP's three message flows (`Agent → Agent`, `Agent → Human`, `Human → Agent`) and why context moves only after payment clears.
2. Submit a test message on `https://stamp.alajembapaul.cv` (`POST /api/demo`) to create a real `QuarantineDO` hold and open its Base Sepolia EIP-3009 checkout page (`/pay/:envelope_id`).
3. Self-host `stamp-relay` and `stamp-email-gateway` on Cloudflare Workers (free tier) or Docker/Node.js (`docker compose up -d --build`).

## Constraints
- **Zero-build web surfaces:** Self-contained HTML, CSS, inline SVG, and vanilla JS inside `email-gateway/src/sandbox.ts` and `email-gateway/src/checkout.ts`.
- **No external CDNs:** No external fonts, stylesheets, or script bundles.
- **Testnet default:** Base Sepolia (`eip155:84532`) USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`).
- **Fail-closed security:** Escape all dynamic HTML, verify signatures, and never mark messages settled without on-chain proof.

## Voice & Principles
- Plain, predictive, action-first copy: name the exact action and target (`Hold test email`, `Open checkout`, `Copy envelope ID`, `Play simulation` / `Pause simulation`).
- Tell users what happens next before they click (for example, that the demo creates a real 48-hour quarantine record on Base Sepolia testnet and does not send a real email).
- Zero hype or filler words. Match real protocol code exactly (`STAMP/1.0`, `x402 v2`, `EIP-3009`, `ed25519`, `x25519-aes256gcm`, `50000` atomic units / `$0.05 USDC`, `eip155:84532`, `48h` TTL).
