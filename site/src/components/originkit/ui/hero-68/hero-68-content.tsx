/* eslint-disable */
// Adapted from Originkit hero-68 for STAMP Protocol (cyan + gold, zero purple/pink, ASD-STE100 copy)
"use client";

import { useEffect, useState } from "react";
import { ArrowRight, ArrowUpRight } from "lucide-react";
import { useReducedMotion } from "motion/react";
import FibreArc from "@/components/originkit/ui/hero-68/fibre-arc";
import PulseLines from "@/components/originkit/ui/hero-68/pulse-lines";
import { StampGate, type GateState } from "@/components/StampGate";

const REPO_URL = "https://github.com/Alajemba-Paul/stamp-core";

// Pure electric cyan -> soft gold ribbon palette (no purple or pink)
const STAMP_FIBRE_COLORS = [
  "#0e7490",
  "#0891b2",
  "#22d3ee",
  "#67e8f9",
  "#f5c542",
  "#eab308",
];

const HERO_CYCLE: { state: GateState; label: string }[] = [
  { state: "checking", label: "Checking sender" },
  { state: "held", label: "Message held. Waiting for $0.05." },
  { state: "signing", label: "Verifying payment" },
  { state: "unlocked", label: "Payment signed. Message released." },
];

export default function StampHero68() {
  const reduced = useReducedMotion();
  const [cycleIdx, setCycleIdx] = useState(1);

  useEffect(() => {
    if (reduced) return;
    const id = window.setInterval(() => {
      setCycleIdx((i) => (i + 1) % HERO_CYCLE.length);
    }, 2600);
    return () => clearInterval(id);
  }, [reduced]);

  const current = HERO_CYCLE[cycleIdx];

  return (
    <section className="hero" aria-label="STAMP Protocol introduction">
      <FibreArc
        background="#050507"
        ink="#eef2f7"
        colors={STAMP_FIBRE_COLORS}
        glow={48}
        style={{ position: "absolute", inset: 0, opacity: 0.72 }}
      />

      <div className="grid" aria-hidden="true">
        <div className="wrap cols">
          {[99, 66, 33].map((speed) => (
            <i key={speed}>
              {!reduced && (
                <PulseLines
                  gap={100000}
                  lineWidth={2}
                  pulseWidth={6}
                  duration={6}
                  speed={speed}
                  backgroundColor="transparent"
                  lineColor="rgba(238, 242, 247, 0.06)"
                  colors={{ paletteCount: 2, color1: "#22d3ee", color2: "#f5c542" }}
                />
              )}
            </i>
          ))}
        </div>
        <span className="hline" style={{ top: "28%" }} />
      </div>

      <header className="nav">
        <div className="wrap nav-inner">
          <a href="#top" className="logo">
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
              <polygon
                points="12,2 21,7 21,17 12,22 3,17 3,7"
                fill="none"
                stroke="#22d3ee"
                strokeWidth="2"
              />
              <circle cx="12" cy="12" r="3" fill="#f5c542" />
            </svg>
            STAMP
          </a>
          <nav className="links" aria-label="Primary navigation">
            <a href="#sandbox">Sandbox</a>
            <a href="#how-it-works">How it works</a>
            <a href="#why-stamp">Why STAMP</a>
            <a href="#self-host">Self-host</a>
          </nav>
          <a
            href={REPO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-sm"
          >
            View protocol
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        </div>
      </header>

      <div className="content">
        <div className="wrap hero-top">
          <div>
            <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#1c222d] bg-[#050507]/80 px-3 py-1 font-mono text-[11.5px] tracking-[0.06em] text-cyan uppercase">
              <span className="inline-block h-1.5 w-1.5 rounded-full bg-cyan" />
              STAMP v1.0 · Open source
            </p>
            <h1 className="headline">
              Free spam to agents
              <br />
              ends at this gate.
            </h1>
          </div>

          <div className="flex flex-col items-center justify-center">
            <StampGate state={current.state} size="lg" label={current.label} />
            <p
              className={`mt-4 font-mono text-[12px] tabular-nums ${
                current.state === "held"
                  ? "text-gold"
                  : current.state === "unlocked"
                    ? "text-ok"
                    : "text-muted"
              }`}
            >
              {current.label}
            </p>
          </div>
        </div>

        <div className="cta-row">
          <div className="wrap cta-inner">
            <a href="#sandbox" className="btn btn-lg">
              Try the live sandbox
              <ArrowRight className="h-4 w-4" />
            </a>
            <p className="lede">
              Unknown senders must pay $0.05 before their message is delivered.
              Messages stay encrypted, and your own agents talk for free.
            </p>
            <a
              href="#self-host"
              className="inline-flex items-center gap-1.5 text-[14px] font-medium text-ink/85 hover:text-cyan"
            >
              Self-host STAMP
              <ArrowRight className="h-3.5 w-3.5" />
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}
