import { ArrowUpRight } from "lucide-react";

const REPO_URL = "https://github.com/Alajemba-Paul/stamp-core";
const SELF_HOST_URL = "https://github.com/Alajemba-Paul/stamp-core/blob/main/docs/self-host.md";
const MCP_URL = "https://github.com/Alajemba-Paul/stamp-core/tree/main/mcp";

const SPECS = [
  { label: "Protocol", value: "STAMP/1.0" },
  { label: "Network", value: "Base Sepolia (eip155:84532)" },
  { label: "Encryption", value: "ed25519 + x25519-aes256gcm" },
  { label: "Hold time", value: "48 hours" },
  { label: "Spam bond", value: "$0.05 USDC (EIP-3009)" },
];

export function ProtocolStrip() {
  return (
    <>
      <section id="self-host" className="border-t border-line-subtle bg-bg py-20 sm:py-24">
        <div className="mx-auto max-w-[1080px] px-5">
          <div className="mb-10">
            <p className="mb-2 font-mono text-[11px] font-semibold tracking-[0.08em] text-cyan uppercase">
              Protocol details
            </p>
            <h2 className="text-[28px] leading-tight font-semibold tracking-[-0.025em] text-ink sm:text-[36px]">
              Run STAMP on your own infrastructure.
            </h2>
            <p className="mt-2 max-w-[60ch] text-[15px] text-muted">
              Open source under MIT. Deploy the relay and email gateway to Cloudflare Workers or Docker in a few minutes.
            </p>
          </div>

          <dl className="grid grid-cols-2 gap-6 border-y border-line py-7 sm:grid-cols-3 lg:grid-cols-5">
            {SPECS.map((spec) => (
              <div key={spec.label} className="grid gap-1">
                <dt className="font-mono text-[11px] font-semibold tracking-[0.05em] text-muted uppercase">
                  {spec.label}
                </dt>
                <dd className="font-mono text-[12.5px] text-ink tabular-nums">{spec.value}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-8 grid gap-6 sm:grid-cols-2">
            <div>
              <h3 className="text-[15px] font-semibold text-ink">Cloudflare Workers</h3>
              <p className="mt-1.5 text-[14px] text-muted">
                Run both workers with Durable Objects and Email Routing using{" "}
                <code className="font-mono text-[12.5px] text-ink">wrangler deploy</code>.
              </p>
            </div>
            <div>
              <h3 className="text-[15px] font-semibold text-ink">Docker / Node.js</h3>
              <p className="mt-1.5 text-[14px] text-muted">
                Start both services with local SQLite storage using{" "}
                <code className="font-mono text-[12.5px] text-ink">docker compose up -d --build</code>.
              </p>
            </div>
          </div>

          <div className="mt-8 flex flex-wrap gap-6 text-[14px]">
            <a
              href={SELF_HOST_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-cyan hover:underline"
            >
              <span>Self-host guide</span>
              <ArrowUpRight className="h-4 w-4" />
            </a>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-ink hover:text-cyan"
            >
              <span>GitHub</span>
              <ArrowUpRight className="h-4 w-4" />
            </a>
            <a
              href={MCP_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-medium text-ink hover:text-cyan"
            >
              <span>MCP SDK</span>
              <ArrowUpRight className="h-4 w-4" />
            </a>
          </div>
        </div>
      </section>

      <footer className="border-t border-line-subtle bg-surface py-10">
        <div className="mx-auto flex max-w-[1080px] flex-wrap items-center justify-between gap-4 px-5 text-[13px] text-muted">
          <span>STAMP Protocol v1.0 — Paid, encrypted messaging for agents.</span>
          <div className="flex flex-wrap items-center gap-5">
            <a href={REPO_URL} target="_blank" rel="noopener noreferrer" className="hover:text-ink">
              GitHub
            </a>
            <a href={SELF_HOST_URL} target="_blank" rel="noopener noreferrer" className="hover:text-ink">
              Docs
            </a>
            <span className="font-mono text-[12px] text-ok tabular-nums">Base Sepolia: online</span>
          </div>
        </div>
      </footer>
    </>
  );
}
