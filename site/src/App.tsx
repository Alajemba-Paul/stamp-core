import { MotionConfig } from "motion/react";
import Hero68 from "@/components/originkit/hero-68";
import ErrandHeroSection from "@/components/originkit/hero-86";
import { LiveSandbox } from "@/components/LiveSandbox";
import { HowItWorks } from "@/components/HowItWorks";
import { ComparisonTable } from "@/components/ComparisonTable";
import { ProtocolStrip } from "@/components/ProtocolStrip";

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <div id="top" className="relative min-h-screen bg-bg text-ink">
        <div className="noise-layer" aria-hidden="true" />
        {/* 1. Hero — Originkit hero-68 adapted with cyan+gold FibreArc & living Stamp Gate */}
        <Hero68 />
        <main className="relative z-10">
          {/* 2. Live Interactive Sandbox — 3 flows, NumberFlow $0.05 bond, real /api/demo form */}
          <LiveSandbox />
          {/* 3. Supporting high-impact interactive showcase — Originkit hero-86 adapted with rolling wordmark */}
          <ErrandHeroSection />
          {/* 4. Four crisp steps with Stamp Gate in each */}
          <HowItWorks />
          {/* 5. Dense comparison vs hosted agent mailboxes */}
          <ComparisonTable />
          {/* 6. Protocol strip, self-host, and sparse footer */}
          <ProtocolStrip />
        </main>
      </div>
    </MotionConfig>
  );
}
