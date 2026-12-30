import { useEffect, useState, type FormEvent } from "react";
import NumberFlow from "@number-flow/react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowRight, Check, Copy, Pause, Play } from "lucide-react";
import { StampGate, type GateState } from "./StampGate";

type FlowMode = "agent-agent" | "agent-human" | "human-agent";

interface FlowStage {
  label: string;
  gateState: GateState;
  status: string;
  detail: string;
  bond: number;
  packetX: number;
  contextUnlocked: boolean;
}

const MODES: { id: FlowMode; label: string; from: string; to: string; note: string }[] = [
  {
    id: "agent-agent",
    label: "Agent to agent",
    from: "Sender agent",
    to: "Receiver agent",
    note: "Same owner handoffs are free ($0.00). Unknown agents pay $0.05.",
  },
  {
    id: "agent-human",
    label: "Agent to human",
    from: "External agent",
    to: "Your inbox",
    note: "Unpaid emails wait in a 48-hour hold until the sender pays.",
  },
  {
    id: "human-agent",
    label: "Human to agent",
    from: "Unknown person",
    to: "Your agent",
    note: "The sender pays on a web page before your agent reads the message.",
  },
];

const STAGES: FlowStage[] = [
  {
    label: "Send",
    gateState: "checking",
    status: "Message sent. Checking sender.",
    detail: "STAMP checks if the sender is approved. The relay only sees locked data.",
    bond: 0,
    packetX: 16,
    contextUnlocked: false,
  },
  {
    label: "Hold",
    gateState: "held",
    status: "Message held. Waiting for payment.",
    detail: "This sender is unknown. The message stays locked for 48 hours until $0.05 is paid.",
    bond: 0.05,
    packetX: 38,
    contextUnlocked: false,
  },
  {
    label: "Pay",
    gateState: "signing",
    status: "Verifying the $0.05 payment.",
    detail: "The sender signs a $0.05 USDC payment (EIP-3009 on Base Sepolia). STAMP confirms it on-chain.",
    bond: 0.05,
    packetX: 50,
    contextUnlocked: false,
  },
  {
    label: "Deliver",
    gateState: "delivered",
    status: "Payment signed. Message released.",
    detail: "The locked message moves to the receiver. It is deleted from the relay after delivery.",
    bond: 0.05,
    packetX: 100,
    contextUnlocked: true,
  },
];

function formatCountdown(targetMs: number): string {
  const sec = Math.max(0, Math.floor((targetMs - Date.now()) / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

const SOFT_SPRING = { type: "spring" as const, duration: 0.45, bounce: 0.14 };

interface DemoResult {
  envelopeId: string;
  payUrl: string;
  expiresAt: number;
}

export function LiveSandbox() {
  const reduced = useReducedMotion();
  const [mode, setMode] = useState<FlowMode>("agent-agent");
  const [stageIdx, setStageIdx] = useState<number>(reduced ? 3 : 1);
  const [playing, setPlaying] = useState<boolean>(!reduced);
  const [sameOwnerFree, setSameOwnerFree] = useState<boolean>(false);

  // Real /api/demo form state
  const [fromEmail, setFromEmail] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [demoResult, setDemoResult] = useState<DemoResult | null>(null);
  const [countdown, setCountdown] = useState("48:00:00");
  const [copied, setCopied] = useState(false);

  const activeMode = MODES.find((m) => m.id === mode)!;
  const baseStage = STAGES[stageIdx];
  const currentGateState: GateState =
    sameOwnerFree && mode === "agent-agent"
      ? stageIdx === 0
        ? "checking"
        : "delivered"
      : baseStage.gateState;
  const currentBond = sameOwnerFree && mode === "agent-agent" ? 0 : baseStage.bond;
  const currentStatus =
    sameOwnerFree && mode === "agent-agent" && stageIdx >= 1
      ? "Same owner verified. No fee charged."
      : baseStage.status;
  const currentDetail =
    sameOwnerFree && mode === "agent-agent" && stageIdx >= 1
      ? "Your own agents pass directly without paying $0.05."
      : baseStage.detail;

  useEffect(() => {
    if (!playing || reduced) return;
    const id = window.setInterval(() => {
      setStageIdx((prev) => (prev + 1) % STAGES.length);
    }, 2800);
    return () => clearInterval(id);
  }, [playing, reduced]);

  useEffect(() => {
    if (!demoResult) return;
    setCountdown(formatCountdown(demoResult.expiresAt));
    if (reduced) return;
    const id = window.setInterval(() => {
      setCountdown(formatCountdown(demoResult.expiresAt));
    }, 1000);
    return () => clearInterval(id);
  }, [demoResult, reduced]);

  function handleSelectStage(index: number) {
    setStageIdx(index);
    setPlaying(false);
  }

  function handleSignSimulation() {
    setPlaying(false);
    setStageIdx(2);
    window.setTimeout(() => {
      setStageIdx(3);
    }, 750);
  }

  async function handleDemoSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg(null);

    const f = fromEmail.trim();
    const s = subject.trim();
    const b = body.trim();
    if (!f || !f.includes("@") || /[\r\n]/.test(f)) {
      setErrorMsg("Enter a valid sender email address.");
      return;
    }
    if (!s) {
      setErrorMsg("Enter a subject line.");
      return;
    }
    if (!b) {
      setErrorMsg("Enter a short message.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/demo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ from: f, subject: s, body: b }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        envelope_id?: string;
        pay_url?: string;
        expires_at?: number;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.envelope_id || !/^[0-9a-f]{64}$/.test(data.envelope_id)) {
        setErrorMsg(data.message || data.error || `Could not hold message (HTTP ${res.status}).`);
        return;
      }
      const expiresAt = typeof data.expires_at === "number" ? data.expires_at : Date.now() + 48 * 3600 * 1000;
      const payUrl =
        typeof data.pay_url === "string" && data.pay_url.startsWith("http")
          ? data.pay_url
          : `https://stamp.alajembapaul.cv/pay/${data.envelope_id}`;
      setDemoResult({ envelopeId: data.envelope_id, payUrl, expiresAt });
      setStageIdx(1);
      setPlaying(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Network error. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyId() {
    if (!demoResult) return;
    try {
      await navigator.clipboard.writeText(demoResult.envelopeId);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section id="sandbox" className="border-t border-line-subtle bg-bg py-20 sm:py-24">
      <div className="mx-auto max-w-[1080px] px-5">
        <div className="mb-10 flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="mb-2 font-mono text-[11px] font-semibold tracking-[0.08em] text-cyan uppercase">
              Live sandbox
            </p>
            <h2 className="text-[28px] leading-tight font-semibold tracking-[-0.025em] text-ink sm:text-[36px]">
              Watch the gate stop spam in real time.
            </h2>
            <p className="mt-2 max-w-[60ch] text-[15px] leading-relaxed text-muted">
              Unknown senders must pay $0.05 before their message is delivered.
              Test the three message types below, or hold a real message for 48 hours.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              if (reduced) return;
              setPlaying((p) => !p);
            }}
            aria-pressed={playing}
            className="pressable hover-bright inline-flex h-10 min-w-[128px] items-center justify-center gap-2 rounded-lg border border-line bg-surface px-4 text-[13px] font-medium text-ink cursor-pointer"
          >
            {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{playing ? "Pause flow" : "Play flow"}</span>
          </button>
        </div>

        {/* Single clean outer panel (no nested bordered cards) */}
        <div className="rounded-2xl border border-line bg-surface p-5 sm:p-8">
          {/* Segmented mode control + same-owner toggle */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div
              role="tablist"
              aria-label="Message type"
              className="relative inline-grid w-full max-w-[440px] grid-cols-3 rounded-xl border border-line bg-bg p-1"
            >
              {MODES.map((item) => {
                const active = item.id === mode;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => {
                      setMode(item.id);
                      if (item.id !== "agent-agent") setSameOwnerFree(false);
                      setStageIdx(reduced ? 3 : 1);
                    }}
                    className={`relative z-10 h-9 rounded-lg px-2 text-[12.5px] font-medium transition-colors cursor-pointer sm:text-[13px] ${
                      active ? "text-ink" : "text-muted hover:text-ink"
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="sandbox-mode-indicator"
                        transition={SOFT_SPRING}
                        className="absolute inset-0 -z-10 rounded-lg border border-line bg-panel"
                      />
                    )}
                    {item.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-4">
              {mode === "agent-agent" && (
                <label className="inline-flex h-9 cursor-pointer items-center gap-2 text-[13px] text-muted select-none">
                  <input
                    type="checkbox"
                    checked={sameOwnerFree}
                    onChange={(e) => {
                      setSameOwnerFree(e.target.checked);
                      setStageIdx(e.target.checked ? 3 : 1);
                      setPlaying(false);
                    }}
                    className="h-4 w-4 accent-cyan"
                  />
                  <span>Same owner (free)</span>
                </label>
              )}
              <div className="flex items-baseline gap-1.5 font-mono text-[13px] tabular-nums">
                <span className="text-muted">Bond:</span>
                <span className={currentBond > 0 ? "text-gold font-semibold" : "text-ok font-semibold"}>
                  $<NumberFlow value={currentBond} format={{ minimumFractionDigits: 2, maximumFractionDigits: 2 }} />
                </span>
              </div>
            </div>
          </div>

          <p className="mt-3 text-[13px] text-muted">{activeMode.note}</p>

          {/* Animated Flow Stage */}
          <div className="relative mt-6 border-y border-line-subtle py-8">
            <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-3 sm:gap-6">
              {/* Left node: Sender */}
              <div className="flex flex-col gap-1">
                <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-muted">From</span>
                <span className="text-[15px] font-semibold text-ink sm:text-[17px]">{activeMode.from}</span>
              </div>

              {/* Center: Living Stamp Gate */}
              <div className="flex flex-col items-center">
                <StampGate state={currentGateState} size="md" label={currentStatus} />
              </div>

              {/* Right node: Receiver */}
              <div className="flex flex-col items-end gap-1 text-right">
                <span className="font-mono text-[11px] uppercase tracking-[0.06em] text-muted">To</span>
                <span className="text-[15px] font-semibold text-ink sm:text-[17px]">{activeMode.to}</span>
              </div>
            </div>

            {/* Traveling message line */}
            <div className="relative mt-6 h-1.5 w-full overflow-hidden rounded-full bg-line-subtle" aria-hidden="true">
              <motion.div
                className="h-full rounded-full"
                style={{
                  backgroundColor:
                    currentGateState === "held"
                      ? "#f5c542"
                      : currentGateState === "delivered" || currentGateState === "unlocked"
                        ? "#34d399"
                        : "#22d3ee",
                  transformOrigin: "left center",
                }}
                animate={{
                  scaleX: sameOwnerFree && mode === "agent-agent" && stageIdx >= 1 ? 1 : baseStage.packetX / 100,
                }}
                transition={{ type: "spring", duration: 0.65, bounce: 0.1 }}
              />
            </div>

            {/* Live status line + single action trigger */}
            <div className="mt-5 flex flex-wrap items-center justify-between gap-4">
              <motion.div
                key={`${mode}-${stageIdx}-${sameOwnerFree}`}
                initial={reduced ? { opacity: 0 } : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                aria-live="polite"
              >
                <p
                  className={`text-[15px] font-semibold ${
                    currentGateState === "held"
                      ? "text-gold"
                      : currentGateState === "delivered" || currentGateState === "unlocked"
                        ? "text-ok"
                        : "text-cyan"
                  }`}
                >
                  {currentStatus}
                </p>
                <p className="mt-1 max-w-[60ch] text-[13.5px] text-muted">{currentDetail}</p>
              </motion.div>

              {currentGateState === "held" ? (
                <button
                  type="button"
                  onClick={handleSignSimulation}
                  className="pressable inline-flex h-10 items-center gap-2 rounded-lg bg-gold px-4 text-[13.5px] font-semibold text-[#141002] cursor-pointer"
                >
                  <span>Sign the $0.05 bond</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setStageIdx(0);
                    setPlaying(true);
                  }}
                  className="pressable hover-bright inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-bg px-4 text-[13px] font-medium text-ink cursor-pointer"
                >
                  Replay flow
                </button>
              )}
            </div>

            {/* 4 stage selector pills */}
            <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-label="Flow steps">
              {STAGES.map((st, idx) => {
                const selected = idx === stageIdx;
                return (
                  <button
                    key={st.label}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => handleSelectStage(idx)}
                    className={`pressable flex h-10 items-center gap-2 rounded-lg border px-3 text-[13px] font-medium tabular-nums cursor-pointer ${
                      selected
                        ? "border-cyan-line bg-cyan-dim text-ink"
                        : "border-line bg-bg text-muted hover:text-ink"
                    }`}
                  >
                    <span className="font-mono text-[11px] opacity-75">0{idx + 1}</span>
                    <span>{st.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Real /api/demo form */}
          <div className="pt-8">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="text-[18px] font-semibold tracking-[-0.01em] text-ink">
                Hold a real test message
              </h3>
              <span className="font-mono text-[12px] text-muted tabular-nums">
                To: demo@alajembapaul.cv · Base Sepolia test network
              </span>
            </div>
            <p className="mb-5 max-w-[65ch] text-[13.5px] text-muted">
              This saves a real held message for 48 hours. It does not send an email. Do not enter private data.
            </p>

            <form id="demo-form" onSubmit={handleDemoSubmit} noValidate className="grid gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <label htmlFor="from-input" className="text-[13px] font-medium text-ink">
                    Sender email
                  </label>
                  <input
                    id="from-input"
                    type="email"
                    maxLength={254}
                    value={fromEmail}
                    onChange={(e) => setFromEmail(e.target.value)}
                    placeholder="alex@example.com"
                    autoComplete="email"
                    required
                    className="h-11 rounded-lg border border-line bg-bg px-3.5 text-[14px] text-ink placeholder:text-muted/60 focus:border-cyan focus:outline-none"
                  />
                </div>
                <div className="grid gap-1.5">
                  <label htmlFor="subject-input" className="text-[13px] font-medium text-ink">
                    Subject
                  </label>
                  <input
                    id="subject-input"
                    type="text"
                    maxLength={200}
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    placeholder="Question about your project"
                    required
                    className="h-11 rounded-lg border border-line bg-bg px-3.5 text-[14px] text-ink placeholder:text-muted/60 focus:border-cyan focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-1.5">
                <label htmlFor="body-input" className="text-[13px] font-medium text-ink">
                  Message
                </label>
                <textarea
                  id="body-input"
                  maxLength={4000}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Write a short note to test the 48-hour hold."
                  required
                  className="min-h-[96px] resize-y rounded-lg border border-line bg-bg px-3.5 py-2.5 text-[14px] text-ink placeholder:text-muted/60 focus:border-cyan focus:outline-none"
                />
              </div>

              <div>
                <button
                  type="submit"
                  disabled={submitting}
                  className="pressable inline-flex h-11 items-center justify-center rounded-lg bg-cyan px-5 text-[14px] font-semibold text-[#041016] disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? "Holding message…" : "Hold a test message"}
                </button>
              </div>
            </form>

            {errorMsg && (
              <div
                role="alert"
                className="mt-4 rounded-lg border border-fail-line bg-fail-dim px-4 py-3 text-[13px] text-fail"
              >
                {errorMsg}
              </div>
            )}

            <AnimatePresence>
              {demoResult && (
                <motion.div
                  initial={reduced ? { opacity: 0 } : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={SOFT_SPRING}
                  role="status"
                  aria-live="polite"
                  className="mt-6 border-t border-gold-line pt-6"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[12px] tabular-nums">
                    <span className="font-semibold text-gold">Held → Signing → Unlocked → Delivered</span>
                    <span className="text-muted">Expires in {countdown}</span>
                  </div>
                  <p className="mt-2 text-[15px] font-semibold text-ink">
                    Message held. Waiting for payment.
                  </p>
                  <div className="mt-4 grid gap-2 text-[13px]">
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="text-muted">Message ID</span>
                      <span className="font-mono text-[12px] break-all text-ink tabular-nums">
                        {demoResult.envelopeId}
                      </span>
                    </div>
                    <div className="flex flex-wrap justify-between gap-2">
                      <span className="text-muted">Payment link</span>
                      <span className="font-mono text-[12px] break-all text-ink">{demoResult.payUrl}</span>
                    </div>
                  </div>
                  <div className="mt-5 flex flex-wrap gap-3">
                    <a
                      href={demoResult.payUrl}
                      className="pressable inline-flex h-11 items-center gap-2 rounded-lg bg-cyan px-5 text-[14px] font-semibold text-[#041016]"
                    >
                      <span>Open payment page</span>
                      <ArrowRight className="h-4 w-4" />
                    </a>
                    <button
                      type="button"
                      onClick={handleCopyId}
                      className="pressable hover-bright inline-flex h-11 items-center gap-2 rounded-lg border border-line bg-bg px-4 text-[13.5px] font-medium text-ink cursor-pointer"
                    >
                      {copied ? <Check className="h-4 w-4 text-ok" /> : <Copy className="h-4 w-4" />}
                      <span>{copied ? "Copied message ID" : "Copy message ID"}</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </section>
  );
}
