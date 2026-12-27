# STAMP Protocol Security Model & Hardening Notes

This document summarizes the **trust boundaries**, **required fail-closed secrets**, and **before → after remediation changelog** for `stamp-core`.

---

## 1. Threat Model (One-Pager)

### What is trusted
- **Owner Ed25519 keypair (`OWNER_SIG_PUBKEY` / local private key):** Authorizes free `peer_handoff` delivery (`is_same_owner: true`), authenticated inbox reads (`GET /v1/inbox/:handle` via `STAMP-LIST-v1`), and hot-copy deletion (`POST /v1/ack` via `STAMP-ACK-v1`).
- **Configured RPC + facilitator key (`ALCHEMY_RPC_URL` + `RELAY_FACILITATOR_PRIVATE_KEY`):** Authoritative source of truth for on-chain `transferWithAuthorization` settlement and `authorizationState(from, nonce)`.
- **Configured payee (`RELAY_PAY_TO_ADDRESS`):** Non-zero USDC settlement address pinned server-side.
- **Platform email auth header (`message.headers.get("authentication-results")` matching `AUTHSERV_ID`):** Default `mx.cloudflare.net` for Cloudflare Email Routing.
- **Operator token (`OPERATOR_API_TOKEN`) & per-quarantine token (`quarantine_token_hash`):** Controls `GET`/`DELETE /v1/quarantine/:id`.
- **Gateway mutual-auth token (`RELAY_GATEWAY_TOKEN`):** Required on `X-Stamp-Gateway-Auth` for `smtp:` sender envelopes when set (or use Cloudflare Service Binding `RELAY_SERVICE`).

### What is NOT trusted
- **Any MIME-embedded `Authentication-Results` header** parsed from `message.raw` (sender-forgeable).
- **Any `X-STAMP-*` email header** (quarantined strictly as untrusted hints).
- **Client-asserted webhook JSON booleans** (`dkimPass` / `dmarcPass`).
- **Unauthenticated callers** on `GET /v1/inbox/:handle`, `POST /v1/ack`, or `GET`/`DELETE /v1/quarantine/:id`.
- **Signed EIP-3009 authorizations that have not been mined on-chain** with `receipt.status === "success"` and post-settlement `authorizationState(from, nonce) === true`.
- **Plaintext SMTP bodies** (never wrapped as fake `ciphertext` or forwarded to the zero-knowledge relay).
- **Embedded `application/stamp-envelope+json` parts** whose `sender_id` / `recipient_handle` do not match SMTP `MAIL FROM` / `RCPT TO`, or that carry zeroed dummy signatures/keys.
- **`external_dm` payloads** (always tagged `trust_level: "untrusted_external"` — never executed as instructions).

---

## 2. Required Secrets & Fail-Closed Behavior

| Variable / Secret | Service(s) | Behavior if unset or invalid |
| --- | --- | --- |
| `ALCHEMY_RPC_URL` | `relay`, `email-gateway`, `server` | Paid paths return **HTTP 503** `payment_rpc_unconfigured`. No lock or inbox write. |
| `RELAY_FACILITATOR_PRIVATE_KEY` | `relay`, `email-gateway`, `server` | Paid paths return **HTTP 503** `payment_facilitator_unconfigured`. No synthetic tx hashes. |
| `RELAY_PAY_TO_ADDRESS` | `relay`, `email-gateway`, `server` | Paid paths & `/pay/:id` return **HTTP 503** `payment_payee_unconfigured`. Never defaults to `0x000…000`. |
| `OWNER_SIG_PUBKEY` | `relay`, `server` | `is_same_owner`, `GET /v1/inbox/:handle`, and `POST /v1/ack` return **HTTP 503** `owner_pubkey_unconfigured`. |
| `PAY_DOMAIN` | `email-gateway`, `server` | Empty, `localhost`, or `*.local` (incl. `stamp.local`) returns **HTTP 503** `pay_domain_unconfigured` and `setReject` on inbound mail. |
| `OPERATOR_API_TOKEN` | `email-gateway`, `server` | Operator bearer access disabled; only per-quarantine secret token (sent privately in challenge email) is accepted. Missing/bad token returns **HTTP 401**. |
| `AUTHSERV_ID` | `email-gateway`, `server` | Defaults to `mx.cloudflare.net` on Cloudflare Workers. Headers not starting with `AUTHSERV_ID` fail closed (`dkim=false, dmarc=false`). |
| `INBOUND_WEBHOOK_SECRET` | `server` | `POST /inbound/email` returns **HTTP 401** `unauthorized_webhook`. |
| `CORS_ORIGINS` | `relay`, `email-gateway`, `server` | Exact comma-separated origin allowlist. Unset omits `Access-Control-Allow-Origin`; disallowed `OPTIONS` preflight returns **HTTP 403**. |
| `RELAY_GATEWAY_TOKEN` | `relay`, `email-gateway`, `server` | Recommended when `email-gateway` calls `RELAY_URL` over HTTP. Enforces `X-Stamp-Gateway-Auth` on `smtp:` senders (`403` on mismatch). Prefer Cloudflare `RELAY_SERVICE` binding when co-located. |

---

## 3. Security Remediation Changelog (Before → After)

| Area | Before | After |
| --- | --- | --- |
| **Payment settlement (`relay/`, `server/`, `email-gateway/`)** | Returned `200 CONFIRMED` with locally hashed fake `txHash` when `RELAY_FACILITATOR_PRIVATE_KEY` or `ALCHEMY_RPC_URL` was unset. | Fail closed (`503`). Submits `transferWithAuthorization` via `viem`, waits for 1-conf receipt (`status === "success"`), and re-checks `authorizationState === true` before confirming or storing ciphertext. |
| **Payment-to-message binding** | Any unused 32-byte nonce could be replayed across different envelopes. | Requires `nonce === "0x" + action_ref` (or `"0x" + envelope_id` for quarantine-only email). Cross-action reuse returns `409 payment_nonce_reuse`. Self-payment (`from === to`) returns `400`. |
| **Payee pinning** | Empty `RELAY_PAY_TO_ADDRESS` defaulted challenge to `0x000…000` and skipped `to` check. | Empty/zero payee returns `503 payment_payee_unconfigured`. |
| **Node same-owner bypass (`server/`)** | String-compared public `OWNER_SIG_PUBKEY` without verifying Ed25519 signature. | Verifies Ed25519 signature over canonical `STAMP-v1`, recomputes `payload_hash` and `action_ref`, and rejects invalid sigs with `403`. |
| **Node & Worker ACK** | Node accepted unsigned `POST /v1/ack`; Worker skipped owner check if `OWNER_SIG_PUBKEY` unset and had no timestamp skew check. | Both require `OWNER_SIG_PUBKEY` (`503` if unset), ±5 min timestamp skew (`403`), and valid Ed25519 signature over `STAMP-ACK-v1`. |
| **Inbox read auth (`GET /v1/inbox/:handle`)** | World-readable with `CORS: *`. | Requires signed headers (`X-Stamp-Timestamp`, `X-Stamp-Sig-Alg`, `X-Stamp-Pubkey`, `X-Stamp-Signature`) over `STAMP-LIST-v1` with ±5 min skew (`401` missing, `403` invalid/expired). Updated `mcp/` client accordingly. |
| **Quarantine API (`GET`/`DELETE /v1/quarantine/:id`)** | Publicly readable (plaintext + attachments) and deletable; `DELETE` leaked existence on unknown IDs. | Requires `OPERATOR_API_TOKEN` or per-quarantine SHA-256-hashed token (`401` even for unknown IDs). Token hash stripped from responses. Full `envelope_id` and `pay_url` removed from logs. |
| **Email auth (`Authentication-Results`)** | Merged untrusted MIME-copied headers (`email-gateway/`); fell back to client JSON booleans (`server/`). | Trusts ONLY platform `message.headers.get("authentication-results")` matching `AUTHSERV_ID` (`email-gateway/`); strictly requires header parsing in `server/` (ignores JSON booleans). |
| **Zero-knowledge email path** | Wrapped plaintext SMTP JSON as fake `ciphertext` with dummy `00…` signatures; forwarded unbound embedded envelopes. | Removes fake plaintext ciphertext wrapping. Validates embedded `application/stamp-envelope+json` bound to SMTP `MAIL FROM` and `RCPT TO` and non-zero crypto fields. |
| **CORS, body limits, rate limits** | `Access-Control-Allow-Origin: *`, unbounded ciphertext/JSON bodies, no rate limiting. | Explicit `CORS_ORIGINS` allowlist (`403` on denied preflight), 512 KiB request / 256 KiB ciphertext caps (`413`), sliding-window rate limits (`429` + `Retry-After`). |
| **PQ capability reporting** | `/health` listed disabled PQ stubs under `supported_*`. | `/health` explicitly separates `active_sig_algs` / `active_enc_algs` from `disabled_pq_adapters` (returning `501 pq_feature_disabled`). |
| **CI coverage** | Tested only `relay/` and `email-gateway/`. | Runs `typecheck`, build, and tests for `relay/`, `email-gateway/`, `server/`, and `mcp/`. |

---

## 4. Reporting Vulnerabilities

Please report security issues privately via GitHub Security Advisories on `Alajemba-Paul/stamp-core` rather than public issues.
