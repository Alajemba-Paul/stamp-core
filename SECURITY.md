# STAMP Protocol Security Model and Hardening Notes

This document defines the trust boundaries, required secrets, and security fixes for `stamp-core`.

## Key Terms

- **EIP-3009:** An Ethereum standard for gasless signed token transfers.
- **x402:** An HTTP 402 payment protocol that attaches payment proof to API requests.
- **DKIM/DMARC:** Email checks that show if a sender domain signed and allowed a message.
- **Durable Object:** A Cloudflare Workers object with its own single-writer SQLite storage.

---

## 1. Threat Model

### Trusted Inputs

- **Owner Ed25519 keypair (`OWNER_SIG_PUBKEY`):** Authorizes `$0.00` `peer_handoff` sends, `STAMP-LIST-v1` reads, and `STAMP-ACK-v1` deletes.
- **Configured RPC and facilitator key (`ALCHEMY_RPC_URL` and `RELAY_FACILITATOR_PRIVATE_KEY`):** Authoritative source for on-chain `transferWithAuthorization` settlement and `authorizationState(from, nonce)`.
- **Configured payee (`RELAY_PAY_TO_ADDRESS`):** Non-zero USDC settlement address pinned on the server.
- **Platform email auth header (`message.headers.get("authentication-results")` matching `AUTHSERV_ID`):** Default value is `mx.cloudflare.net` for Cloudflare Email Routing.
- **Operator token (`OPERATOR_API_TOKEN`) and per-quarantine token (`quarantine_token_hash`):** Protect `GET` and `DELETE /v1/quarantine/:id`.
- **Gateway auth token (`RELAY_GATEWAY_TOKEN`):** Protects `X-Stamp-Gateway-Auth` for `smtp:` sender envelopes when using HTTP instead of `RELAY_SERVICE`.

### Untrusted Inputs

- **MIME-embedded `Authentication-Results` headers** inside `message.raw` (senders can forge them).
- **`X-STAMP-*` email headers** (the gateway stores them only as untrusted hints).
- **Client-supplied webhook JSON booleans** (`dkimPass` and `dmarcPass`).
- **Unauthenticated requests** to `GET /v1/inbox/:handle`, `POST /v1/ack`, or `GET` and `DELETE /v1/quarantine/:id`.
- **Signed EIP-3009 authorizations without mined settlement** (`receipt.status === "success"` and `authorizationState(from, nonce) === true`).
- **Plaintext SMTP bodies** (the gateway never wraps them as fake `ciphertext`).
- **Embedded `application/stamp-envelope+json` parts** that mismatch SMTP `MAIL FROM` or `RCPT TO`, or contain zeroed keys or signatures.
- **`external_dm` payloads** (the relay tags them `trust_level: "untrusted_external"` so clients do not run them as commands).

---

## 2. Required Secrets and Fail-Closed Behavior

| Variable or Secret | Service | Behavior if Empty or Invalid |
| --- | --- | --- |
| `ALCHEMY_RPC_URL` | `relay`, `email-gateway`, `server` | Paid paths return HTTP `503 payment_rpc_unconfigured`. The service skips lock and inbox writes. |
| `RELAY_FACILITATOR_PRIVATE_KEY` | `relay`, `email-gateway`, `server` | Paid paths return HTTP `503 payment_facilitator_unconfigured`. The service never returns fake tx hashes. |
| `RELAY_PAY_TO_ADDRESS` | `relay`, `email-gateway`, `server` | Paid paths and `/pay/:id` return HTTP `503 payment_payee_unconfigured`. Never defaults to `0x000…000`. |
| `OWNER_SIG_PUBKEY` | `relay`, `server` | `is_same_owner`, `GET /v1/inbox/:handle`, and `POST /v1/ack` return HTTP `503 owner_pubkey_unconfigured`. |
| `PAY_DOMAIN` | `email-gateway`, `server` | Empty, `localhost`, or `*.local` (such as `stamp.local`) returns HTTP `503 pay_domain_unconfigured` and rejects inbound mail. |
| `OPERATOR_API_TOKEN` | `email-gateway`, `server` | Disables operator bearer access. Accepts only the per-quarantine token. Returns HTTP `401` on invalid tokens. |
| `AUTHSERV_ID` | `email-gateway`, `server` | Defaults to `mx.cloudflare.net` on Workers. Headers that do not match fail closed (`dkim=false, dmarc=false`). |
| `INBOUND_WEBHOOK_SECRET` | `server` | `POST /inbound/email` returns HTTP `401 unauthorized_webhook`. |
| `CORS_ORIGINS` | `relay`, `email-gateway`, `server` | Exact comma-separated allowlist. Empty omits `Access-Control-Allow-Origin`. Disallowed `OPTIONS` requests return HTTP `403`. |
| `RELAY_GATEWAY_TOKEN` | `relay`, `email-gateway`, `server` | Checks `X-Stamp-Gateway-Auth` on `smtp:` senders over HTTP (`403` on mismatch). Prefer the `RELAY_SERVICE` binding on Cloudflare. |

---

## 3. Security Remediation Changelog (Before → After)

| Area | Before | After |
| --- | --- | --- |
| **Payment settlement (`relay/`, `server/`, `email-gateway/`)** | Returned `200 CONFIRMED` with a fake `txHash` when secrets had no value. | Fails closed (`503`). Sends `transferWithAuthorization` via `viem`, waits for `receipt.status === "success"`, and checks `authorizationState === true`. |
| **Payment-to-message binding** | Clients could reuse any unused 32-byte nonce across envelopes. | Requires `nonce === "0x" + action_ref` (or `"0x" + envelope_id`). Reuse returns `409 payment_nonce_reuse`. Self-payment returns `400`. |
| **Payee pinning** | Empty `RELAY_PAY_TO_ADDRESS` defaulted to `0x000…000` and skipped the payee check. | Empty or zero payee returns `503 payment_payee_unconfigured`. |
| **Node same-owner bypass (`server/`)** | Compared `OWNER_SIG_PUBKEY` as a string without checking the Ed25519 signature. | Checks the Ed25519 signature over `STAMP-v1`, recomputes `payload_hash` and `action_ref`, and rejects bad signatures with `403`. |
| **Node and Worker ACK** | Node accepted unsigned `POST /v1/ack`. Worker skipped owner and clock checks. | Both require `OWNER_SIG_PUBKEY` (`503` if empty), ±5 minute clock skew (`403`), and a valid `STAMP-ACK-v1` signature. |
| **Inbox read auth (`GET /v1/inbox/:handle`)** | Anyone could read inboxes with `CORS: *`. | Requires signed `STAMP-LIST-v1` headers within ±5 minutes (`401` missing, `403` invalid). `mcp/` signs these headers. |
| **Quarantine API (`GET`/`DELETE /v1/quarantine/:id`)** | Anyone could read or delete records. `DELETE` revealed if an ID existed. | Requires `OPERATOR_API_TOKEN` or the per-quarantine SHA-256 token (`401` even on unknown IDs). Hides token hashes and full IDs from logs. |
| **Email auth (`Authentication-Results`)** | Merged untrusted MIME headers (`email-gateway/`) or trusted JSON booleans (`server/`). | Trusts only platform `authentication-results` matching `AUTHSERV_ID` (`email-gateway/`). Ignores JSON booleans in `server/`. |
| **Zero-knowledge email path** | Wrapped plaintext SMTP JSON as fake `ciphertext` with zeroed signatures. | Removes fake wrapping. Checks that embedded `application/stamp-envelope+json` matches SMTP `MAIL FROM` and `RCPT TO` with non-zero fields. |
| **CORS, body limits, and rate limits** | Allowed `CORS: *` with no body limits or rate limits. | Enforces `CORS_ORIGINS` (`403`), 512 KiB body and 256 KiB ciphertext caps (`413`), and sliding-window rate limits (`429`). |
| **Post-quantum capability report** | `/health` listed disabled PQ stubs under `supported_*`. | `/health` separates `active_sig_algs` and `active_enc_algs` from `disabled_pq_adapters` (`501 pq_feature_disabled`). |
| **CI coverage** | Tested only `relay/` and `email-gateway/`. | Runs typecheck, build, and tests for `relay/`, `email-gateway/`, `server/`, and `mcp/`. |

---

## 4. Report a Security Issue

Do not open a public issue for security bugs.
Report security issues privately with GitHub Security Advisories on `Alajemba-Paul/stamp-core`.

See [README.md](./README.md) for the protocol overview and [docs/self-host.md](./docs/self-host.md) for deployment steps.
