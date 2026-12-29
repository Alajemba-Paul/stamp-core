# AGENTS.md — Guide for AI Coding Agents

Read this file before you edit `stamp-core`.

## Key Terms

- **EIP-3009:** An Ethereum standard for gasless signed token transfers.
- **Durable Object:** A Cloudflare Workers object with its own single-writer SQLite storage.

## Repository Map

- `relay/`: Cloudflare Worker relay with `PaymentLockDO`, `InboxDO`, EIP-3009 checks, and crypto registry.
- `email-gateway/`: Cloudflare Email Worker with `QuarantineDO`, checkout page, and hosted sandbox (`GET /`, `POST /api/demo`).
- `server/`: Portable Node.js 22 Hono and SQLite server for Docker, Railway, Fly.io, or a VPS.
- `shared/adapters/`: Runtime-agnostic storage and email-ingress TypeScript interfaces.
- `mcp/`: Local stdio MCP SDK v2 client with client-side encryption, SQLite, and signed ACK.
- `docs/`: Self-hosting guide, demo script, and launch notes.

## Core Invariants (Do Not Break)

- Keep `shared/adapters/` runtime-agnostic. Do not add Cloudflare-only imports to it.
- Keep both deploy paths working: `wrangler deploy` on Cloudflare Workers and `docker compose up -d --build` on Node/Docker.
- Keep `ed25519` and `x25519-aes256gcm` as the default fast-path crypto algorithms.
- Never commit private keys, secrets, or `.env` files.
- Keep HTML escaping on all untrusted fields in `email-gateway/src/checkout.ts` and `email-gateway/src/sandbox.ts`.

## Standard Commands

Run checks for `relay/`:

```bash
npm --prefix relay run typecheck && npm --prefix relay test
npm --prefix relay run deploy -- --dry-run
npm --prefix relay run deploy
```

Run checks for `email-gateway/`:

```bash
npm --prefix email-gateway run typecheck && npm --prefix email-gateway test
npm --prefix email-gateway run deploy -- --dry-run
npm --prefix email-gateway run deploy
```

Run checks for `server/`:

```bash
npm --prefix server run typecheck && npm --prefix server test
docker compose up -d --build
```

## Conventions

- Write all documentation in strict ASD-STE100 (active voice, short sentences, one term per concept).
- Make small commits focused on one change.
- Update tests whenever you change a route, adapter, or EIP-712 payload.

See [README.md](./README.md), [SECURITY.md](./SECURITY.md), and [docs/self-host.md](./docs/self-host.md).
