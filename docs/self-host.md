# Self-Hosting STAMP Protocol (`stamp-core`)

## Key Terms

- **EIP-3009:** An Ethereum standard for gasless signed token transfers.
- **x402:** An HTTP 402 payment protocol that attaches payment proof to API requests.
- **DKIM/DMARC:** Email checks that show if a sender domain signed and allowed a message.
- **Durable Object:** A Cloudflare Workers object with its own single-writer SQLite storage.

You can deploy STAMP Protocol v1.0 in two ways:

- **Option A (Cloudflare Workers):** Use the Cloudflare edge runtime with SQLite Durable Objects.
- **Option B (Docker / Node.js 22):** Use the portable server in `server/` on Docker, Railway, Fly.io, or a VPS.

---

## Option A: Cloudflare Workers

### Requirements

- Node.js 22 or newer
- A Cloudflare account (with a DNS zone for Email Routing)
- A Base Sepolia RPC URL (`ALCHEMY_RPC_URL` or `https://sepolia.base.org`)
- An EVM settlement address (`RELAY_PAY_TO_ADDRESS`)
- A facilitator private key (`RELAY_FACILITATOR_PRIVATE_KEY`)

### 1. Create an Owner Ed25519 Keypair

Run this command on your local computer to create the keypair:

```bash
node -e '
const { generateKeyPairSync } = require("node:crypto");
const kp = generateKeyPairSync("ed25519");
const spki = kp.publicKey.export({ format: "der", type: "spki" });
console.log("OWNER_SIG_PUBKEY (public):", spki.subarray(-32).toString("hex"));
console.log("STAMP_OWNER_SIG_PRIVKEY_DER_B64 (keep local):", kp.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"));
'
```

Keep `STAMP_OWNER_SIG_PRIVKEY_DER_B64` on your local computer. Never commit it to Git.

### 2. Deploy `relay/` (`stamp-relay`)

1. Run these commands to clone the repository and enter `relay/`:

```bash
git clone https://github.com/Alajemba-Paul/stamp-core.git
cd stamp-core/relay
```

2. Run these commands to install packages, check types, and run tests:

```bash
npm ci
npm run typecheck && npm test
```

3. Sign in to Cloudflare Wrangler:

```bash
npx wrangler login
```

4. Set the Worker secrets:

```bash
npx wrangler secret put ALCHEMY_RPC_URL
npx wrangler secret put OWNER_SIG_PUBKEY
npx wrangler secret put RELAY_PAY_TO_ADDRESS
npx wrangler secret put RELAY_FACILITATOR_PRIVATE_KEY  # Required (HTTP 503 if empty)
npx wrangler secret put RELAY_GATEWAY_TOKEN            # Recommended for HTTP email-gateway auth
npx wrangler secret put CORS_ORIGINS                   # Optional exact origin allowlist
```

5. Deploy `stamp-relay`:

```bash
npm run deploy
```

### 3. Deploy `email-gateway/` (`stamp-email-gateway`)

The production config in `email-gateway/wrangler.toml` sets `PAY_DOMAIN = "alajembapaul.cv"`.
It also enables the `[[services]]` binding named `RELAY_SERVICE` pointing to `stamp-relay`.
This binding sends allowlisted and settled envelopes directly to `stamp-relay` with zero public HTTP hop.

If you deploy under your own domain, change `PAY_DOMAIN` to your public hostname. Do not use `stamp.local`.

1. Enter `email-gateway`:

```bash
cd ../email-gateway
```

2. Run these commands to install packages, check types, and run tests:

```bash
npm ci
npm run typecheck && npm test
```

3. Set the Worker secrets:

```bash
npx wrangler secret put ALCHEMY_RPC_URL
npx wrangler secret put RELAY_PAY_TO_ADDRESS
npx wrangler secret put RELAY_FACILITATOR_PRIVATE_KEY  # Required for quarantine-only email settlement
npx wrangler secret put OPERATOR_API_TOKEN             # Required for operator /v1/quarantine/:id access
npx wrangler secret put RELAY_GATEWAY_TOKEN            # Must match relay if using HTTP RELAY_URL
npx wrangler secret put CORS_ORIGINS                   # Optional exact origin allowlist
```

4. Deploy `stamp-email-gateway`:

```bash
npm run deploy
```

### 4. Connect the Custom Domain and Email Routing

1. Open **Workers & Pages → `stamp-email-gateway` → Settings → Domains & Routes → Custom Domain**.
2. Add `stamp.alajembapaul.cv` (or `stamp.<yourdomain.com>`).
3. Open **`<yourdomain.com>` → Email → Email Routing → Routing rules → Catch-all**.
4. Set Action to **`Send to a Worker`**.
5. Set Destination to **`stamp-email-gateway`**.
6. Set the rule status to **`Active`**.

### 5. Test the Live Deployment and Hosted Sandbox

1. Check the health endpoints:

```bash
curl -sS https://stamp-relay.paulthepundit.workers.dev/health
curl -sS https://stamp-email-gateway.paulthepundit.workers.dev/health
```

2. Open the hosted sandbox at `https://stamp.alajembapaul.cv/` (`GET /`).
3. Create a demo quarantine entry with `POST /api/demo` (recipient `demo@alajembapaul.cv`):

```bash
curl -sS -X POST https://stamp.alajembapaul.cv/api/demo \
  -H "content-type: application/json" \
  -d '{"from":"alice@example.com","subject":"Sandbox test","body":"Hello STAMP"}'
```

The endpoint requires JSON fields `from` (valid email), `subject` (max 200 chars), and `body` (max 4000 chars).
It returns HTTP `201` with `{ ok: true, envelope_id, pay_url, expires_at }`.
Open `pay_url` (`https://stamp.alajembapaul.cv/pay/:envelope_id`) to test EIP-3009 signing.

---

## Option B: Docker / Railway / Fly.io / VPS

`server/` runs Hono, `@hono/node-server`, and Node.js 22 built-in `node:sqlite`.
A 5-minute background sweep replaces Durable Object alarms.
`POST /inbound/email` accepts webhooks from Postmark, Mailgun, Resend, or custom forwarders.

### 1. Create the `.env` File

1. Clone the repository and copy `.env.example`:

```bash
git clone https://github.com/Alajemba-Paul/stamp-core.git
cd stamp-core
cp .env.example .env
```

2. Fill in these required values (empty values fail closed with HTTP `503` or `401`):

- `OWNER_SIG_PUBKEY`
- `RELAY_PAY_TO_ADDRESS`
- `RELAY_FACILITATOR_PRIVATE_KEY`
- `ALCHEMY_RPC_URL`
- `PAY_DOMAIN` (real public hostname, not `stamp.local`)
- `INBOUND_WEBHOOK_SECRET` (random secret for `POST /inbound/email`)
- `OPERATOR_API_TOKEN` (for operator `GET` and `DELETE /v1/quarantine/:id`)

3. Set these recommended values if needed:

- `RELAY_GATEWAY_TOKEN`
- `CORS_ORIGINS`
- `AUTHSERV_ID`

### 2. Start Both Services

1. Build and start the containers:

```bash
docker compose up -d --build
```

- `stamp-relay` listens on `:8787` and stores data in `./data/relay.db`.
- `stamp-email-gateway` listens on `:8788` and stores data in `./data/email-gateway.db`.

2. Check both health endpoints:

```bash
curl -sS http://127.0.0.1:8787/health
curl -sS http://127.0.0.1:8788/health
```

### 3. Configure the Inbound Email Webhook

Point Postmark, Mailgun, Resend, or your SMTP forwarder to `https://<yourdomain.com>/inbound/email`.

Send one of these authentication headers on every request:

- `Authorization: Bearer <INBOUND_WEBHOOK_SECRET>`
- `X-Stamp-Signature: sha256=<HMAC_SHA256_HEX_OF_RAW_BODY>`

The server parses DKIM/DMARC strictly from `Authentication-Results` headers.
It ignores client-supplied `dkimPass` and `dmarcPass` JSON fields.

### 4. Deploy on Railway or Fly.io

1. Deploy the root `Dockerfile` with a persistent volume mounted at `/app/data`.
2. Set `SERVICE_ROLE=all` to run both services in one container.
3. For two services, set `SERVICE_ROLE=relay` on the first container.
4. Set `SERVICE_ROLE=email-gateway` and `RELAY_URL` on the second container.

On `SIGTERM` or `SIGINT`, the server stops the sweep timer, drains HTTP requests, and closes SQLite.

See [README.md](../README.md) for the architecture overview and [SECURITY.md](../SECURITY.md) for secret requirements.
