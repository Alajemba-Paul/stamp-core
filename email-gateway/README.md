# `email-gateway/` (Sprint 2B)

Cloudflare Email Worker (`email(message, env, ctx)`) for STAMP Protocol v1.0 inbound SMTP normalization and quarantine.

## Security Design
- **Pure Workers MIME parsing:** Uses `postal-mime` (no Node APIs) to parse headers, text/HTML bodies, and attachments (with a 10 MiB raw stream safety cap).
- **Strict isolation from `InboxDO`:** No `INBOX_DO` binding exists in this Worker. Unpaid inbound emails **never** touch `InboxDO`.
- **SQLite `QuarantineDO` (48-hour alarm/TTL):** Keyed strictly by `quarantine:{envelope_id}`. Schedules a Durable Object alarm for 48 hours (`QUARANTINE_TTL_HOURS`) that purges both `quarantine_entries` and `quarantine_attachments`.
- **Untrusted `X-STAMP-*` hints:** Every `X-STAMP-*` header is quarantined inside `untrusted_stamp_hints` and never grants payment bypass, ownership trust, or auth pass status.
- **DKIM/DMARC check:** `dkim_pass` and `dmarc_pass` are derived strictly from `Authentication-Results` (`dkim=pass`, `dmarc=pass`).

## HTTP Inspection Routes
| Route | Method | Purpose |
| --- | --- | --- |
| `/health` | `GET` | Confirms service health, 48h TTL, and `isolated_from_inbox_do: true` |
| `/v1/quarantine/:envelope_id` | `GET` | Inspect quarantined record, auth results, untrusted hints, and attachments |
| `/v1/quarantine/:envelope_id` | `DELETE` | Manually purge quarantined record and cancel alarm |

## Commands
```bash
npm install
npm run typecheck
npm test
npx wrangler deploy --dry-run
```
