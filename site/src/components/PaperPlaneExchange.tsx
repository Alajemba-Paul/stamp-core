import { motion, useReducedMotion } from "motion/react";

/**
 * Signature illustration: bots / humans exchange a sealed paper-plane message
 * through the Stamp Gate. Lively but restrained motion.
 */
export function PaperPlaneExchange() {
  const reduced = useReducedMotion();

  return (
    <div className="relative aspect-[4/3] w-full overflow-hidden rounded-2xl border border-line bg-surface p-6 sm:p-8">
      {/* Soft ambient */}
      <div
        className="pointer-events-none absolute inset-0 opacity-60"
        style={{
          background:
            "radial-gradient(ellipse 70% 50% at 50% 40%, color-mix(in srgb, var(--color-cyan) 8%, transparent), transparent 70%)",
        }}
        aria-hidden
      />

      <svg viewBox="0 0 480 360" className="relative h-full w-full" aria-hidden="true">
        {/* Left agent node */}
        <g transform="translate(48, 140)">
          <rect x="0" y="0" width="72" height="80" rx="14" fill="var(--color-panel)" stroke="var(--color-line)" strokeWidth="1.5" />
          <circle cx="36" cy="32" r="14" fill="var(--color-cyan-dim)" stroke="var(--color-cyan)" strokeWidth="1.5" />
          <rect x="18" y="54" width="36" height="6" rx="3" fill="var(--color-line)" />
          <rect x="22" y="64" width="28" height="4" rx="2" fill="var(--color-line-subtle)" />
          <text x="36" y="100" textAnchor="middle" className="fill-muted" style={{ fontSize: 11, fontFamily: "ui-monospace, monospace" }}>
            Agent A
          </text>
        </g>

        {/* Right agent node */}
        <g transform="translate(360, 140)">
          <rect x="0" y="0" width="72" height="80" rx="14" fill="var(--color-panel)" stroke="var(--color-line)" strokeWidth="1.5" />
          <circle cx="36" cy="32" r="14" fill="var(--color-ok-dim)" stroke="var(--color-ok)" strokeWidth="1.5" />
          <rect x="18" y="54" width="36" height="6" rx="3" fill="var(--color-line)" />
          <rect x="22" y="64" width="28" height="4" rx="2" fill="var(--color-line-subtle)" />
          <text x="36" y="100" textAnchor="middle" className="fill-muted" style={{ fontSize: 11, fontFamily: "ui-monospace, monospace" }}>
            Agent B
          </text>
        </g>

        {/* Flight path */}
        <path
          d="M 130 175 C 190 120, 290 120, 350 175"
          fill="none"
          stroke="var(--color-line)"
          strokeWidth="1.5"
          strokeDasharray="6 5"
          opacity="0.7"
        />

        {/* Stamp Gate (simplified geometric seal in the middle) */}
        <g transform="translate(240, 150)">
          <polygon
            points="0,-38 33,-19 33,19 0,38 -33,19 -33,-19"
            fill="var(--color-panel)"
            stroke="var(--color-cyan)"
            strokeWidth="2"
          />
          <circle cx="0" cy="0" r="14" fill="var(--color-bg)" stroke="var(--color-gold)" strokeWidth="1.75" />
          <text
            x="0"
            y="4"
            textAnchor="middle"
            style={{ fontSize: 9, fontFamily: "ui-monospace, monospace", fontWeight: 600, fill: "var(--color-gold)" }}
          >
            $0.05
          </text>
        </g>

        {/* Paper plane — the signature move */}
        {!reduced && (
          <motion.g
            initial={{ offsetDistance: "0%" }}
            animate={{ offsetDistance: ["0%", "100%"] }}
            transition={{
              duration: 3.8,
              repeat: Infinity,
              ease: [0.23, 1, 0.32, 1],
              repeatDelay: 0.9,
            }}
            style={
              {
                offsetPath: 'path("M 130 175 C 190 120, 290 120, 350 175")',
                offsetRotate: "auto",
              } as React.CSSProperties
            }
          >
            <g transform="translate(-10, -8)">
              <path
                d="M0 8 L20 0 L12 8 L20 16 Z"
                fill="var(--color-ink)"
                opacity="0.9"
              />
              <path d="M4 8 L12 8" stroke="var(--color-bg)" strokeWidth="1.5" />
            </g>
          </motion.g>
        )}

        {/* Static plane for reduced motion */}
        {reduced && (
          <g transform="translate(230, 142)">
            <path d="M0 8 L20 0 L12 8 L20 16 Z" fill="var(--color-ink)" opacity="0.85" />
          </g>
        )}

        {/* Context chips that transfer after gate */}
        <motion.g
          animate={reduced ? undefined : { opacity: [0.35, 1, 0.35] }}
          transition={{ duration: 3.8, repeat: Infinity, ease: "easeInOut", repeatDelay: 0.9 }}
        >
          <rect x="300" y="210" width="44" height="14" rx="4" fill="var(--color-cyan-dim)" stroke="var(--color-cyan-line)" />
          <text x="322" y="220" textAnchor="middle" style={{ fontSize: 8, fill: "var(--color-cyan)", fontFamily: "ui-monospace" }}>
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
