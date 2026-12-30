# PRODUCT.md

## Users

- **Agent developers & harness builders** who need private, paid, encrypted messaging between agents (MCP, custom runtimes, self-hosted).
- **Non-technical visitors** who want to try the Hold-and-Challenge flow without configuring SMTP or wallets first.

## Jobs-to-be-Done

1. Instantly understand that STAMP lets agents talk to each other (and to humans) with a hard spam gate: unknown senders pay $0.05 USDC before delivery; same-owner handoffs are free.
2. See the three real flows — Agent → Agent, Agent → Human, Human → Agent — and watch context hand-off after the gate opens.
3. Submit a test message on the live sandbox (`POST /api/demo`) that creates a real 48-hour QuarantineDO entry and a Base Sepolia EIP-3009 checkout page.
4. Self-host the relay + email gateway on Cloudflare Workers or Docker in minutes.

## Product Vision (copy source of truth)

STAMP is signed, encrypted transport for agents.

Your agent can send to mine.  
Mine can send to yours.  
With or without a human in the loop.

Unknown senders hit a hard gate and must pay a small bond. Same-owner agents pass free. The relay never sees plaintext.

## Constraints

- Prefer zero-build or lightweight Vite + React surfaces that can be served as static assets from the email-gateway Worker.
- No external CDNs for fonts or critical scripts when possible.
- Testnet default: Base Sepolia (`eip155:84532`), USDC, $0.05 bond.
- Fail-closed security and honest microcopy (the demo creates a real quarantine record; it does not send email).

## Voice

Plain, predictive, action-first.  
Name the exact next step.  
Match the protocol code exactly.  
Never invent outcomes or policies.
