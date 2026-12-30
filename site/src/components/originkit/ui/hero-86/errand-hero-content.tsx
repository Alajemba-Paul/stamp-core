/* eslint-disable */
// Adapted from Originkit hero-86 (Errand Hero) for STAMP Protocol
// Preserves the monumental rolling letter-by-letter wordmark + spring-driven status card
"use client";

import { useEffect, useRef, useState } from "react";
import { AnimatePresence, MotionConfig, motion, useMotionValue, useSpring, useTransform } from "framer-motion";
import { StampGate, type GateState } from "@/components/StampGate";
import { funnel, geist } from "@/components/originkit/ui/hero-86/fonts";

const ROLL = [0.65, 0, 0.25, 1] as const;
const FLUID = { type: "spring" as const, bounce: 0, duration: 0.7 };
const SOFT = { type: "spring" as const, bounce: 0.12, duration: 0.8 };

type Scenario = {
  id: string;
  label: string;
  from: string;
  outcome: string;
  free: boolean;
  steps: { who: string; text: string }[];
};

const SCENARIOS: Scenario[] = [
  {
    id: "cold-email",
    label: "Test unknown email",
    from: "sales@unknown.example",
    outcome: "Payment signed. Message delivered.",
    free: false,
    steps: [
      { who: "Sender", text: "Sends a cold email to your agent address." },
      { who: "Stamp Gate", text: "Holds the message for 48 hours until $0.05 is paid." },
      { who: "Sender", text: "Signs the $0.05 USDC bond on Base Sepolia." },
      { who: "Stamp Gate", text: "Confirms payment and delivers the locked message." },
    ],
  },
  {
    id: "agent-handoff",
    label: "Test own agent handoff",
    from: "Your planner agent",
    outcome: "Same owner verified. Delivered free.",
    free: true,
    steps: [
      { who: "Planner agent", text: "Sends task state to your coding agent." },
      { who: "Stamp Gate", text: "Matches your public key. Skips the $0.05 bond." },
      { who: "Coding agent", text: "Receives locked state instantly at $0.00 cost." },
    ],
  },
  {
    id: "spam-bot",
    label: "Test unpaid spam bot",
    from: "bot@mass-mail.invalid",
    outcome: "Unpaid after 48 hours. Deleted.",
    free: false,
    steps: [
      { who: "Spam bot", text: "Sends a message without paying the bond." },
      { who: "Stamp Gate", text: "Stops the message at the gate. Inbox stays clean." },
      { who: "Stamp Gate", text: "Auto-deletes the held message when the timer ends." },
    ],
  },
];

type Phase = "idle" | "checking" | "held" | "paying" | "done";

const WORDS: Record<Phase, { word: string; size: number; color: string; label: string; gate: GateState }> = {
  idle: { word: "STAMP", size: 22, color: "#151a24", label: "Ready", gate: "idle" },
  checking: { word: "CHECK", size: 20, color: "#22d3ee", label: "Checking", gate: "checking" },
  held: { word: "HELD", size: 22, color: "#f5c542", label: "Held · 48h", gate: "held" },
  paying: { word: "SIGNING", size: 17.5, color: "#22d3ee", label: "Verifying", gate: "signing" },
  done: { word: "CLEAR.", size: 22, color: "#34d399", label: "Complete", gate: "delivered" },
};

const STEPS_ORDER: Phase[] = ["checking", "held", "paying", "done"];

export default function StampScenarioShowcase() {
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [shown, setShown] = useState(0);
  const timers = useRef<number[]>([]);
  const [rolled, setRolled] = useState(false);

  const px = useMotionValue(0);
  const py = useMotionValue(0);
  const sx = useSpring(px, { stiffness: 38, damping: 18, mass: 1.2 });
  const sy = useSpring(py, { stiffness: 38, damping: 18, mass: 1.2 });
  const wallX = useTransform(sx, (v) => v * -18);
  const wallY = useTransform(sy, (v) => v * -8);

  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  useEffect(() => {
    const move = (e: PointerEvent) => {
      px.set(e.clientX / window.innerWidth - 0.5);
      py.set(e.clientY / window.innerHeight - 0.5);
    };
    window.addEventListener("pointermove", move, { passive: true });
    return () => window.removeEventListener("pointermove", move);
  }, [px, py]);

  function run(s: Scenario) {
    timers.current.forEach(clearTimeout);
    const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
    setScenario(s);
    setShown(1);
    setPhase("checking");
    setRolled(true);

    if (s.free) {
      at(900, () => {
        setShown(2);
        setPhase("paying");
      });
      at(1900, () => {
        setShown(s.steps.length);
        setPhase("done");
      });
    } else if (s.id === "spam-bot") {
      at(900, () => {
        setShown(2);
        setPhase("held");
      });
      at(2300, () => {
        setShown(s.steps.length);
        setPhase("done");
      });
    } else {
      at(850, () => {
        setShown(2);
        setPhase("held");
      });
      at(2100, () => {
        setShown(3);
        setPhase("paying");
      });
      at(3300, () => {
        setShown(s.steps.length);
        setPhase("done");
      });
    }
  }

  function reset() {
    timers.current.forEach(clearTimeout);
    setPhase("idle");
    setScenario(null);
    setShown(0);
  }

  const busy = phase === "checking" || phase === "held" || phase === "paying";
  const active = phase !== "idle";
  const tone = WORDS[phase].color;
  const stepIdx = STEPS_ORDER.indexOf(phase);

  return (
    <MotionConfig reducedMotion="user" transition={FLUID}>
      <section
        className={`er ${funnel.variable} ${geist.variable}`}
        data-call={active}
        style={{ height: "min(760px, 90dvh)" }}
        aria-label="Interactive Stamp Gate outcomes"
      >
        <motion.div
          className="er-word"
          aria-hidden="true"
          style={{ x: wallX, y: wallY }}
        >
          <AnimatePresence initial>
            <motion.span
              key={phase}
              className="er-layer"
              style={{ fontSize: `${WORDS[phase].size}vw`, color: WORDS[phase].color }}
              initial="below"
              animate="shown"
              exit="above"
            >
              {WORDS[phase].word.split("").map((ch, i, all) => (
                <span key={i} className="er-clip" data-space={ch === " " || undefined}>
                  <motion.span
                    variants={{
                      below: { y: "108%" },
                      shown: {
                        y: "0%",
                        transition: {
                          duration: rolled ? 0.72 : 1.0,
                          delay: (rolled ? 0.06 : 0.14) + i * 0.035,
                          ease: ROLL,
                        },
                      },
                      above: {
                        y: "-108%",
                        transition: {
                          duration: 0.52,
                          delay: (all.length - 1 - i) * 0.02,
                          ease: ROLL,
                        },
                      },
                    }}
                  >
                    {ch === " " ? "\u00A0" : ch}
                  </motion.span>
                </span>
              ))}
            </motion.span>
          </AnimatePresence>
        </motion.div>

        <div className="er-stage" aria-hidden="true">
          <StampGate state={WORDS[phase].gate} size="lg" />
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {!active ? (
            <motion.p
              key="idle-label"
              className="er-label"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
            >
              Every unknown sender
              <br />
              pays the gate first.
            </motion.p>
          ) : (
            scenario && (
              <motion.aside
                key="live-card"
                className="er-call"
                initial={{ opacity: 0, y: 20, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 14, scale: 0.97 }}
                transition={SOFT}
                aria-live="polite"
              >
                <header className="er-ch">
                  <div className="er-status">
                    <span className="er-pulse" style={{ color: tone }}>
                      <motion.i
                        animate={
                          phase === "done"
                            ? { scale: 1, opacity: 0 }
                            : { scale: [1, 2.4], opacity: [0.55, 0] }
                        }
                        transition={
                          phase === "done"
                            ? FLUID
                            : { duration: 1.5, repeat: Infinity, ease: "easeOut" }
                        }
                      />
                      <motion.b animate={{ backgroundColor: tone }} />
                    </span>
                    <span style={{ color: tone }}>{WORDS[phase].label}</span>
                  </div>
                  <span className="er-timer" style={{ color: scenario.free ? "#34d399" : "#f5c542" }}>
                    {scenario.free ? "$0.00" : "$0.05"}
                  </span>
                </header>

                <div className="er-who">
                  <p>{scenario.from}</p>
                  <span>{scenario.label}</span>
                </div>

                <div className="er-track" aria-hidden="true">
                  <motion.i
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: (stepIdx + 1) / STEPS_ORDER.length, backgroundColor: tone }}
                    transition={SOFT}
                  />
                </div>

                <ol className="er-cap">
                  {scenario.steps.slice(0, shown).map((st, idx) => (
                    <motion.li
                      key={idx}
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={SOFT}
                    >
                      <span>{st.who}</span>
                      {st.text}
                    </motion.li>
                  ))}
                </ol>

                {phase === "done" && (
                  <button type="button" className="er-new" onClick={reset}>
                    Run another scenario
                  </button>
                )}
              </motion.aside>
            )
          )}
        </AnimatePresence>

        <div className="er-pitch">
          <h2>
            Pick a sender.
            <br />
            Watch the gate decide.
          </h2>
          <div className="er-chips">
            {SCENARIOS.map((s) => (
              <button key={s.id} type="button" disabled={busy} onClick={() => run(s)}>
                {s.label}
              </button>
            ))}
          </div>
        </div>
      </section>
    </MotionConfig>
  );
}
