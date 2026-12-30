import { useEffect, useState } from "react";
import { MotionConfig } from "motion/react";
import { Hero } from "@/components/Hero";
import { LiveSandbox } from "@/components/LiveSandbox";
import { ContextHandoff } from "@/components/ContextHandoff";
import { HowItWorks } from "@/components/HowItWorks";
import { ComparisonTable } from "@/components/ComparisonTable";
import { ProtocolStrip } from "@/components/ProtocolStrip";
import { playTap } from "@/lib/ruido";

function ThemeToggle() {
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const stored = localStorage.getItem("stamp-theme");
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    const shouldDark = stored === "dark" || (!stored && prefersDark);
    setDark(shouldDark);
    document.documentElement.classList.toggle("dark", shouldDark);
  }, []);

  function toggle() {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    localStorage.setItem("stamp-theme", next ? "dark" : "light");
    playTap();
  }

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
      className="pressable hover-bright fixed right-4 top-4 z-50 inline-flex h-9 items-center gap-2 rounded-full border border-line bg-panel/90 px-3 text-[12.5px] font-medium text-ink backdrop-blur-sm"
      data-ruido
    >
      <span className="font-mono text-[11px] tracking-wide">{dark ? "DARK" : "LIGHT"}</span>
    </button>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <div id="top" className="relative min-h-screen bg-bg text-ink">
        <div className="noise-layer" aria-hidden="true" />
        <ThemeToggle />
        <Hero />
        <main className="relative z-10">
          <LiveSandbox />
          <ContextHandoff />
          <HowItWorks />
          <ComparisonTable />
          <ProtocolStrip />
        </main>
      </div>
    </MotionConfig>
  );
}
