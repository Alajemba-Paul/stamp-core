# Self-Hosting STAMP Protocol (`stamp-core`)

Run STAMP Protocol v1.0 anywhere—choose **Option A (Cloudflare Workers)** for zero-config edge free tier, or **Option B (Docker / Railway / Fly.io / VPS)** for zero vendor lock-in with portable Node.js 22 + SQLite.

---

## Option A: Cloudflare Workers (Zero-Config, Free Tier)

### Prerequisites
- Node.js 22+
- Cloudflare account (with DNS zone if enabling Email Routing)
- Base Sepolia RPC URL (`ALCHEMY_RPC_URL` or public `https://sepolia.base.org`)
- EVM settlement address (`RELAY_PAY_TO_ADDRESS`)

### 1. Generate Your Owner Ed25519 Keypair (Local Only)
```bash
node -e '
const { generateKeyPairSync } = require("node:crypto");
const kp = generateKeyPairSync("ed25519");
const spki = kp.publicKey.export({ format: "der", type: "spki" });
console.log("OWNER_SIG_PUBKEY (public):", spki.subarray(-32).toString("hex"));
console.log("STAMP_OWNER_SIG_PRIVKEY_DER_B64 (keep local):", kp.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"));
'
```

### 2. Deploy `relay/` (`stamp-relay`)
```bash
git clone https://github.com/Alajemba-Paul/stamp-core.git
cd stamp-core/relay
npm ci
npm run typecheck && npm test
npx wrangler login

npx wrangler secret put ALCHEMY_RPC_URL
npx wrangler secret put OWNER_SIG_PUBKEY
npx wrangler secret put RELAY_PAY_TO_ADDRESS
npx wrangler secret put RELAY_FACILITATOR_PRIVATE_KEY  # REQUIRED (503 if unset)
npx wrangler secret put RELAY_GATEWAY_TOKEN            # Recommended for HTTP email-gateway auth
npx wrangler secret put CORS_ORIGINS                   # Optional exact origin allowlist

npm run deploy
```

### 3. Deploy `email-gateway/` (`stamp-email-gateway`)
Set a real public hostname for `PAY_DOMAIN` (not `stamp.local`) and uncomment `[[services]]` for `RELAY_SERVICE` zero-hop routing in `email-gateway/wrangler.toml`:
```bash
cd ../email-gateway
npm ci
npm run typecheck && npm test

npx wrangler secret put ALCHEMY_RPC_URL
npx wrangler secret put RELAY_PAY_TO_ADDRESS
npx wrangler secret put RELAY_FACILITATOR_PRIVATE_KEY  # REQUIRED for quarantine-only email settlement
npx wrangler secret put OPERATOR_API_TOKEN             # REQUIRED for operator /v1/quarantine/:id access
npx wrangler secret put RELAY_GATEWAY_TOKEN            # Must match relay if using HTTP RELAY_URL
npx wrangler secret put CORS_ORIGINS                   # Optional exact origin allowlist

npm run deploy
```

### 4. Wire Custom Domain & Email Routing Catch-All
- **Workers & Pages → `stamp-email-gateway` → Settings → Domains & Routes → Custom Domain:** add `pay.<yourdomain.com>`.
- **`<yourdomain.com>` → Email → Email Routing → Routing rules → Catch-all:** Action **`Send to a Worker`** → Destination **`stamp-email-gateway`** (`Active`).

---

## Option B: Docker / Railway / Fly.io / VPS (Zero Lock-In)

Uses `server/` (**Hono + `@hono/node-server` + Node 22 built-in `node:sqlite`**) with a 5-minute background sweep replacing Durable Object Alarms, plus `POST /inbound/email` for Postmark, Mailgun, Resend, or normalized JSON webhooks.

### 1. Configure `.env`
```bash
git clone https://github.com/Alajemba-Paul/stamp-core.git
cd stamp-core
cp .env.example .env
```
Required secrets (missing values fail closed with HTTP `503` / `401`):
- `OWNER_SIG_PUBKEY`
- `RELAY_PAY_TO_ADDRESS`
- `RELAY_FACILITATOR_PRIVATE_KEY`
- `ALCHEMY_RPC_URL`
- `PAY_DOMAIN` (real public hostname, not `stamp.local`)
- `INBOUND_WEBHOOK_SECRET` (random secret for `POST /inbound/email` Bearer or HMAC-SHA256 verification)
- `OPERATOR_API_TOKEN` (for operator `GET`/`DELETE /v1/quarantine/:id`)
- Recommended: `RELAY_GATEWAY_TOKEN`, `CORS_ORIGINS`, `AUTHSERV_ID`

### 2. Start Both Services (One Command)
```bash
docker compose up -d --build
```
- `stamp-relay` listens on `:8787` (`./data/relay.db`)
- `stamp-email-gateway` listens on `:8788` (`./data/email-gateway.db`)

Verify both:
```bash
curl -sS http://127.0.0.1:8787/health
curl -sS http://127.0.0.1:8788/health
```

### 3. Inbound Email Webhook (`POST /inbound/email`)
Point Postmark, Mailgun, Resend, or your own SMTP forwarder to:
`https://pay.<yourdomain.com>/inbound/email`

Authenticate with **either**:
- `Authorization: Bearer <INBOUND_WEBHOOK_SECRET>`
- `X-Stamp-Signature: sha256=<HMAC_SHA256_HEX_OF_RAW_BODY>`

Note: DKIM/DMARC flags are parsed strictly from `Authentication-Results` headers. Client-supplied `dkimPass`/`dmarcPass` JSON booleans are ignored.

### 4. Railway / Fly.io Notes
- Deploy the repo root `Dockerfile` with a persistent volume mounted at `/app/data`.
- Set `SERVICE_ROLE=all` to run both `relay` and `email-gateway` in a single container, or deploy two services with `SERVICE_ROLE=relay` and `SERVICE_ROLE=email-gateway` + `RELAY_URL`.
- Graceful shutdown handles `SIGTERM` / `SIGINT` cleanly (clears sweep timer, drains HTTP server, closes SQLite).
