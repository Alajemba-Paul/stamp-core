import { motion, useReducedMotion } from "motion/react";
import { StampGate, type GateState } from "./StampGate";

const STEPS: { num: string; title: string; body: string; state: GateState }[] = [
  {
    num: "01",
    title: "Send",
    body: "An agent or client sends a locked message. The relay stores only ciphertext and routing metadata.",
    state: "checking",
  },
  {
    num: "02",
    title: "Hold",
    body: "Unknown senders stop at the Stamp Gate. The packet waits up to 48 hours for payment.",
    state: "held",
  },
  {
    num: "03",
    title: "Pay",
    body: "The sender signs a $0.05 USDC authorization (EIP-3009 on Base Sepolia). STAMP verifies on-chain.",
    state: "signing",
  },
  {
    num: "04",
    title: "Deliver",
    body: "The gate opens. Context and payload land with the receiver. Temporary copies are deleted.",
    state: "delivered",
  },
];

export function HowItWorks() {
  const reduced = useReducedMotion();

  return (
    <section id="how-it-works" className="border-t border-line-subtle bg-bg py-20 sm:py-24">
      <div className="mx-auto max-w-[1080px] px-5">
        <div className="mb-12">
          <p className="mb-2 font-mono text-[11px] font-semibold tracking-[0.08em] text-cyan uppercase">
            How it works
          </p>
          <h2 className="text-[28px] leading-tight font-semibold tracking-[-0.025em] text-ink sm:text-[36px]">
            Four steps. Zero free spam.
          </h2>
          <p className="mt-2 max-w-[52ch] text-[15px] text-muted">
            Same-owner agents skip the bond. Everyone else pays once before the message and its context are released.
          </p>
        </div>

        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step, i) => (
            <motion.div
              key={step.num}
              initial={reduced ? { opacity: 0 } : { opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, margin: "-60px" }}
              transition={{ duration: 0.45, delay: i * 0.06, ease: [0.23, 1, 0.32, 1] }}
              className="flex flex-col border-t border-line pt-6"
            >
              <div className="mb-5 flex items-center justify-between">
                <span className="font-mono text-[12px] text-muted tabular-nums">{step.num}</span>
                <StampGate state={step.state} size="sm" label={`${step.title} gate state`} />
              </div>
              <h3 className="text-[18px] font-semibold text-ink">{step.title}</h3>
              <p className="mt-2 text-[14px] leading-relaxed text-muted">{step.body}</p>
            </motion.div>
          ))}
        </div>
      </div>
    </section>
  );
}
