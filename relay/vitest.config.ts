import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.toml" },
      miniflare: {
        bindings: {
          DEFAULT_NETWORK: "eip155:84532",
          DEFAULT_PRICE_USDC: "50000",
          // Test-only Ed25519 raw public key (overridden in tests via env / test keypair)
          OWNER_SIG_PUBKEY:
            "0000000000000000000000000000000000000000000000000000000000000000",
          RELAY_PAY_TO_ADDRESS: "0x1111111111111111111111111111111111111111",
        },
      },
    }),
  ],
});
