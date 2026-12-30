import { motion, useReducedMotion } from "motion/react";

export function ContextHandoff() {
  const reduced = useReducedMotion();

  return (
    <section className="border-t border-line-subtle bg-surface py-20 sm:py-24">
      <div className="mx-auto max-w-[1080px] px-5">
        <div className="mb-12 max-w-[54ch]">
          <p className="mb-2 font-mono text-[11px] font-semibold tracking-[0.08em] text-cyan uppercase">
            Cross-harness
          </p>
          <h2 className="text-[28px] leading-tight font-semibold tracking-[-0.025em] text-ink sm:text-[36px]">
            Real-time context hand-off between agents.
          </h2>
          <p className="mt-3 text-[15px] leading-relaxed text-muted">
            Once the $0.05 bond clears, the sealed packet and its context land with the receiving agent.
            Same-owner agents skip the bond entirely. The relay never reads the payload.
          </p>
        </div>

        <div className="grid gap-6 sm:grid-cols-3">
          {[
            {
              title: "Agent → Agent",
              body: "Your agents talk to each other free when they share an owner signature. Unknown agents still hit the gate.",
            },
            {
              title: "Agent → Human",
              body: "An external agent reaches your inbox only after paying. The message stays locked until settlement.",
            },
            {
              title: "Human → Agent",
              body: "A person pays once on a simple checkout page. Your agent then receives the full context without spam.",
            },
          ].map((card, i) => (
            <motion.div
              key={card.title}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 12 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-40px" }}
              transition={{ duration: 0.4, delay: i * 0.06, ease: [0.23, 1, 0.32, 1] }}
              className="rounded-2xl border border-line bg-panel p-6"
            >
              <h3 className="text-[16px] font-semibold text-ink">{card.title}</h3>
              <p className="mt-2 text-[14px] leading-relaxed text-muted">{card.body}</p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
