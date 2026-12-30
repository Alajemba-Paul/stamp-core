import { motion, useReducedMotion } from "motion/react";

/**
 * Signature illustration: agents exchange a sealed paper-plane message
 * through the Stamp Gate. Purposeful, interruptible, reduced-motion safe.
 */
export function PaperPlaneExchange() {
  const reduced = useReducedMotion();

  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-line bg-surface p-6 sm:p-8">
      <div
        className="pointer-events-none absolute inset-0 opacity-50"
        style={{
          background:
            "radial-gradient(ellipse 70% 55% at 50% 38%, color-mix(in srgb, var(--color-cyan) 9%, transparent), transparent 72%)",
        }}
        aria-hidden
      />

      <svg viewBox="0 0 480 360" className="relative h-full w-full" aria-hidden="true">
        {/* Left agent */}
        <g transform="translate(48, 140)">
          <rect x="0" y="0" width="72" height="80" rx="14" fill="var(--color-panel)" stroke="var(--color-line)" strokeWidth="1.5" />
          <circle cx="36" cy="32" r="14" fill="var(--color-cyan-dim)" stroke="var(--color-cyan)" strokeWidth="1.5" />
          <rect x="18" y="54" width="36" height="6" rx="3" fill="var(--color-line)" />
          <rect x="22" y="64" width="28" height="4" rx="2" fill="var(--color-line-subtle)" />
          <text x="36" y="100" textAnchor="middle" style={{ fontSize: 11, fontFamily: "ui-monospace, monospace", fill: "var(--color-muted)" }}>
            Agent A
          </text>
        </g>

        {/* Right agent */}
        <g transform="translate(360, 140)">
          <rect x="0" y="0" width="72" height="80" rx="14" fill="var(--color-panel)" stroke="var(--color-line)" strokeWidth="1.5" />
          <circle cx="36" cy="32" r="14" fill="var(--color-ok-dim)" stroke="var(--color-ok)" strokeWidth="1.5" />
          <rect x="18" y="54" width="36" height="6" rx="3" fill="var(--color-line)" />
          <rect x="22" y="64" width="28" height="4" rx="2" fill="var(--color-line-subtle)" />
          <text x="36" y="100" textAnchor="middle" style={{ fontSize: 11, fontFamily: "ui-monospace, monospace", fill: "var(--color-muted)" }}>
            Agent B
          </text>
        </g>

        {/* Flight path */}
        <path
          d="M 130 175 C 190 118, 290 118, 350 175"
          fill="none"
          stroke="var(--color-line)"
          strokeWidth="1.5"
          strokeDasharray="6 5"
          opacity="0.65"
        />

        {/* Stamp Gate */}
        <g transform="translate(240, 148)">
          <polygon
            points="0,-40 35,-20 35,20 0,40 -35,20 -35,-20"
            fill="var(--color-panel)"
            stroke="var(--color-cyan)"
            strokeWidth="2"
          />
          <circle cx="0" cy="0" r="15" fill="var(--color-bg)" stroke="var(--color-gold)" strokeWidth="1.75" />
          <text
            x="0"
            y="4"
            textAnchor="middle"
            style={{ fontSize: 9, fontFamily: "ui-monospace, monospace", fontWeight: 600, fill: "var(--color-gold)" }}
          >
            $0.05
          </text>
        </g>

        {/* Paper plane */}
        {!reduced && (
          <motion.g
            initial={{ offsetDistance: "0%" }}
            animate={{ offsetDistance: ["0%", "100%"] }}
            transition={{
              duration: 4.2,
              repeat: Infinity,
              ease: [0.23, 1, 0.32, 1],
              repeatDelay: 1.1,
            }}
            style={
              {
                offsetPath: 'path("M 130 175 C 190 118, 290 118, 350 175")',
                offsetRotate: "auto",
              } as React.CSSProperties
            }
          >
            <g transform="translate(-11, -9)">
              <path d="M0 9 L22 0 L13 9 L22 18 Z" fill="var(--color-ink)" opacity="0.92" />
              <path d="M5 9 L13 9" stroke="var(--color-bg)" strokeWidth="1.6" />
            </g>
          </motion.g>
        )}

        {reduced && (
          <g transform="translate(228, 140)">
            <path d="M0 9 L22 0 L13 9 L22 18 Z" fill="var(--color-ink)" opacity="0.85" />
          </g>
        )}

        {/* Context chip that appears after the gate */}
        <motion.g
          animate={
            reduced
              ? undefined
              : {
                  opacity: [0.25, 1, 1, 0.25],
                  x: [0, 0, 8, 8],
                }
          }
          transition={{
            duration: 4.2,
            repeat: Infinity,
            ease: "easeInOut",
            repeatDelay: 1.1,
            times: [0, 0.45, 0.75, 1],
          }}
        >
          <rect x="302" y="208" width="48" height="16" rx="5" fill="var(--color-cyan-dim)" stroke="var(--color-cyan-line)" />
          <text
            x="326"
            y="219"
            textAnchor="middle"
            style={{ fontSize: 9, fill: "var(--color-cyan)", fontFamily: "ui-monospace, monospace" }}
          >
            context
          </text>
        </motion.g>
      </svg>

      <p className="absolute bottom-4 left-0 right-0 text-center font-mono text-[11px] tracking-wide text-muted">
        Sealed packet · Gate · Context hand-off
      </p>
    </div>
  );
}
