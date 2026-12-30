import { motion, useReducedMotion } from "motion/react";

export type GateState = "idle" | "checking" | "held" | "signing" | "unlocked" | "delivered";

interface StampGateProps {
  state: GateState;
  size?: "sm" | "md" | "lg";
  label?: string;
}

const PARTICLES = [
  { x: 0, y: -56, color: "#f5c542", r: 2.8, delay: 0 },
  { x: 48, y: -28, color: "#22d3ee", r: 2.4, delay: 0.03 },
  { x: 48, y: 28, color: "#f5c542", r: 2.8, delay: 0.06 },
  { x: 0, y: 56, color: "#22d3ee", r: 2.4, delay: 0.09 },
  { x: -48, y: 28, color: "#f5c542", r: 2.4, delay: 0.04 },
  { x: -48, y: -28, color: "#22d3ee", r: 2.8, delay: 0.07 },
];

const STATE_META: Record<GateState, { stroke: string; inner: string; coreText: string; badge: string; tone: string }> = {
  idle: {
    stroke: "#2a3342",
    inner: "#22d3ee",
    coreText: "GATE",
    badge: "Ready",
    tone: "#8e98aa",
  },
  checking: {
    stroke: "#22d3ee",
    inner: "#22d3ee",
    coreText: "CHK",
    badge: "Checking sender",
    tone: "#22d3ee",
  },
  held: {
    stroke: "#f5c542",
    inner: "#f5c542",
    coreText: "$0.05",
    badge: "Held. Waiting for payment.",
    tone: "#f5c542",
  },
  signing: {
    stroke: "#22d3ee",
    inner: "#f5c542",
    coreText: "SIGN",
    badge: "Verifying payment",
    tone: "#22d3ee",
  },
  unlocked: {
    stroke: "#34d399",
    inner: "#f5c542",
    coreText: "OPEN",
    badge: "Payment signed. Message released.",
    tone: "#34d399",
  },
  delivered: {
    stroke: "#34d399",
    inner: "#22d3ee",
    coreText: "SENT",
    badge: "Message delivered.",
    tone: "#34d399",
  },
};

const SIZE_MAP = {
  sm: 56,
  md: 112,
  lg: 220,
};

export function StampGate({ state, size = "lg", label }: StampGateProps) {
  const reduced = useReducedMotion();
  const meta = STATE_META[state];
  const px = SIZE_MAP[size];
  const isOpen = state === "unlocked" || state === "delivered";
  const isHeld = state === "held";
  const isSigning = state === "signing" || state === "checking";

  return (
    <div
      className="relative inline-flex flex-col items-center justify-center select-none"
      role="img"
      aria-label={label ?? meta.badge}
    >
      <svg
        width={px}
        height={px}
        viewBox="0 0 180 180"
        className="overflow-visible"
        aria-hidden="true"
      >
        {/* Held gold pulse ring */}
        {isHeld && !reduced && (
          <motion.polygon
            points="90,26 146,58 146,122 90,154 34,122 34,58"
            fill="none"
            stroke="#f5c542"
            strokeWidth="1.5"
            style={{ transformOrigin: "90px 90px" }}
            initial={{ opacity: 0.55, scale: 0.98 }}
            animate={{ opacity: [0.55, 0], scale: [0.98, 1.18] }}
            transition={{ duration: 1.8, repeat: Infinity, ease: [0.23, 1, 0.32, 1] }}
          />
        )}

        {/* Outer geometric seal */}
        <motion.polygon
          points="90,24 148,57 148,123 90,156 32,123 32,57"
          fill={isHeld ? "rgba(245, 197, 66, 0.06)" : isOpen ? "rgba(52, 211, 153, 0.06)" : "rgba(10, 11, 15, 0.9)"}
          stroke={meta.stroke}
          strokeWidth={size === "sm" ? 3 : 2}
          style={{ transformOrigin: "90px 90px" }}
          animate={{
            rotate: reduced ? 0 : isOpen ? 30 : isSigning ? 12 : 0,
            scale: reduced ? 1 : isHeld ? 0.97 : isOpen ? 1.03 : 1,
          }}
          transition={{ type: "spring", duration: 0.65, bounce: 0.16 }}
        />

        {/* Inner dashed lock track */}
        <motion.circle
          cx="90"
          cy="90"
          r="42"
          fill="none"
          stroke={meta.inner}
          strokeWidth={size === "sm" ? 2.5 : 1.5}
          strokeDasharray="10 6"
          style={{ transformOrigin: "90px 90px" }}
          animate={{
            rotate: reduced ? 0 : isOpen ? -45 : isSigning ? 180 : isHeld ? -18 : 0,
            opacity: isOpen ? 0.85 : 0.65,
          }}
          transition={
            isSigning && !reduced
              ? { duration: 1.8, repeat: Infinity, ease: "linear" }
              : { type: "spring", duration: 0.7, bounce: 0.12 }
          }
        />

        {/* Center core */}
        <motion.circle
          cx="90"
          cy="90"
          r={size === "sm" ? 24 : 26}
          fill="#050507"
          stroke={meta.stroke}
          strokeWidth={size === "sm" ? 2 : 1.25}
          animate={{ scale: reduced ? 1 : isOpen ? 1.06 : 1 }}
          transition={{ type: "spring", duration: 0.5, bounce: 0.15 }}
        />

        {size !== "sm" && (
          <text
            x="90"
            y="94"
            textAnchor="middle"
            fill={meta.tone}
            className="font-mono font-semibold"
            style={{ fontSize: size === "md" ? 13 : 12, letterSpacing: "0.04em" }}
          >
            {meta.coreText}
          </text>
        )}

        {/* Unlock light-particle burst */}
        {isOpen && !reduced && size !== "sm" && (
          <g>
            {PARTICLES.map((p, i) => (
              <motion.circle
                key={i}
                cx="90"
                cy="90"
                r={p.r}
                fill={p.color}
                initial={{ opacity: 0.95, transform: "translate3d(0px, 0px, 0px) scale(0.9)" }}
                animate={{
                  opacity: [0.95, 0],
                  transform: `translate3d(${p.x}px, ${p.y}px, 0px) scale(1.25)`,
                }}
                transition={{ duration: 0.65, delay: p.delay, ease: [0.23, 1, 0.32, 1] }}
              />
            ))}
          </g>
        )}
      </svg>
    </div>
  );
}
