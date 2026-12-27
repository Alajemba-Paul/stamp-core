import { serve } from "@hono/node-server";
import type { Address } from "viem";
import { createStampServerApp, type ServerConfig, type ServiceRole } from "./app.js";
import { NodeSqliteStorageAdapter } from "./sqlite-adapter.js";

const SWEEP_INTERVAL_MS = 5 * 60 * 1000; // 5 minutes

function parseRole(raw: string | undefined): ServiceRole {
  if (raw === "relay" || raw === "email-gateway" || raw === "all") return raw;
  return "all";
}

function loadConfig(): { config: ServerConfig; port: number; dbPath: string } {
  const port = Number(process.env.PORT ?? "8787");
  const dbPath = process.env.DB_PATH ?? "./data/stamp.db";
  const quarantineTtlHours = Number(process.env.QUARANTINE_TTL_HOURS ?? "48");

  return {
    port: Number.isFinite(port) && port > 0 ? port : 8787,
    dbPath,
    config: {
      role: parseRole(process.env.SERVICE_ROLE),
      defaultNetwork: process.env.DEFAULT_NETWORK ?? "eip155:84532",
      defaultPriceUsdc: process.env.DEFAULT_PRICE_USDC ?? "50000",
      baseSepoliaUsdcContract: (process.env.BASE_SEPOLIA_USDC_CONTRACT ||
        "0x036CbD53842c5426634e7929541eC2318f3dCF7e") as Address,
      relayPayToAddress: process.env.RELAY_PAY_TO_ADDRESS ?? "",
      relayFacilitatorPrivateKey: process.env.RELAY_FACILITATOR_PRIVATE_KEY ?? "",
      ownerSigPubkey: process.env.OWNER_SIG_PUBKEY ?? "",
      alchemyRpcUrl: process.env.ALCHEMY_RPC_URL ?? "",
      relayUrl: process.env.RELAY_URL ?? "http://stamp-relay:8787",
      relayGatewayToken: process.env.RELAY_GATEWAY_TOKEN ?? "",
      payDomain: process.env.PAY_DOMAIN ?? "",
      allowLocalPayDomain: process.env.ALLOW_LOCAL_PAY_DOMAIN === "true",
      quarantineTtlHours:
        Number.isFinite(quarantineTtlHours) && quarantineTtlHours > 0
          ? quarantineTtlHours
          : 48,
      allowlistSenders: process.env.ALLOWLIST_SENDERS ?? "",
      inboundWebhookSecret: process.env.INBOUND_WEBHOOK_SECRET ?? "",
      operatorApiToken: process.env.OPERATOR_API_TOKEN ?? "",
      authservId: process.env.AUTHSERV_ID ?? "",
      corsOrigins: process.env.CORS_ORIGINS ?? "",
      privyAppId: process.env.PRIVY_APP_ID ?? "",
    },
  };
}

const { config, port, dbPath } = loadConfig();
const store = new NodeSqliteStorageAdapter(dbPath);
const app = createStampServerApp(config, store);

// Periodic 5-minute sweep replacing Cloudflare Durable Object Alarms.
const sweepTimer = setInterval(() => {
  void store
    .purgeExpiredQuarantine()
    .then((purged) => {
      if (purged > 0) {
        console.log(
          JSON.stringify({ event: "quarantine_sweep_purged", purged_entries: purged })
        );
      }
    })
    .catch((err) => {
      console.error(
        JSON.stringify({
          event: "quarantine_sweep_error",
          error: err instanceof Error ? err.message : String(err),
        })
      );
    });
}, SWEEP_INTERVAL_MS);
sweepTimer.unref();

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(
    JSON.stringify({
      event: "stamp_server_started",
      role: config.role,
      port: info.port,
      db_path: dbPath,
      sweep_interval_ms: SWEEP_INTERVAL_MS,
    })
  );
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(JSON.stringify({ event: "stamp_server_shutting_down", signal }));
  clearInterval(sweepTimer);
  server.close(() => {
    store.close();
    console.log(JSON.stringify({ event: "stamp_server_stopped", signal }));
    process.exit(0);
  });
  // Safety exit if keep-alive sockets linger.
  setTimeout(() => {
    store.close();
    process.exit(0);
  }, 5000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
