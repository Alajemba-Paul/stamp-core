# Self-Hosting STAMP Protocol (`stamp-core`) on Cloudflare (<5 Minutes)

Deploy both `stamp-relay` and `stamp-email-gateway` to your own Cloudflare account with SQLite Durable Objects and Email Routing.

## Prerequisites
- Node.js 22+
- A Cloudflare account (with a domain on Cloudflare DNS if enabling Email Routing)
- A Base Sepolia RPC URL (Alchemy or public `https://sepolia.base.org`)
- Your EVM settlement address (`RELAY_PAY_TO_ADDRESS`)

---

## 1. Clone & Authenticate Wrangler
```bash
git clone https://github.com/Alajemba-Paul/stamp-core.git
cd stamp-core
npx wrangler login
```

---

## 2. Generate Your Owner Ed25519 Keypair (Local Only)
```bash
node -e '
const { generateKeyPairSync } = require("node:crypto");
const kp = generateKeyPairSync("ed25519");
const spki = kp.publicKey.export({ format: "der", type: "spki" });
console.log("OWNER_SIG_PUBKEY (public):", spki.subarray(-32).toString("hex"));
console.log("STAMP_OWNER_SIG_PRIVKEY_DER_B64 (keep local):", kp.privateKey.export({ format: "der", type: "pkcs8" }).toString("base64"));
'
```
Keep the private key local. Only `OWNER_SIG_PUBKEY` goes to Cloudflare.

---

## 3. Deploy `relay/` (`stamp-relay`)
```bash
cd relay
npm ci
npm run typecheck && npm test

npx wrangler secret put ALCHEMY_RPC_URL
npx wrangler secret put OWNER_SIG_PUBKEY
npx wrangler secret put RELAY_PAY_TO_ADDRESS

# Optional: enables live on-chain transferWithAuthorization broadcasting
# npx wrangler secret put RELAY_FACILITATOR_PRIVATE_KEY

npm run deploy
```

Note your deployed URL (e.g. `https://stamp-relay.<subdomain>.workers.dev`).

---

## 4. Configure & Deploy `email-gateway/` (`stamp-email-gateway`)
Edit `email-gateway/wrangler.toml`:
1. Set `PAY_DOMAIN = "yourdomain.com"` (generates `https://pay.yourdomain.com/pay/<envelope_id>`).
2. Set `RELAY_URL` to your `stamp-relay` URL—or uncomment the **Service Binding** for zero-hop internal routing (recommended):
   ```toml
   [[services]]
   binding = "RELAY_SERVICE"
   service = "stamp-relay"
   ```
3. Optional: set `ALLOWLIST_SENDERS` (e.g. `"alice@example.com,@trusted.org"`) and/or `PRIVY_APP_ID` for embedded wallet checkout.

Then deploy:
```bash
cd ../email-gateway
npm ci
npm run typecheck && npm test

npx wrangler secret put ALCHEMY_RPC_URL
npx wrangler secret put RELAY_PAY_TO_ADDRESS

npm run deploy
```

---

## 5. Wire Custom Domain & Email Routing Catch-All
In the **Cloudflare Dashboard**:
1. **Custom Domain for Checkout:**
   - **Workers & Pages → `stamp-email-gateway` → Settings → Domains & Routes → Add → Custom Domain**
   - Add **`pay.<yourdomain.com>`**.
2. **Email Routing Catch-All:**
   - **`<yourdomain.com>` → Email → Email Routing → Routing rules**
   - Enable Email Routing (accepts automatic MX/SPF DNS records).
   - Under **Catch-all address**: Action = **`Send to a Worker`**, Destination = **`stamp-email-gateway`**, Status = **`Active`**.

---

## 6. Smoke Test Both Live Workers
```bash
curl -sS https://stamp-relay.<subdomain>.workers.dev/health
curl -sS https://stamp-email-gateway.<subdomain>.workers.dev/health
```
Both should return HTTP `200` with `ok: true` and CORS headers (`access-control-allow-origin: *`).
