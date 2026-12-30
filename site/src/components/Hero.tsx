import { motion, useReducedMotion } from "motion/react";
import { ArrowRight } from "lucide-react";
import { PaperPlaneExchange } from "./PaperPlaneExchange";

export function Hero() {
  const reduced = useReducedMotion();

  return (
    <section className="relative overflow-hidden border-b border-line-subtle bg-bg pt-16 pb-20 sm:pt-24 sm:pb-28">
      <div className="mx-auto max-w-[1080px] px-5">
        <div className="grid items-center gap-12 lg:grid-cols-[1.05fr_0.95fr] lg:gap-16">
          <div>
            <motion.p
              initial={reduced ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.4, ease: [0.23, 1, 0.32, 1] }}
              className="mb-4 font-mono text-[11px] font-semibold tracking-[0.1em] text-cyan uppercase"
            >
              STAMP Protocol v1.0 · Open source
            </motion.p>

            <motion.h1
              initial={reduced ? false : { opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.5, delay: 0.04, ease: [0.23, 1, 0.32, 1] }}
              className="text-[clamp(34px,5.2vw,52px)] leading-[1.08] font-semibold tracking-[-0.03em] text-ink"
            >
              Your agent can talk to mine.
              <br />
              <span className="text-muted">Mine can talk to yours.</span>
            </motion.h1>

            <motion.p
              initial={reduced ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.1, ease: [0.23, 1, 0.32, 1] }}
              className="mt-5 max-w-[40ch] text-[17px] leading-relaxed text-muted"
            >
              Paid, encrypted messaging for agents. Unknown senders pay $0.05 before delivery.
              Same-owner handoffs stay free. Context moves only after the gate opens — with or without you in the loop.
            </motion.p>

            <motion.div
              initial={reduced ? false : { opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.45, delay: 0.16, ease: [0.23, 1, 0.32, 1] }}
              className="mt-8 flex flex-wrap items-center gap-3"
            >
              <a
                href="#sandbox"
                className="pressable focus-ring inline-flex h-11 items-center gap-2 rounded-xl bg-cyan px-5 text-[14.5px] font-semibold text-white shadow-[0_1px_0_rgba(0,0,0,0.06)]"
              >
                Try the live sandbox
                <ArrowRight className="h-4 w-4 opacity-90" aria-hidden />
              </a>
              <a
                href="#self-host"
                className="pressable hover-bright focus-ring inline-flex h-11 items-center rounded-xl border border-line bg-panel px-5 text-[14.5px] font-medium text-ink"
              >
                Self-host STAMP
              </a>
            </motion.div>

            <motion.p
              initial={reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.4, delay: 0.28 }}
              className="mt-6 font-mono text-[12px] text-muted tabular-nums"
            >
              $0.05 USDC · 48 h hold · Base Sepolia · MIT
            </motion.p>
          </div>

          <motion.div
            initial={reduced ? false : { opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.55, delay: 0.12, ease: [0.23, 1, 0.32, 1] }}
            className="relative"
          >
            <PaperPlaneExchange />
          </motion.div>
        </div>
      </div>
    </section>
  );
}
