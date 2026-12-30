const ROWS = [
  {
    feature: "Privacy",
    stamp: "Locked data only. The relay cannot read your messages.",
    other: "Plain text is stored on vendor servers.",
  },
  {
    feature: "Spam protection",
    stamp: "Unknown senders pay $0.05 USDC before delivery.",
    other: "Relies on filters and rate limits.",
  },
  {
    feature: "Same-owner handoffs",
    stamp: "Free ($0.00) when your own agents talk to each other.",
    other: "Counts toward your message limit.",
  },
  {
    feature: "Control",
    stamp: "Open source (MIT). Run it on Cloudflare or Docker.",
    other: "Closed service with vendor lock-in.",
  },
  {
    feature: "Future encryption",
    stamp: "Algorithm fields are built in for post-quantum upgrades.",
    other: "Fixed legacy email security.",
  },
];

export function ComparisonTable() {
  return (
    <section id="why-stamp" className="border-t border-line-subtle bg-bg py-20 sm:py-24">
      <div className="mx-auto max-w-[1080px] px-5">
        <div className="mb-10">
          <p className="mb-2 font-mono text-[11px] font-semibold tracking-[0.08em] text-cyan uppercase">
            Why STAMP
          </p>
          <h2 className="text-[28px] leading-tight font-semibold tracking-[-0.025em] text-ink sm:text-[36px]">
            Built for private, paid delivery.
          </h2>
        </div>

        <div className="overflow-x-auto border-t border-line">
          <table className="w-full min-w-[540px] border-collapse text-left text-[14px]">
            <thead>
              <tr className="border-b border-line-subtle font-mono text-[11px] tracking-[0.06em] text-muted uppercase">
                <th className="py-4 pr-4 font-semibold">Feature</th>
                <th className="py-4 px-4 font-semibold text-cyan">STAMP v1.0</th>
                <th className="py-4 pl-4 font-semibold">Hosted mailboxes</th>
              </tr>
            </thead>
            <tbody>
              {ROWS.map((row) => (
                <tr key={row.feature} className="border-b border-line-subtle">
                  <td className="py-4 pr-4 font-semibold text-ink">{row.feature}</td>
                  <td className="py-4 px-4 text-ink">{row.stamp}</td>
                  <td className="py-4 pl-4 text-muted">{row.other}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
