import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.toml" },
      miniflare: {
        bindings: {
          QUARANTINE_TTL_HOURS: "48",
          DEFAULT_NETWORK: "eip155:84532",
          DEFAULT_PRICE_USDC: "50000",
        },
      },
    }),
  ],
});
