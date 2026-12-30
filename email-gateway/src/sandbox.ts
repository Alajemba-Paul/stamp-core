import { escapeHtml } from "./checkout";

export interface SandboxPageParams {
  payDomain: string | null;
  demoRecipient: string;
  amountAtomic: string;
  network: string;
  ttlHours: number;
}

const GITHUB_REPO_URL = "https://github.com/Alajemba-Paul/stamp-core";
const SELF_HOST_GUIDE_URL =
  "https://github.com/Alajemba-Paul/stamp-core/blob/main/docs/self-host.md";
const MCP_SDK_URL =
  "https://github.com/Alajemba-Paul/stamp-core/tree/main/mcp";
const DEFAULT_USDC_CONTRACT = "0x036CbD53842c5426634e7929541eC2318f3dCF7e";

function formatUsdcDollars(atomicAmount: string): string {
  const num = Number(atomicAmount);
  if (!Number.isFinite(num) || num < 0) return "$0.05";
  return `$${(num / 1_000_000).toFixed(2)}`;
}

function formatNetworkLabel(network: string): string {
  if (network === "eip155:8453") return "Base Mainnet";
  if (network === "eip155:84532") return "Base Sepolia";
  return network;
}

export function renderSandboxHtml(params: SandboxPageParams): string {
  const safeRecipient = escapeHtml(params.demoRecipient);
  const amountDisplay = formatUsdcDollars(params.amountAtomic);
  const safeAmount = escapeHtml(amountDisplay);
  const safeAmountAtomic = escapeHtml(params.amountAtomic);
  const safeNetworkLabel = escapeHtml(formatNetworkLabel(params.network));
  const safeNetwork = escapeHtml(params.network);
  const safeTtlHours = escapeHtml(String(params.ttlHours));
  const safeDomain = escapeHtml(params.payDomain ?? "unconfigured");
  const safeRepoUrl = escapeHtml(GITHUB_REPO_URL);
  const safeSelfHostUrl = escapeHtml(SELF_HOST_GUIDE_URL);
  const safeMcpUrl = escapeHtml(MCP_SDK_URL);

  const flowConfigJson = JSON.stringify({
    amountDisplay,
    amountAtomic: params.amountAtomic,
    network: params.network,
    networkLabel: formatNetworkLabel(params.network),
    ttlHours: params.ttlHours,
    domain: params.payDomain ?? "stamp.alajembapaul.cv",
    demoRecipient: params.demoRecipient,
    usdcContract: DEFAULT_USDC_CONTRACT,
  })
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>STAMP Protocol — Spam-proof messaging for agents</title>
  <meta name="description" content="STAMP holds every unapproved message until the sender signs ${safeAmount} USDC on ${safeNetworkLabel}. Zero-knowledge relay, 48-hour Hold-and-Challenge quarantine, free native peer handoffs." />
  <style>
    :root {
      color-scheme: dark;
      --bg: #050507;
      --surface: #0a0b0f;
      --panel: #0f1218;
      --border: #1c222d;
      --border-subtle: #141922;
      --text: #eef2f7;
      --muted: #8e98aa;
      --cyan: #22d3ee;
      --cyan-hover: #06b6d4;
      --cyan-dim: rgba(34, 211, 238, 0.12);
      --cyan-line: rgba(34, 211, 238, 0.42);
      --gold: #f5c542;
      --gold-dim: rgba(245, 197, 66, 0.12);
      --gold-line: rgba(245, 197, 66, 0.42);
      --ok: #34d399;
      --ok-dim: rgba(52, 211, 153, 0.12);
      --ok-line: rgba(52, 211, 153, 0.38);
      --fail: #f87171;
      --fail-dim: rgba(248, 113, 113, 0.12);
      --fail-line: rgba(248, 113, 113, 0.38);
      --r-sm: 8px;
      --r-md: 12px;
      --r-lg: 16px;
      --r-xl: 24px;
      --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
      --dur-fast: 140ms;
      --dur-state: 220ms;
      --dur-travel: 480ms;
      --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    * { box-sizing: border-box; }
    html { scroll-behavior: smooth; }
    body {
      margin: 0;
      min-height: 100vh;
      background-color: var(--bg);
      background-image:
        radial-gradient(600px 320px at 50% -120px, rgba(34, 211, 238, 0.08), transparent 70%);
      color: var(--text);
      font-family: var(--font-sans);
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }

    .wrap {
      width: 100%;
      max-width: 1040px;
      margin: 0 auto;
      padding: 0 20px;
    }

    /* Top Nav */
    .nav {
      position: sticky;
      top: 0;
      z-index: 40;
      background: rgba(5, 5, 7, 0.88);
      border-bottom: 1px solid var(--border-subtle);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
    }
    .nav-inner {
      height: 60px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 16px;
    }
    .wordmark {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      color: var(--text);
      text-decoration: none;
      font-weight: 700;
      font-size: 13.5px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
    }
    .wordmark-dot {
      width: 10px;
      height: 10px;
      border-radius: 3px;
      border: 1.5px solid var(--cyan);
      transform: rotate(45deg);
      display: inline-block;
    }
    .nav-links {
      display: flex;
      align-items: center;
      gap: 20px;
      font-size: 13px;
    }
    .nav-links a {
      color: var(--muted);
      text-decoration: none;
      font-weight: 500;
      min-height: 36px;
      display: inline-flex;
      align-items: center;
      transition: color var(--dur-fast) var(--ease-out);
    }
    .nav-links a:hover { color: var(--text); }

    /* Hero */
    .hero {
      padding: 56px 0 48px;
      display: grid;
      grid-template-columns: minmax(0, 1.15fr) minmax(0, 0.85fr);
      gap: 40px;
      align-items: center;
    }
    .eyebrow {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      height: 28px;
      padding: 0 12px;
      border-radius: 999px;
      border: 1px solid var(--border);
      background: var(--surface);
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
      margin-bottom: 18px;
      font-variant-numeric: tabular-nums;
    }
    .eyebrow-live {
      width: 6px;
      height: 6px;
      border-radius: 999px;
      background: var(--cyan);
    }
    h1 {
      margin: 0 0 16px;
      font-size: clamp(34px, 5vw, 54px);
      line-height: 1.05;
      letter-spacing: -0.035em;
      font-weight: 700;
    }
    .h1-accent {
      color: var(--gold);
    }
    .hero-sub {
      margin: 0 0 28px;
      font-size: 16px;
      line-height: 1.55;
      color: var(--muted);
      max-width: 52ch;
    }
    .hero-ctas {
      display: flex;
      align-items: center;
      gap: 12px;
      flex-wrap: wrap;
    }
    .btn {
      height: 44px;
      padding: 0 20px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      border-radius: var(--r-sm);
      font-family: var(--font-sans);
      font-size: 14px;
      font-weight: 600;
      text-decoration: none;
      cursor: pointer;
      border: 1px solid transparent;
      transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out), transform var(--dur-fast) var(--ease-out);
      white-space: nowrap;
    }
    .btn:active { transform: translateY(1px); }
    .btn:focus-visible {
      outline: 2px solid var(--cyan);
      outline-offset: 2px;
    }
    .btn-primary {
      background: var(--cyan);
      color: #041016;
    }
    .btn-primary:hover { background: var(--cyan-hover); }
    .btn-primary:disabled { opacity: 0.6; cursor: not-allowed; }
    .btn-outline {
      background: var(--surface);
      border-color: var(--border);
      color: var(--text);
    }
    .btn-outline:hover { border-color: #2f3a4d; }
    .btn-text {
      height: 44px;
      padding: 0 8px;
      color: var(--muted);
      font-size: 13.5px;
      font-weight: 500;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
    }
    .btn-text:hover { color: var(--text); }

    /* Hero Stamp Gate Seal */
    .hero-gate-frame {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-xl);
      padding: 20px;
      position: relative;
      overflow: hidden;
    }
    .hero-gate-meta {
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
      margin-bottom: 6px;
      font-variant-numeric: tabular-nums;
    }
    .hero-gate-status {
      padding: 2px 9px;
      border-radius: 999px;
      border: 1px solid var(--gold-line);
      background: var(--gold-dim);
      color: var(--gold);
      font-weight: 600;
      transition: color var(--dur-state) var(--ease-out), border-color var(--dur-state) var(--ease-out), background var(--dur-state) var(--ease-out);
    }
    .hero-gate-frame[data-hero-state="unlocked"] .hero-gate-status {
      border-color: var(--cyan-line);
      background: var(--cyan-dim);
      color: var(--cyan);
    }
    .hero-gate-svg {
      display: block;
      width: 100%;
      height: auto;
    }
    .gate-ring-outer {
      transform-origin: 180px 140px;
      transition: transform 620ms var(--ease-out), stroke var(--dur-state) var(--ease-out);
      animation: gate-breathe 5.4s ease-in-out infinite;
    }
    .gate-ring-inner {
      transform-origin: 180px 140px;
      transition: transform 620ms var(--ease-out), stroke var(--dur-state) var(--ease-out);
    }
    .hero-gate-frame[data-hero-state="held"] .gate-ring-outer {
      stroke: #f5c542;
      transform: rotate(0deg) scale(0.985);
    }
    .hero-gate-frame[data-hero-state="held"] .gate-ring-inner {
      stroke: rgba(245, 197, 66, 0.7);
      transform: rotate(-18deg);
    }
    .hero-gate-frame[data-hero-state="unlocked"] .gate-ring-outer {
      stroke: #22d3ee;
      transform: rotate(45deg) scale(1.03);
    }
    .hero-gate-frame[data-hero-state="unlocked"] .gate-ring-inner {
      stroke: #f5c542;
      transform: rotate(36deg) scale(1.06);
    }
    .hero-packet {
      transition: transform 560ms var(--ease-out), opacity 300ms var(--ease-out);
    }
    .hero-gate-frame[data-hero-state="held"] .hero-packet {
      transform: translate3d(84px, 0, 0);
      opacity: 1;
    }
    .hero-gate-frame[data-hero-state="unlocked"] .hero-packet {
      transform: translate3d(262px, 0, 0);
      opacity: 0.95;
    }
    .burst-dot {
      transform-origin: 180px 140px;
      opacity: 0;
      transform: scale(0.6);
      transition: transform 520ms var(--ease-out), opacity 420ms var(--ease-out);
    }
    .hero-gate-frame[data-hero-state="unlocked"] .burst-dot {
      opacity: 0.9;
      transform: scale(1.25);
    }
    @keyframes gate-breathe {
      0%, 100% { opacity: 0.92; }
      50% { opacity: 1; }
    }
    .hero-gate-foot {
      margin-top: 8px;
      padding-top: 12px;
      border-top: 1px solid var(--border-subtle);
      display: flex;
      justify-content: space-between;
      align-items: center;
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .price-roll {
      color: var(--gold);
      font-weight: 700;
      display: inline-block;
      transition: transform 280ms var(--ease-out), opacity 220ms var(--ease-out);
    }
    .price-roll.tick {
      transform: translateY(-3px);
      opacity: 0.55;
    }

    /* Section Shell */
    section.block {
      padding: 56px 0;
      border-top: 1px solid var(--border-subtle);
    }
    .sec-head {
      display: flex;
      align-items: flex-end;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      margin-bottom: 24px;
    }
    .sec-kicker {
      font-family: var(--font-mono);
      font-size: 11px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--cyan);
      margin: 0 0 6px;
    }
    h2.sec-title {
      margin: 0;
      font-size: clamp(22px, 3vw, 28px);
      letter-spacing: -0.025em;
      font-weight: 700;
    }
    .sec-desc {
      margin: 6px 0 0;
      font-size: 14.5px;
      color: var(--muted);
      max-width: 60ch;
    }

    /* Interactive Flow + Sandbox */
    .panel {
      background: var(--panel);
      border: 1px solid var(--border);
      border-radius: var(--r-lg);
      padding: 24px;
    }
    .flow-controls {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 18px;
    }
    .segmented {
      position: relative;
      display: inline-grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      padding: 4px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-md);
      width: 100%;
      max-width: 460px;
    }
    .seg-indicator {
      position: absolute;
      top: 4px;
      left: 4px;
      width: calc((100% - 8px) / 3);
      height: calc(100% - 8px);
      border-radius: var(--r-sm);
      background: var(--panel);
      border: 1px solid var(--border);
      transform: translateX(0%);
      transition: transform var(--dur-state) var(--ease-out);
      pointer-events: none;
    }
    .seg-btn {
      position: relative;
      z-index: 1;
      height: 36px;
      padding: 0 10px;
      border: 0;
      background: transparent;
      color: var(--muted);
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      white-space: nowrap;
      border-radius: var(--r-sm);
      transition: color var(--dur-fast) var(--ease-out);
    }
    .seg-btn:hover, .seg-btn[aria-selected="true"] { color: var(--text); }
    .seg-btn:focus-visible, .play-btn:focus-visible, .step-pill:focus-visible {
      outline: 2px solid var(--cyan);
      outline-offset: 2px;
    }
    .play-btn {
      height: 36px;
      min-width: 136px;
      padding: 0 14px;
      border-radius: var(--r-sm);
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: border-color var(--dur-fast) var(--ease-out);
    }
    .play-btn:hover { border-color: #2f3a4d; }

    .stage-wrap {
      border-top: 1px solid var(--border-subtle);
      border-bottom: 1px solid var(--border-subtle);
      padding: 20px 0 14px;
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
    }
    .stage-svg {
      display: block;
      width: 100%;
      min-width: 640px;
      height: auto;
    }
    .svg-label {
      font-family: var(--font-sans);
      font-size: 10.5px;
      font-weight: 600;
      fill: var(--muted);
      letter-spacing: 0.05em;
      text-transform: uppercase;
    }
    .svg-node-title {
      font-family: var(--font-sans);
      font-size: 13.5px;
      font-weight: 650;
      fill: var(--text);
    }
    .svg-node-sub {
      font-family: var(--font-mono);
      font-size: 10.5px;
      fill: var(--muted);
    }
    .svg-mono {
      font-family: var(--font-mono);
      font-size: 10.5px;
      fill: var(--text);
    }
    .svg-mono-muted {
      font-family: var(--font-mono);
      font-size: 10px;
      fill: var(--muted);
    }
    .gate-rect {
      fill: #0a0b0f;
      stroke: #1c222d;
      stroke-width: 1.5;
      transition: stroke var(--dur-state) var(--ease-out), fill var(--dur-state) var(--ease-out);
    }
    .flow-root[data-stage="1"] .gate-rect { stroke: rgba(245, 197, 66, 0.65); fill: #12100a; }
    .flow-root[data-stage="2"] .gate-rect { stroke: rgba(34, 211, 238, 0.65); fill: #081217; }
    .flow-root[data-stage="3"] .gate-rect { stroke: rgba(52, 211, 153, 0.6); fill: #081410; }
    .gate-seal-mini {
      transform-origin: 390px 66px;
      transition: transform 520ms var(--ease-out), stroke var(--dur-state) var(--ease-out);
    }
    .flow-root[data-stage="1"] .gate-seal-mini { stroke: #f5c542; transform: rotate(0deg); }
    .flow-root[data-stage="2"] .gate-seal-mini { stroke: #22d3ee; transform: rotate(22deg); }
    .flow-root[data-stage="3"] .gate-seal-mini { stroke: #34d399; transform: rotate(45deg); }
    .gate-badge-bg {
      fill: #12161f;
      stroke: #242c3b;
      stroke-width: 1;
      transition: fill var(--dur-state) var(--ease-out), stroke var(--dur-state) var(--ease-out);
    }
    .gate-badge-text {
      font-family: var(--font-mono);
      font-size: 10.5px;
      font-weight: 600;
      fill: var(--muted);
      transition: fill var(--dur-state) var(--ease-out);
    }
    .flow-root[data-stage="1"] .gate-badge-bg { fill: rgba(245, 197, 66, 0.14); stroke: rgba(245, 197, 66, 0.45); }
    .flow-root[data-stage="1"] .gate-badge-text { fill: #f5c542; }
    .flow-root[data-stage="2"] .gate-badge-bg { fill: rgba(34, 211, 238, 0.14); stroke: rgba(34, 211, 238, 0.45); }
    .flow-root[data-stage="2"] .gate-badge-text { fill: #22d3ee; }
    .flow-root[data-stage="3"] .gate-badge-bg { fill: rgba(52, 211, 153, 0.14); stroke: rgba(52, 211, 153, 0.45); }
    .flow-root[data-stage="3"] .gate-badge-text { fill: #34d399; }

    #msg-packet {
      transform: translate3d(172px, 0, 0);
      opacity: 1;
      transition: transform var(--dur-travel) var(--ease-out), opacity var(--dur-state) var(--ease-out);
      will-change: transform, opacity;
    }
    .flow-root[data-stage="0"] #msg-packet { transform: translate3d(172px, 0, 0); }
    .flow-root[data-stage="1"] #msg-packet { transform: translate3d(258px, 0, 0); }
    .flow-root[data-stage="2"] #msg-packet { transform: translate3d(342px, 0, 0); opacity: 0.92; }
    .flow-root[data-stage="3"] #msg-packet { transform: translate3d(522px, 0, 0); opacity: 1; }

    #ctx-packet {
      transform: translate3d(88px, 0, 0);
      opacity: 0.35;
      transition: transform 540ms var(--ease-out), opacity var(--dur-state) var(--ease-out);
      will-change: transform, opacity;
    }
    .flow-root[data-stage="2"] #ctx-packet { transform: translate3d(128px, 0, 0); opacity: 0.72; }
    .flow-root[data-stage="3"] #ctx-packet { transform: translate3d(500px, 0, 0); opacity: 1; }

    #ctx-track-active {
      transform-origin: 100px 218px;
      transform: scaleX(0);
      transition: transform 540ms var(--ease-out);
    }
    .flow-root[data-stage="2"] #ctx-track-active { transform: scaleX(0.2); }
    .flow-root[data-stage="3"] #ctx-track-active { transform: scaleX(1); }

    .inspector-bar {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 16px;
      align-items: start;
      padding: 14px 0 12px;
      border-bottom: 1px solid var(--border-subtle);
    }
    .caption-line { margin: 0; font-size: 13.5px; color: var(--text); min-height: 22px; }
    .inspector-code {
      margin: 6px 0 0;
      font-family: var(--font-mono);
      font-size: 11.5px;
      line-height: 1.5;
      color: var(--muted);
      white-space: pre-wrap;
      word-break: break-word;
      font-variant-numeric: tabular-nums;
    }
    .state-tag {
      display: inline-flex;
      align-items: center;
      height: 26px;
      padding: 0 10px;
      border-radius: 999px;
      font-family: var(--font-mono);
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--muted);
      font-variant-numeric: tabular-nums;
      transition: background var(--dur-state) var(--ease-out), color var(--dur-state) var(--ease-out), border-color var(--dur-state) var(--ease-out);
    }
    .flow-root[data-stage="1"] .state-tag { background: var(--gold-dim); color: var(--gold); border-color: var(--gold-line); }
    .flow-root[data-stage="2"] .state-tag { background: var(--cyan-dim); color: var(--cyan); border-color: var(--cyan-line); }
    .flow-root[data-stage="3"] .state-tag { background: var(--ok-dim); color: var(--ok); border-color: var(--ok-line); }

    .steps-row {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
      padding-top: 14px;
    }
    .step-pill {
      height: 40px;
      padding: 0 12px;
      border-radius: var(--r-sm);
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--muted);
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      transition: border-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out);
    }
    .step-pill:hover { color: var(--text); border-color: #2f3a4d; }
    .step-pill[aria-pressed="true"] { color: var(--text); border-color: var(--cyan-line); background: var(--cyan-dim); }
    .step-num { font-family: var(--font-mono); font-size: 11px; opacity: 0.78; }

    /* Demo Form (inside sandbox section, separated by hairline — no nested cards) */
    .demo-divider {
      border-top: 1px solid var(--border);
      margin-top: 24px;
      padding-top: 24px;
    }
    .demo-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 8px;
    }
    .demo-header h3 { margin: 0; font-size: 17px; font-weight: 650; }
    .demo-meta { font-family: var(--font-mono); font-size: 12px; color: var(--muted); font-variant-numeric: tabular-nums; }
    .hint { margin: 0 0 16px; font-size: 13px; color: var(--muted); }
    .hint code { font-family: var(--font-mono); font-size: 12px; color: var(--text); }
    form { display: grid; gap: 14px; }
    .row-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; }
    .field { display: grid; gap: 6px; }
    label { font-size: 13px; font-weight: 600; color: var(--text); }
    input, textarea {
      width: 100%;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--r-sm);
      padding: 10px 12px;
      color: var(--text);
      font: inherit;
      font-size: 14px;
      outline: none;
      transition: border-color var(--dur-fast) var(--ease-out);
    }
    input:focus, textarea:focus { border-color: var(--cyan); }
    textarea { min-height: 96px; resize: vertical; }
    .actions { display: flex; gap: 10px; flex-wrap: wrap; align-items: center; }

    .alert {
      display: none;
      margin-top: 14px;
      padding: 12px 14px;
      border-radius: var(--r-sm);
      background: var(--fail-dim);
      border: 1px solid var(--fail-line);
      color: var(--fail);
      font-size: 13px;
      word-break: break-word;
    }
    .alert.visible { display: block; }

    .result {
      display: none;
      margin-top: 16px;
      padding-top: 16px;
      border-top: 1px solid var(--gold-line);
      gap: 12px;
      opacity: 0;
      transform: translateY(4px);
      transition: opacity var(--dur-state) var(--ease-out), transform var(--dur-state) var(--ease-out);
    }
    .result.visible { display: grid; opacity: 1; transform: translateY(0); }
    .status-rail {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .rail-held { color: var(--gold); }
    .rail-next { color: var(--muted); }
    .rail-sep { color: #3a4456; }
    .result-title { margin: 0; font-size: 14px; font-weight: 650; color: var(--text); }
    .kv { display: grid; gap: 6px; font-size: 13px; }
    .kv-row { display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .kv-label { color: var(--muted); }
    .mono { font-family: var(--font-mono); font-size: 12px; word-break: break-all; font-variant-numeric: tabular-nums; }

    /* 4-Step How It Works */
    .how-grid {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 20px;
    }
    .how-item {
      border-top: 1px solid var(--border);
      padding-top: 16px;
      display: grid;
      gap: 8px;
      align-content: start;
    }
    .how-top {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-family: var(--font-mono);
      font-size: 11px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .how-item h3 { margin: 0; font-size: 15px; font-weight: 650; }
    .how-item p { margin: 0; font-size: 13.5px; color: var(--muted); }

    /* Comparison Table */
    .table-wrap {
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
      border-top: 1px solid var(--border);
    }
    table.cmp {
      width: 100%;
      border-collapse: collapse;
      font-size: 13.5px;
      min-width: 560px;
    }
    table.cmp th, table.cmp td {
      text-align: left;
      padding: 14px 12px;
      border-bottom: 1px solid var(--border-subtle);
      vertical-align: top;
    }
    table.cmp th {
      font-family: var(--font-mono);
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      font-weight: 600;
    }
    table.cmp td:first-child { color: var(--text); font-weight: 600; width: 24%; }
    table.cmp td.stamp-col { color: var(--text); }
    table.cmp td.other-col { color: var(--muted); }
    .tag-cyan { color: var(--cyan); font-family: var(--font-mono); font-size: 12px; }
    .tag-gold { color: var(--gold); font-family: var(--font-mono); font-size: 12px; }

    /* Protocol Specs Strip */
    .specs-list {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 16px;
      padding: 18px 0;
      border-top: 1px solid var(--border);
      border-bottom: 1px solid var(--border);
      margin-bottom: 22px;
    }
    .spec-item { display: grid; gap: 3px; }
    .spec-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: var(--muted);
      font-weight: 600;
    }
    .spec-val {
      font-family: var(--font-mono);
      font-size: 12.5px;
      color: var(--text);
      font-variant-numeric: tabular-nums;
    }
    .deploy-row {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 24px;
      font-size: 13.5px;
      color: var(--muted);
    }
    .deploy-row strong { color: var(--text); display: block; margin-bottom: 4px; }
    .deploy-row code { font-family: var(--font-mono); font-size: 12px; color: var(--text); }
    .specs-links {
      display: flex;
      gap: 20px;
      flex-wrap: wrap;
      margin-top: 18px;
      font-size: 13.5px;
    }
    .specs-links a {
      color: var(--cyan);
      text-decoration: none;
      font-weight: 500;
    }
    .specs-links a:hover { text-decoration: underline; }

    /* Footer */
    footer {
      border-top: 1px solid var(--border-subtle);
      padding: 28px 0 44px;
      font-size: 12.5px;
      color: var(--muted);
    }
    .footer-inner {
      display: flex;
      justify-content: space-between;
      gap: 16px;
      flex-wrap: wrap;
      align-items: center;
    }
    .footer-links {
      display: flex;
      gap: 18px;
      flex-wrap: wrap;
    }
    footer a { color: var(--muted); text-decoration: none; }
    footer a:hover { color: var(--text); }

    @media (max-width: 860px) {
      .hero { grid-template-columns: 1fr; padding: 36px 0 32px; gap: 28px; }
      .how-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .specs-list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .deploy-row { grid-template-columns: 1fr; }
    }
    @media (max-width: 640px) {
      .nav-links { gap: 12px; }
      .row-2 { grid-template-columns: 1fr; }
      .steps-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .inspector-bar { grid-template-columns: 1fr; }
      .how-grid { grid-template-columns: 1fr; }
      .panel { padding: 18px; }
    }
    @media (prefers-reduced-motion: reduce) {
      html { scroll-behavior: auto; }
      .gate-ring-outer { animation: none !important; }
      .gate-ring-outer,
      .gate-ring-inner,
      .hero-packet,
      .burst-dot,
      .hero-gate-status,
      .price-roll,
      .seg-indicator,
      .seg-btn,
      .play-btn,
      .gate-rect,
      .gate-seal-mini,
      .gate-badge-bg,
      .gate-badge-text,
      #msg-packet,
      #ctx-packet,
      #ctx-track-active,
      .state-tag,
      .step-pill,
      .result,
      .btn {
        transition: none !important;
      }
    }
  </style>
</head>
<body>
  <header class="nav">
    <div class="wrap nav-inner">
      <a class="wordmark" href="#top">
        <span class="wordmark-dot" aria-hidden="true"></span>
        <span>STAMP</span>
      </a>
      <nav class="nav-links" aria-label="Primary">
        <a href="#sandbox">Sandbox</a>
        <a href="#how-it-works">How it works</a>
        <a href="${safeRepoUrl}" target="_blank" rel="noopener noreferrer">GitHub</a>
      </nav>
    </div>
  </header>

  <main id="top" class="wrap">
    <!-- 1. Hero -->
    <section class="hero" aria-labelledby="hero-title">
      <div>
        <div class="eyebrow">
          <span class="eyebrow-live" aria-hidden="true"></span>
          <span>STAMP/1.0 · ${safeNetworkLabel} (${safeNetwork})</span>
        </div>
        <h1 id="hero-title">
          Spam-proof messaging for agents.<br />
          <span class="h1-accent">Paid by the unknown sender.</span>
        </h1>
        <p class="hero-sub">
          STAMP holds every unapproved message until the sender signs ${safeAmount} USDC on Base.
          Zero-knowledge relay. ${safeTtlHours}-hour quarantine. Native agent handoffs are free.
        </p>
        <div class="hero-ctas">
          <a class="btn btn-primary" href="#sandbox">Try the live sandbox</a>
          <a class="btn btn-outline" href="#self-host">Self-host</a>
          <a class="btn-text" href="${safeRepoUrl}" target="_blank" rel="noopener noreferrer">Read the protocol →</a>
        </div>
      </div>

      <div id="hero-gate" class="hero-gate-frame" data-hero-state="held" aria-label="Animated Stamp Gate seal">
        <div class="hero-gate-meta">
          <span>STAMP GATE · EIP-3009</span>
          <span id="hero-gate-status" class="hero-gate-status">Held · ${safeAmount}</span>
        </div>
        <svg class="hero-gate-svg" viewBox="0 0 360 280" role="img" aria-label="Geometric Stamp Gate portal locking unapproved messages until payment clears">
          <!-- Incoming & outgoing message lane -->
          <line x1="16" y1="140" x2="112" y2="140" stroke="#1c222d" stroke-width="2" />
          <line x1="248" y1="140" x2="344" y2="140" stroke="#1c222d" stroke-width="2" stroke-dasharray="4 4" />
          <polygon points="108,136 116,140 108,144" fill="#2a3342" />
          <polygon points="336,136 344,140 336,144" fill="#22d3ee" />

          <!-- Subtle radial ring behind seal (not a page glow) -->
          <circle cx="180" cy="140" r="88" fill="none" stroke="#141922" stroke-width="1" />
          <!-- Outer Stamp Gate Seal -->
          <polygon
            class="gate-ring-outer"
            points="180,62 248,101 248,179 180,218 112,179 112,101"
            fill="rgba(10,11,15,0.9)"
            stroke="#f5c542"
            stroke-width="2"
          />
          <!-- Inner rotating lock geometry -->
          <circle
            class="gate-ring-inner"
            cx="180" cy="140" r="46"
            fill="none"
            stroke="rgba(245,197,66,0.7)"
            stroke-width="1.5"
            stroke-dasharray="10 6"
          />
          <circle cx="180" cy="140" r="24" fill="#0a0b0f" stroke="#1c222d" stroke-width="1.5" />
          <text id="hero-gate-glyph" x="180" y="144" text-anchor="middle" class="svg-mono" fill="#f5c542">402</text>

          <!-- Geometric unlock burst particles (pure opacity + transform) -->
          <circle class="burst-dot" cx="180" cy="50" r="3" fill="#f5c542" />
          <circle class="burst-dot" cx="258" cy="95" r="2.5" fill="#22d3ee" />
          <circle class="burst-dot" cx="258" cy="185" r="3" fill="#f5c542" />
          <circle class="burst-dot" cx="180" cy="230" r="2.5" fill="#22d3ee" />
          <circle class="burst-dot" cx="102" cy="185" r="2.5" fill="#f5c542" />
          <circle class="burst-dot" cx="102" cy="95" r="3" fill="#22d3ee" />

          <!-- Moving Envelope -->
          <g class="hero-packet">
            <rect x="0" y="126" width="64" height="28" rx="6" fill="#0f1218" stroke="#22d3ee" stroke-width="1.5" />
            <text x="32" y="144" text-anchor="middle" class="svg-mono">ENV</text>
          </g>
        </svg>
        <div class="hero-gate-foot">
          <span>Bond: <span id="hero-price-roll" class="price-roll">${safeAmount}</span> USDC</span>
          <span>peer_handoff: $0.00</span>
        </div>
      </div>
    </section>

    <!-- 2. Live Interactive Sandbox -->
    <section id="sandbox" class="block" aria-labelledby="sandbox-title">
      <div class="sec-head">
        <div>
          <p class="sec-kicker">Interactive Sandbox</p>
          <h2 id="sandbox-title" class="sec-title">Inspect all three flows, then hold a real message</h2>
          <p class="sec-desc">Switch modes to watch the Stamp Gate enforce x402 v2 headers before unlocking the lower context lane.</p>
        </div>
        <button id="flow-play-btn" class="play-btn" type="button" aria-pressed="true">Pause simulation</button>
      </div>

      <div id="stamp-flow" class="panel flow-root" data-mode="agent-agent" data-stage="0">
        <div class="flow-controls">
          <div class="segmented" role="tablist" aria-label="Interaction mode">
            <span id="seg-indicator" class="seg-indicator" aria-hidden="true"></span>
            <button class="seg-btn" type="button" role="tab" data-mode="agent-agent" aria-selected="true">Agent → Agent</button>
            <button class="seg-btn" type="button" role="tab" data-mode="agent-human" aria-selected="false">Agent → Human</button>
            <button class="seg-btn" type="button" role="tab" data-mode="human-agent" aria-selected="false">Human → Agent</button>
          </div>
          <span class="demo-meta">Network: ${safeNetwork} · Bond: ${safeAmount} (${safeAmountAtomic})</span>
        </div>

        <div class="stage-wrap">
          <svg class="stage-svg" viewBox="0 0 780 270" role="img" aria-label="STAMP message flow and cross-harness context handoff diagram">
            <text x="20" y="24" class="svg-label">Message Path</text>
            <line x1="176" y1="88" x2="294" y2="88" stroke="#1c222d" stroke-width="2" />
            <line x1="486" y1="88" x2="604" y2="88" stroke="#1c222d" stroke-width="2" />
            <polygon points="292,83 302,88 292,93" fill="#2f3a4d" />
            <polygon points="602,83 612,88 602,93" fill="#22d3ee" />

            <!-- Sender Node -->
            <rect x="20" y="44" width="156" height="88" rx="12" fill="#0a0b0f" stroke="#1c222d" stroke-width="1.5" />
            <text x="36" y="68" class="svg-label">Sender</text>
            <text id="svg-sender-title" x="36" y="92" class="svg-node-title">Agent A · Harness 1</text>
            <text id="svg-sender-sub" x="36" y="112" class="svg-node-sub">POST /v1/send</text>

            <!-- Center Stamp Gate -->
            <rect x="302" y="30" width="176" height="116" rx="14" class="gate-rect" />
            <polygon class="gate-seal-mini" points="390,46 406,56 406,76 390,86 374,76 374,56" fill="none" stroke="#22d3ee" stroke-width="1.5" />
            <text x="390" y="69" text-anchor="middle" class="svg-mono-muted">SG</text>
            <text id="svg-gate-sub" x="390" y="102" text-anchor="middle" class="svg-node-sub">x402 v2 Header Gate</text>
            <rect x="318" y="112" width="144" height="22" rx="11" class="gate-badge-bg" />
            <text id="svg-gate-badge" x="390" y="127" text-anchor="middle" class="gate-badge-text">Dispatching</text>

            <!-- Receiver Node -->
            <rect x="604" y="44" width="156" height="88" rx="12" fill="#0a0b0f" stroke="#1c222d" stroke-width="1.5" />
            <text x="620" y="68" class="svg-label">Receiver</text>
            <text id="svg-receiver-title" x="620" y="92" class="svg-node-title">Agent B · Harness 2</text>
            <text id="svg-receiver-sub" x="620" y="112" class="svg-node-sub">GET /v1/inbox</text>

            <!-- Upper Moving Envelope -->
            <g id="msg-packet">
              <rect x="0" y="73" width="88" height="30" rx="8" fill="#0f1218" stroke="#22d3ee" stroke-width="1.5" />
              <text id="svg-msg-label" x="44" y="92" text-anchor="middle" class="svg-mono">STAMP-v1</text>
            </g>

            <!-- Divider -->
            <line x1="20" y1="168" x2="760" y2="168" stroke="#141922" stroke-width="1" />

            <!-- Cross-Harness Context Handoff Lane -->
            <text x="20" y="192" class="svg-label">Cross-Harness Context Handoff Lane</text>
            <text x="760" y="192" text-anchor="end" class="svg-mono-muted">Unlocks only after gate clears</text>
            <line x1="100" y1="218" x2="680" y2="218" stroke="#1c222d" stroke-width="2" stroke-dasharray="5 5" />
            <line id="ctx-track-active" x1="100" y1="218" x2="680" y2="218" stroke="#34d399" stroke-width="2" />
            <circle cx="100" cy="218" r="5" fill="#0a0b0f" stroke="#22d3ee" stroke-width="2" />
            <circle cx="680" cy="218" r="5" fill="#0a0b0f" stroke="#34d399" stroke-width="2" />

            <!-- Lower Context Packet -->
            <g id="ctx-packet">
              <rect x="0" y="201" width="192" height="52" rx="8" fill="#0a0b0f" stroke="#232c3b" stroke-width="1.5" />
              <text x="12" y="219" class="svg-mono">envelope_id · thread_ref</text>
              <text x="12" y="234" class="svg-mono-muted">sig_alg: ed25519</text>
              <text x="12" y="246" class="svg-mono-muted">enc_alg: x25519-aes256gcm</text>
            </g>
          </svg>
        </div>

        <div class="inspector-bar">
          <div>
            <p id="flow-caption" class="caption-line">Agent A sends an encrypted envelope to STAMP Relay.</p>
            <pre id="flow-headers" class="inspector-code">POST /v1/send
sig_alg: ed25519 · enc_alg: x25519-aes256gcm
network: ${safeNetwork} · amount: ${safeAmountAtomic} (${safeAmount} USDC)</pre>
          </div>
          <span id="flow-state-tag" class="state-tag">Dispatching</span>
        </div>

        <div class="steps-row" role="group" aria-label="Flow stages">
          <button class="step-pill" type="button" data-stage="0" aria-pressed="true">
            <span class="step-num">01</span><span>Dispatch</span>
          </button>
          <button class="step-pill" type="button" data-stage="1" aria-pressed="false">
            <span class="step-num">02</span><span>Paywall Gate</span>
          </button>
          <button class="step-pill" type="button" data-stage="2" aria-pressed="false">
            <span class="step-num">03</span><span>Verify &amp; Settle</span>
          </button>
          <button class="step-pill" type="button" data-stage="3" aria-pressed="false">
            <span class="step-num">04</span><span>Context Handoff</span>
          </button>
        </div>

        <!-- Real /api/demo Form -->
        <div class="demo-divider">
          <div class="demo-header">
            <h3>Try the Demo</h3>
            <span class="demo-meta">To: ${safeRecipient} · ${safeAmount} USDC (${safeNetwork})</span>
          </div>
          <p class="hint">
            Creates a real ${safeTtlHours}-hour Hold-and-Challenge quarantine record in <code>QuarantineDO</code> on ${safeNetworkLabel} testnet.
            It does not send a real email. Do not submit private data or secrets.
          </p>

          <form id="demo-form" novalidate>
            <div class="row-2">
              <div class="field">
                <label for="from-input">Sender email</label>
                <input id="from-input" name="from" type="email" maxlength="254" placeholder="alice@example.com" autocomplete="email" required />
              </div>
              <div class="field">
                <label for="subject-input">Subject</label>
                <input id="subject-input" name="subject" type="text" maxlength="200" placeholder="Quick partnership note" required />
              </div>
            </div>
            <div class="field">
              <label for="body-input">Message</label>
              <textarea id="body-input" name="body" maxlength="4000" placeholder="Hi — testing the STAMP Hold-and-Challenge checkout flow." required></textarea>
            </div>
            <div class="actions">
              <button id="submit-btn" class="btn btn-primary" type="submit">Hold test email</button>
            </div>
          </form>

          <div id="error-box" class="alert" role="alert"></div>

          <div id="result-box" class="result" role="status" aria-live="polite">
            <div class="status-rail" aria-label="Quarantine status">
              <span class="rail-held">Held</span>
              <span class="rail-sep" aria-hidden="true">→</span>
              <span class="rail-next">Signing</span>
              <span class="rail-sep" aria-hidden="true">→</span>
              <span class="rail-next">Unlocked</span>
              <span class="rail-sep" aria-hidden="true">→</span>
              <span class="rail-next">Delivered</span>
            </div>
            <p class="result-title">Test message held in QuarantineDO — sign ${safeAmount} USDC to release</p>
            <div class="kv">
              <div class="kv-row">
                <span class="kv-label">Envelope ID</span>
                <span id="res-envelope-id" class="mono"></span>
              </div>
              <div class="kv-row">
                <span class="kv-label">Checkout URL</span>
                <span id="res-pay-url" class="mono"></span>
              </div>
              <div class="kv-row">
                <span class="kv-label">Auto-purges</span>
                <span id="res-expires-at" class="mono"></span>
              </div>
              <div class="kv-row">
                <span class="kv-label">Time remaining</span>
                <span id="res-countdown" class="mono">48:00:00</span>
              </div>
            </div>
            <div class="actions">
              <a id="open-checkout-btn" class="btn btn-primary" href="#">Open checkout →</a>
              <button id="copy-id-btn" class="btn btn-outline" type="button">Copy envelope ID</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- 3. How It Works -->
    <section id="how-it-works" class="block" aria-labelledby="how-title">
      <div class="sec-head">
        <div>
          <p class="sec-kicker">Architecture</p>
          <h2 id="how-title" class="sec-title">Four steps from unknown sender to verified inbox</h2>
        </div>
      </div>
      <div class="how-grid">
        <div class="how-item">
          <div class="how-top">
            <span>01</span>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><polygon points="12,3 20,8 20,16 12,21 4,16 4,8" fill="none" stroke="#8e98aa" stroke-width="1.5" /></svg>
          </div>
          <h3>Dispatch</h3>
          <p>Agents post encrypted envelopes via <code>POST /v1/send</code>. Email enters through Cloudflare Email Routing after DKIM/DMARC checks.</p>
        </div>
        <div class="how-item">
          <div class="how-top">
            <span>02</span>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><polygon points="12,3 20,8 20,16 12,21 4,16 4,8" fill="rgba(245,197,66,0.12)" stroke="#f5c542" stroke-width="1.75" /></svg>
          </div>
          <h3>Paywall Gate</h3>
          <p>Unapproved senders receive HTTP 402 (x402 v2) or a ${safeTtlHours}-hour <code>QuarantineDO</code> hold link requiring ${safeAmount} USDC.</p>
        </div>
        <div class="how-item">
          <div class="how-top">
            <span>03</span>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><polygon points="12,3 20,8 20,16 12,21 4,16 4,8" fill="rgba(34,211,238,0.12)" stroke="#22d3ee" stroke-width="1.75" /></svg>
          </div>
          <h3>Verify &amp; Settle</h3>
          <p><code>PaymentLockDO</code> binds the EIP-3009 nonce to <code>action_ref</code>, settles on-chain, and never confirms without a mined receipt.</p>
        </div>
        <div class="how-item">
          <div class="how-top">
            <span>04</span>
            <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><polygon points="12,3 20,8 20,16 12,21 4,16 4,8" fill="rgba(52,211,153,0.12)" stroke="#34d399" stroke-width="1.75" /></svg>
          </div>
          <h3>Context Handoff</h3>
          <p>Encrypted ciphertext and thread references reach the receiver. A signed ACK deletes the hot copy from the relay.</p>
        </div>
      </div>
    </section>

    <!-- 4. Comparison Table -->
    <section id="compare" class="block" aria-labelledby="compare-title">
      <div class="sec-head">
        <div>
          <p class="sec-kicker">Comparison</p>
          <h2 id="compare-title" class="sec-title">Why STAMP beats hosted agent mailboxes</h2>
        </div>
      </div>
      <div class="table-wrap">
        <table class="cmp">
          <thead>
            <tr>
              <th>Property</th>
              <th>STAMP Protocol v1.0</th>
              <th>Hosted Agent Mailboxes</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>Privacy</td>
              <td class="stamp-col"><span class="tag-cyan">Zero-knowledge</span> — stores ciphertext and routing metadata only</td>
              <td class="other-col">Plaintext messages stored on vendor servers</td>
            </tr>
            <tr>
              <td>Spam bonds</td>
              <td class="stamp-col"><span class="tag-gold">${safeAmount} USDC</span> EIP-3009 / x402 authorization settled on-chain</td>
              <td class="other-col">Rate limits, allowlists, or heuristic spam filters</td>
            </tr>
            <tr>
              <td>Peer handoff</td>
              <td class="stamp-col"><span class="tag-cyan">$0.00</span> same-owner <code>peer_handoff</code> lane with Ed25519 signature</td>
              <td class="other-col">Counted against API or per-message quotas</td>
            </tr>
            <tr>
              <td>Ownership</td>
              <td class="stamp-col">MIT open-source; self-host on Cloudflare Workers or Docker</td>
              <td class="other-col">Closed SaaS account and domain lock-in</td>
            </tr>
            <tr>
              <td>Post-quantum readiness</td>
              <td class="stamp-col">Explicit <code>sig_alg</code> and <code>enc_alg</code> fields on every envelope</td>
              <td class="other-col">Fixed legacy SMTP/TLS transport assumptions</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- 5. Protocol Truth & Self-Host -->
    <section id="self-host" class="block" aria-labelledby="specs-title">
      <div class="sec-head">
        <div>
          <p class="sec-kicker">Protocol Truth</p>
          <h2 id="specs-title" class="sec-title">Built to verify, self-host, and inspect</h2>
        </div>
      </div>
      <div class="specs-list">
        <div class="spec-item">
          <span class="spec-label">Protocol</span>
          <span class="spec-val">STAMP/1.0</span>
        </div>
        <div class="spec-item">
          <span class="spec-label">Network</span>
          <span class="spec-val">${safeNetworkLabel} (${safeNetwork})</span>
        </div>
        <div class="spec-item">
          <span class="spec-label">Crypto</span>
          <span class="spec-val">ed25519 + x25519-aes256gcm</span>
        </div>
        <div class="spec-item">
          <span class="spec-label">Quarantine TTL</span>
          <span class="spec-val">${safeTtlHours}h TTL</span>
        </div>
        <div class="spec-item">
          <span class="spec-label">Spam Bond</span>
          <span class="spec-val">${safeAmount} USDC</span>
        </div>
      </div>
      <div class="deploy-row">
        <div>
          <strong>Cloudflare Workers (free tier)</strong>
          Deploy <code>stamp-relay</code> and <code>stamp-email-gateway</code> with <code>wrangler deploy</code>, SQLite Durable Objects, and Email Routing.
        </div>
        <div>
          <strong>Docker / Node.js</strong>
          Run both services locally or on any VPS with SQLite persistence using <code>docker compose up -d --build</code>.
        </div>
      </div>
      <div class="specs-links">
        <a href="${safeRepoUrl}" target="_blank" rel="noopener noreferrer">GitHub repository →</a>
        <a href="${safeSelfHostUrl}" target="_blank" rel="noopener noreferrer">Self-host guide →</a>
        <a href="${safeMcpUrl}" target="_blank" rel="noopener noreferrer">MCP SDK →</a>
      </div>
    </section>
  </main>

  <footer>
    <div class="wrap footer-inner">
      <span>Built for the next phase of agentic communication. · Domain: <span class="mono">${safeDomain}</span></span>
      <div class="footer-links">
        <a href="${safeRepoUrl}" target="_blank" rel="noopener noreferrer">GitHub</a>
        <a href="${safeSelfHostUrl}" target="_blank" rel="noopener noreferrer">Docs</a>
        <span>${safeNetworkLabel}: active</span>
      </div>
    </div>
  </footer>

  <script>
    (function () {
      const cfg = ${flowConfigJson};
      const reducedMotion =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      // --- Hero Stamp Gate Ambient Cycle ---
      const heroGate = document.getElementById("hero-gate");
      const heroStatus = document.getElementById("hero-gate-status");
      const heroGlyph = document.getElementById("hero-gate-glyph");
      const heroPrice = document.getElementById("hero-price-roll");
      if (heroGate && heroStatus && heroGlyph && !reducedMotion) {
        let heroUnlocked = false;
        setInterval(function () {
          heroUnlocked = !heroUnlocked;
          heroGate.setAttribute("data-hero-state", heroUnlocked ? "unlocked" : "held");
          heroStatus.textContent = heroUnlocked ? "Unlocked · Sent" : ("Held · " + cfg.amountDisplay);
          heroGlyph.textContent = heroUnlocked ? "OK" : "402";
          heroGlyph.setAttribute("fill", heroUnlocked ? "#22d3ee" : "#f5c542");
          if (heroPrice) {
            heroPrice.className = "price-roll tick";
            setTimeout(function () {
              heroPrice.className = "price-roll";
            }, 220);
          }
        }, 3200);
      }

      // --- Interactive 3-Mode Flow Stage ---
      const flowRoot = document.getElementById("stamp-flow");
      const segIndicator = document.getElementById("seg-indicator");
      const modeButtons = Array.prototype.slice.call(document.querySelectorAll(".seg-btn"));
      const stageButtons = Array.prototype.slice.call(document.querySelectorAll(".step-pill"));
      const playBtn = document.getElementById("flow-play-btn");

      const svgSenderTitle = document.getElementById("svg-sender-title");
      const svgSenderSub = document.getElementById("svg-sender-sub");
      const svgGateSub = document.getElementById("svg-gate-sub");
      const svgGateBadge = document.getElementById("svg-gate-badge");
      const svgReceiverTitle = document.getElementById("svg-receiver-title");
      const svgReceiverSub = document.getElementById("svg-receiver-sub");
      const svgMsgLabel = document.getElementById("svg-msg-label");
      const flowCaption = document.getElementById("flow-caption");
      const flowHeaders = document.getElementById("flow-headers");
      const flowStateTag = document.getElementById("flow-state-tag");

      const MODES = {
        "agent-agent": {
          index: 0,
          senderTitle: "Agent A · Harness 1",
          senderSub: "POST /v1/send",
          gateSub: "x402 v2 Header Gate",
          receiverTitle: "Agent B · Harness 2",
          receiverSub: "GET /v1/inbox/:handle",
          msgLabel: "STAMP-v1",
          stages: [
            {
              badge: "Dispatching",
              tag: "Dispatching",
              caption: "Agent A sends an encrypted envelope to STAMP Relay.",
              headers:
                "POST /v1/send\\nsig_alg: ed25519 · enc_alg: x25519-aes256gcm\\nnetwork: " +
                cfg.network + " · amount: " + cfg.amountAtomic + " (" + cfg.amountDisplay + " USDC)",
            },
            {
              badge: "Held · 402",
              tag: "Held · 402",
              caption: "Relay returns HTTP 402 with an automated x402 challenge.",
              headers:
                "HTTP 402 Payment Required\\nPAYMENT-REQUIRED: base64(x402 v2, scheme: exact)\\nnonce === 0x + action_ref · no browser checkout",
            },
            {
              badge: "Verifying x402",
              tag: "Verifying x402",
              caption: "Agent A retries with EIP-3009 signature; relay settles on-chain.",
              headers:
                "PAYMENT-SIGNATURE: EIP-3009 TransferWithAuthorization\\nPaymentLockDO: PENDING → CONFIRMED (1-conf receipt)\\nauthorizationState(from, nonce) == true",
            },
            {
              badge: "Released",
              tag: "Released",
              caption: "Agent B reads with signed headers and receives context.",
              headers:
                "PAYMENT-RESPONSE: success (settled tx hash)\\nGET /v1/inbox/:handle (X-Stamp-Signature: ed25519)\\ncontext: envelope_id · thread_ref · enc_alg: x25519-aes256gcm",
            },
          ],
        },
        "agent-human": {
          index: 1,
          senderTitle: "Agent · MCP",
          senderSub: "SMTP / Email",
          gateSub: cfg.ttlHours + "h Hold-and-Challenge",
          receiverTitle: "Human Inbox",
          receiverSub: "GET /pay/:envelope_id",
          msgLabel: "MIME + DMARC",
          stages: [
            {
              badge: "Dispatching",
              tag: "Dispatching",
              caption: "Agent sends email to an unallowlisted human recipient.",
              headers:
                "Inbound SMTP · Authentication-Results: dkim=pass; dmarc=pass\\nTo: " +
                cfg.demoRecipient + " · untrusted X-STAMP-* ignored",
            },
            {
              badge: "Held · " + cfg.ttlHours + "h",
              tag: "Held · " + cfg.ttlHours + "h",
              caption: "QuarantineDO holds the email and sends a checkout link.",
              headers:
                "QuarantineDO: UNPAID_QUARANTINED (auto-purge " + cfg.ttlHours + "h)\\nChallenge: https://" +
                cfg.domain + "/pay/:envelope_id\\nRequired bond: " + cfg.amountDisplay + " USDC (" + cfg.network + ")",
            },
            {
              badge: "Verifying x402",
              tag: "Verifying x402",
              caption: "Sender signs EIP-3009; gateway verifies and settles USDC.",
              headers:
                "POST /pay/:envelope_id/settle\\nPAYMENT-SIGNATURE: EIP-3009 (" + cfg.amountAtomic + " atomic)\\nVerifying contract: " +
                cfg.usdcContract,
            },
            {
              badge: "Released",
              tag: "Released",
              caption: "Payment clears; message and context release to human inbox.",
              headers:
                "PAYMENT-RESPONSE: 200 SETTLED\\nQuarantineDO: hot body cleared after settlement\\ncontext: envelope_id · thread_ref · sig_alg: ed25519",
            },
          ],
        },
        "human-agent": {
          index: 2,
          senderTitle: "Human · Mail",
          senderSub: "Browser / Wallet",
          gateSub: cfg.ttlHours + "h Hold-and-Challenge",
          receiverTitle: "Agent · MCP",
          receiverSub: "POST /v1/ack",
          msgLabel: "External DM",
          stages: [
            {
              badge: "Dispatching",
              tag: "Dispatching",
              caption: "Human emails the agent address or opens the checkout URL.",
              headers:
                "From: alice@example.com → " + cfg.demoRecipient + "\\nGET /pay/:envelope_id (Accept: text/html)\\nDKIM/DMARC checked before quarantine",
            },
            {
              badge: "Held · " + cfg.ttlHours + "h",
              tag: "Held · " + cfg.ttlHours + "h",
              caption: "Paywall prompts the sender wallet for an EIP-3009 bond.",
              headers:
                "HTTP 402 · PAYMENT-REQUIRED: x402 v2\\nEIP-712 TransferWithAuthorization · " +
                cfg.amountDisplay + " USDC\\nNetwork: " + cfg.network + " (" + cfg.networkLabel + ")",
            },
            {
              badge: "Verifying x402",
              tag: "Verifying x402",
              caption: "Wallet signs off-chain; gateway broadcasts and confirms.",
              headers:
                "eth_signTypedData_v4 → POST /pay/:envelope_id/settle\\nRELAY_SERVICE: PaymentLockDO atomic lock\\nReceipt confirmed · authorizationState == true",
            },
            {
              badge: "Released",
              tag: "Released",
              caption: "Agent MCP decrypts context and sends a signed ACK.",
              headers:
                "POST /v1/ack (STAMP-ACK-v1 · sig_alg: ed25519)\\nClient decrypts x25519-aes256gcm locally\\ncontext: envelope_id · thread_ref · hot copy deleted",
            },
          ],
        },
      };

      const STEP_INTERVAL_MS = 2600;
      let currentMode = "agent-agent";
      let currentStage = reducedMotion ? 3 : 0;
      let isPlaying = !reducedMotion;
      let timerId = null;

      function updatePlayButton() {
        playBtn.textContent = isPlaying ? "Pause simulation" : "Play simulation";
        playBtn.setAttribute("aria-pressed", isPlaying ? "true" : "false");
      }

      function renderFlow() {
        const mode = MODES[currentMode];
        const stage = mode.stages[currentStage];
        flowRoot.setAttribute("data-mode", currentMode);
        flowRoot.setAttribute("data-stage", String(currentStage));
        segIndicator.style.transform = "translateX(" + (mode.index * 100) + "%)";
        modeButtons.forEach(function (btn) {
          btn.setAttribute("aria-selected", btn.getAttribute("data-mode") === currentMode ? "true" : "false");
        });
        stageButtons.forEach(function (btn) {
          btn.setAttribute("aria-pressed", Number(btn.getAttribute("data-stage")) === currentStage ? "true" : "false");
        });
        svgSenderTitle.textContent = mode.senderTitle;
        svgSenderSub.textContent = mode.senderSub;
        svgGateSub.textContent = mode.gateSub;
        svgGateBadge.textContent = stage.badge;
        svgReceiverTitle.textContent = mode.receiverTitle;
        svgReceiverSub.textContent = mode.receiverSub;
        svgMsgLabel.textContent = mode.msgLabel;
        flowCaption.textContent = stage.caption;
        flowHeaders.textContent = stage.headers;
        flowStateTag.textContent = stage.tag;
        updatePlayButton();
      }

      function stopTimer() {
        if (timerId !== null) {
          clearInterval(timerId);
          timerId = null;
        }
      }

      function startTimer() {
        stopTimer();
        if (reducedMotion || !isPlaying) return;
        timerId = setInterval(function () {
          currentStage = (currentStage + 1) % 4;
          renderFlow();
        }, STEP_INTERVAL_MS);
      }

      modeButtons.forEach(function (btn) {
        btn.addEventListener("click", function () {
          const nextMode = btn.getAttribute("data-mode");
          if (!nextMode || !MODES[nextMode]) return;
          currentMode = nextMode;
          currentStage = reducedMotion ? 3 : 0;
          renderFlow();
          if (isPlaying) startTimer();
        });
      });

      stageButtons.forEach(function (btn) {
        btn.addEventListener("click", function () {
          const nextStage = Number(btn.getAttribute("data-stage"));
          if (!Number.isFinite(nextStage) || nextStage < 0 || nextStage > 3) return;
          currentStage = nextStage;
          isPlaying = false;
          stopTimer();
          renderFlow();
        });
      });

      playBtn.addEventListener("click", function () {
        if (reducedMotion) return;
        isPlaying = !isPlaying;
        if (isPlaying) {
          renderFlow();
          startTimer();
        } else {
          stopTimer();
          renderFlow();
        }
      });

      renderFlow();
      if (isPlaying) startTimer();

      // --- Real /api/demo Form ---
      const form = document.getElementById("demo-form");
      const fromInput = document.getElementById("from-input");
      const subjectInput = document.getElementById("subject-input");
      const bodyInput = document.getElementById("body-input");
      const submitBtn = document.getElementById("submit-btn");
      const errorBox = document.getElementById("error-box");
      const resultBox = document.getElementById("result-box");
      const resEnvelopeId = document.getElementById("res-envelope-id");
      const resPayUrl = document.getElementById("res-pay-url");
      const resExpiresAt = document.getElementById("res-expires-at");
      const resCountdown = document.getElementById("res-countdown");
      const openCheckoutBtn = document.getElementById("open-checkout-btn");
      const copyIdBtn = document.getElementById("copy-id-btn");
      let currentEnvelopeId = "";
      let countdownTimerId = null;

      function formatRemaining(targetMs) {
        const diffSec = Math.max(0, Math.floor((targetMs - Date.now()) / 1000));
        const hrs = Math.floor(diffSec / 3600);
        const mins = Math.floor((diffSec % 3600) / 60);
        const secs = diffSec % 60;
        const pad = function (n) { return n < 10 ? "0" + n : String(n); };
        return pad(hrs) + ":" + pad(mins) + ":" + pad(secs);
      }

      function startCountdown(targetMs) {
        if (countdownTimerId !== null) {
          clearInterval(countdownTimerId);
          countdownTimerId = null;
        }
        if (!resCountdown) return;
        resCountdown.textContent = formatRemaining(targetMs);
        if (reducedMotion) return;
        countdownTimerId = setInterval(function () {
          resCountdown.textContent = formatRemaining(targetMs);
          if (Date.now() >= targetMs && countdownTimerId !== null) {
            clearInterval(countdownTimerId);
            countdownTimerId = null;
          }
        }, 1000);
      }

      if (copyIdBtn) {
        copyIdBtn.addEventListener("click", async function () {
          if (!currentEnvelopeId) return;
          try {
            if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
              await navigator.clipboard.writeText(currentEnvelopeId);
            }
            copyIdBtn.textContent = "Copied envelope ID";
            setTimeout(function () { copyIdBtn.textContent = "Copy envelope ID"; }, 1800);
          } catch (_err) {
            copyIdBtn.textContent = "Copy failed";
            setTimeout(function () { copyIdBtn.textContent = "Copy envelope ID"; }, 1800);
          }
        });
      }

      function showError(msg) {
        errorBox.textContent = msg;
        errorBox.className = "alert visible";
        resultBox.className = "result";
      }

      function clearError() {
        errorBox.textContent = "";
        errorBox.className = "alert";
      }

      form.addEventListener("submit", async function (ev) {
        ev.preventDefault();
        clearError();

        const from = fromInput.value.trim();
        const subject = subjectInput.value.trim();
        const body = bodyInput.value.trim();

        if (!from || !from.includes("@") || /[\\r\\n]/.test(from)) {
          showError("Enter a valid sender email address.");
          return;
        }
        if (!subject) {
          showError("Enter a subject line.");
          return;
        }
        if (!body) {
          showError("Enter a message body.");
          return;
        }

        submitBtn.disabled = true;
        submitBtn.textContent = "Holding test email…";

        try {
          const resp = await fetch("/api/demo", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ from, subject, body }),
          });
          const data = await resp.json().catch(function () { return {}; });
          if (!resp.ok || !data || !data.ok) {
            showError(data.message || data.error || ("Request failed (HTTP " + resp.status + ")."));
            return;
          }

          const envId = typeof data.envelope_id === "string" ? data.envelope_id : "";
          if (!/^[0-9a-f]{64}$/.test(envId)) {
            showError("Server returned an invalid envelope ID.");
            return;
          }

          currentEnvelopeId = envId;
          resEnvelopeId.textContent = envId;
          resPayUrl.textContent = typeof data.pay_url === "string" ? data.pay_url : ("/pay/" + envId);
          const expiresMs = typeof data.expires_at === "number"
            ? data.expires_at
            : (Date.now() + cfg.ttlHours * 3600 * 1000);
          resExpiresAt.textContent = new Date(expiresMs).toISOString().replace("T", " ").slice(0, 16) + " UTC";
          startCountdown(expiresMs);
          openCheckoutBtn.setAttribute("href", "/pay/" + envId);
          resultBox.className = "result visible";
        } catch (err) {
          showError(err && err.message ? err.message : "Network error submitting demo message.");
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Hold test email";
        }
      });
    })();
  </script>
</body>
</html>`;
}
