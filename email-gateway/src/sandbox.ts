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
  const safeAmount = escapeHtml(formatUsdcDollars(params.amountAtomic));
  const safeAmountAtomic = escapeHtml(params.amountAtomic);
  const safeNetworkLabel = escapeHtml(formatNetworkLabel(params.network));
  const safeNetwork = escapeHtml(params.network);
  const safeTtlHours = escapeHtml(String(params.ttlHours));
  const safeDomain = escapeHtml(params.payDomain ?? "unconfigured");
  const safeRepoUrl = escapeHtml(GITHUB_REPO_URL);
  const safeSelfHostUrl = escapeHtml(SELF_HOST_GUIDE_URL);

  const flowConfigJson = JSON.stringify({
    amountDisplay: formatUsdcDollars(params.amountAtomic),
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
  <title>STAMP Protocol — Hosted Sandbox</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b0d10;
      --card: #12161c;
      --surface: #0e1217;
      --border: #232a35;
      --border-subtle: #1b212b;
      --text: #e8edf5;
      --muted: #8b95a7;
      --accent: #3b82f6;
      --accent-hover: #2563eb;
      --accent-soft: rgba(59, 130, 246, 0.14);
      --accent-border: rgba(59, 130, 246, 0.4);
      --ok-bg: #0d2b1f;
      --ok-fg: #4ade80;
      --ok-border: #1d5b3f;
      --warn-bg: #2b220d;
      --warn-fg: #fbbf24;
      --warn-border: rgba(251, 191, 36, 0.35);
      --fail-bg: #2e1518;
      --fail-fg: #f87171;
      --fail-border: #5c242b;
      --radius-lg: 16px;
      --radius-md: 12px;
      --radius-sm: 8px;
      --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
      --dur-fast: 150ms;
      --dur-state: 220ms;
      --dur-travel: 420ms;
      --font-sans: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      line-height: 1.5;
      padding: 32px 16px 56px;
    }
    .container {
      width: 100%;
      max-width: 860px;
      margin: 0 auto;
      display: grid;
      gap: 24px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 10px;
      font-size: 12px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
      font-weight: 700;
    }
    .pill {
      padding: 3px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      letter-spacing: 0.01em;
      text-transform: none;
      background: var(--accent-soft);
      border: 1px solid var(--accent-border);
      color: #93c5fd;
    }
    nav.links {
      display: flex;
      gap: 16px;
      flex-wrap: wrap;
      font-size: 13px;
    }
    nav.links a {
      color: #93c5fd;
      text-decoration: none;
      font-weight: 500;
      min-height: 36px;
      display: inline-flex;
      align-items: center;
    }
    nav.links a:hover { text-decoration: underline; }
    .hero {
      padding: 4px 0 0;
    }
    h1 {
      margin: 0 0 10px;
      font-size: clamp(28px, 4.5vw, 38px);
      line-height: 1.14;
      letter-spacing: -0.025em;
      font-weight: 700;
    }
    .lead {
      margin: 0;
      font-size: 15.5px;
      color: var(--muted);
      max-width: 62ch;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      padding: 24px;
    }
    /* Interactive Flow Section */
    .flow-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 16px;
    }
    .flow-title {
      margin: 0;
      font-size: 16px;
      font-weight: 650;
      letter-spacing: -0.01em;
    }
    .segmented {
      position: relative;
      display: inline-grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      padding: 4px;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      width: 100%;
      max-width: 460px;
    }
    .seg-indicator {
      position: absolute;
      top: 4px;
      left: 4px;
      width: calc((100% - 8px) / 3);
      height: calc(100% - 8px);
      border-radius: var(--radius-sm);
      background: var(--card);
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
      border-radius: var(--radius-sm);
      transition: color var(--dur-fast) var(--ease-out);
    }
    .seg-btn:hover { color: var(--text); }
    .seg-btn[aria-selected="true"] { color: var(--text); }
    .seg-btn:focus-visible,
    .play-btn:focus-visible,
    .step-pill:focus-visible {
      outline: 2px solid var(--accent);
      outline-offset: 2px;
    }
    .play-btn {
      height: 36px;
      min-width: 132px;
      padding: 0 14px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      border-radius: var(--radius-sm);
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--text);
      font-family: var(--font-sans);
      font-size: 12.5px;
      font-weight: 600;
      cursor: pointer;
      transition: border-color var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out);
    }
    .play-btn:hover {
      border-color: #364152;
      background: #161b23;
    }
    /* Flow Stage (flat hairline layout — no nested cards) */
    .stage-wrap {
      border-top: 1px solid var(--border-subtle);
      border-bottom: 1px solid var(--border-subtle);
      padding: 20px 0 16px;
      overflow-x: auto;
      -webkit-overflow-scrolling: touch;
    }
    .stage-svg {
      display: block;
      width: 100%;
      min-width: 620px;
      height: auto;
    }
    .svg-label {
      font-family: var(--font-sans);
      font-size: 11px;
      font-weight: 600;
      fill: var(--muted);
      letter-spacing: 0.04em;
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
      font-size: 11px;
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
      fill: #0e1217;
      stroke: #232a35;
      stroke-width: 1.5;
      transition: stroke var(--dur-state) var(--ease-out), fill var(--dur-state) var(--ease-out);
    }
    .flow-root[data-stage="1"] .gate-rect {
      stroke: rgba(251, 191, 36, 0.55);
      fill: #151410;
    }
    .flow-root[data-stage="2"] .gate-rect {
      stroke: rgba(59, 130, 246, 0.6);
      fill: #10151f;
    }
    .flow-root[data-stage="3"] .gate-rect {
      stroke: #1d5b3f;
      fill: #0d1914;
    }
    .gate-badge-bg {
      fill: #1a202a;
      stroke: #2b3444;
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
    .flow-root[data-stage="1"] .gate-badge-bg {
      fill: #2b220d;
      stroke: rgba(251, 191, 36, 0.45);
    }
    .flow-root[data-stage="1"] .gate-badge-text { fill: #fbbf24; }
    .flow-root[data-stage="2"] .gate-badge-bg {
      fill: rgba(59, 130, 246, 0.14);
      stroke: rgba(59, 130, 246, 0.45);
    }
    .flow-root[data-stage="2"] .gate-badge-text { fill: #93c5fd; }
    .flow-root[data-stage="3"] .gate-badge-bg {
      fill: #0d2b1f;
      stroke: #1d5b3f;
    }
    .flow-root[data-stage="3"] .gate-badge-text { fill: #4ade80; }
    /* Primary Envelope Packet — transform + opacity only */
    #msg-packet {
      transform: translate3d(0px, 0px, 0px);
      opacity: 1;
      transition: transform var(--dur-travel) var(--ease-out), opacity var(--dur-state) var(--ease-out);
      will-change: transform, opacity;
    }
    .flow-root[data-stage="0"] #msg-packet { transform: translate3d(172px, 0px, 0px); opacity: 1; }
    .flow-root[data-stage="1"] #msg-packet { transform: translate3d(262px, 0px, 0px); opacity: 1; }
    .flow-root[data-stage="2"] #msg-packet { transform: translate3d(342px, 0px, 0px); opacity: 0.92; }
    .flow-root[data-stage="3"] #msg-packet { transform: translate3d(520px, 0px, 0px); opacity: 1; }
    /* Cross-Harness Context Handoff Packet — moves only after paywall clears */
    #ctx-packet {
      transform: translate3d(88px, 0px, 0px);
      opacity: 0.35;
      transition: transform 520ms var(--ease-out), opacity var(--dur-state) var(--ease-out);
      will-change: transform, opacity;
    }
    .flow-root[data-stage="0"] #ctx-packet { transform: translate3d(88px, 0px, 0px); opacity: 0.35; }
    .flow-root[data-stage="1"] #ctx-packet { transform: translate3d(88px, 0px, 0px); opacity: 0.35; }
    .flow-root[data-stage="2"] #ctx-packet { transform: translate3d(120px, 0px, 0px); opacity: 0.65; }
    .flow-root[data-stage="3"] #ctx-packet { transform: translate3d(500px, 0px, 0px); opacity: 1; }
    #ctx-track-active {
      transform-origin: 100px 218px;
      transform: scaleX(0);
      transition: transform 520ms var(--ease-out);
    }
    .flow-root[data-stage="2"] #ctx-track-active { transform: scaleX(0.18); }
    .flow-root[data-stage="3"] #ctx-track-active { transform: scaleX(1); }
    /* Compact Payload Inspector + Step Caption */
    .inspector-bar {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 16px;
      align-items: start;
      padding: 14px 0 12px;
      border-bottom: 1px solid var(--border-subtle);
    }
    .caption-line {
      margin: 0;
      font-size: 13.5px;
      color: var(--text);
      min-height: 22px;
    }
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
      gap: 6px;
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
    .flow-root[data-stage="1"] .state-tag {
      background: var(--warn-bg);
      color: var(--warn-fg);
      border-color: var(--warn-border);
    }
    .flow-root[data-stage="2"] .state-tag {
      background: var(--accent-soft);
      color: #93c5fd;
      border-color: var(--accent-border);
    }
    .flow-root[data-stage="3"] .state-tag {
      background: var(--ok-bg);
      color: var(--ok-fg);
      border-color: var(--ok-border);
    }
    /* Step Pills */
    .steps-row {
      display: grid;
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: 8px;
      padding-top: 14px;
    }
    .step-pill {
      height: 40px;
      padding: 0 12px;
      border-radius: var(--radius-sm);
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
      justify-content: flex-start;
      transition: border-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out);
    }
    .step-pill:hover {
      color: var(--text);
      border-color: #364152;
    }
    .step-pill[aria-pressed="true"] {
      color: var(--text);
      border-color: var(--accent-border);
      background: var(--accent-soft);
    }
    .step-num {
      font-family: var(--font-mono);
      font-size: 11px;
      opacity: 0.8;
    }
    /* 3-Column Plain-English Facts (flat hairline, not nested cards) */
    .facts-grid {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 20px;
      padding: 4px 0;
    }
    .fact h2 {
      margin: 0 0 6px;
      font-size: 14px;
      font-weight: 650;
      color: var(--text);
    }
    .fact p {
      margin: 0;
      font-size: 13px;
      color: var(--muted);
    }
    .demo-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 12px;
    }
    .demo-header h2 {
      font-size: 18px;
      margin: 0;
      font-weight: 650;
    }
    .demo-meta {
      font-size: 12px;
      color: var(--muted);
      font-family: var(--font-mono);
      font-variant-numeric: tabular-nums;
    }
    form {
      display: grid;
      gap: 14px;
    }
    .field {
      display: grid;
      gap: 6px;
    }
    .row-2 {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 14px;
    }
    label {
      font-size: 13px;
      font-weight: 600;
      color: var(--text);
    }
    input, textarea {
      width: 100%;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: var(--radius-sm);
      padding: 10px 12px;
      color: var(--text);
      font: inherit;
      font-size: 14px;
      outline: none;
      transition: border-color var(--dur-fast) var(--ease-out);
    }
    input:focus, textarea:focus { border-color: var(--accent); }
    textarea {
      min-height: 104px;
      resize: vertical;
    }
    .hint {
      font-size: 12.5px;
      color: var(--muted);
    }
    .btn-primary, .btn-link {
      height: 42px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 0 18px;
      border-radius: var(--radius-sm);
      border: 0;
      background: var(--accent);
      color: #fff;
      font-family: var(--font-sans);
      font-size: 14px;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      transition: background var(--dur-fast) var(--ease-out);
    }
    .btn-primary:hover, .btn-link:hover { background: var(--accent-hover); }
    .btn-primary:disabled { opacity: 0.6; cursor: not-allowed; }
    .btn-secondary {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--text);
    }
    .btn-secondary:hover { background: rgba(255, 255, 255, 0.04); }
    .alert {
      display: none;
      margin-top: 14px;
      padding: 12px 14px;
      border-radius: var(--radius-sm);
      background: var(--fail-bg);
      border: 1px solid var(--fail-border);
      color: var(--fail-fg);
      font-size: 13px;
      word-break: break-word;
    }
    .alert.visible { display: block; }
    .status-rail {
      display: flex;
      align-items: center;
      gap: 8px;
      padding-bottom: 10px;
      border-bottom: 1px solid rgba(74, 222, 128, 0.22);
      font-family: var(--font-mono);
      font-size: 11.5px;
      font-weight: 600;
      font-variant-numeric: tabular-nums;
    }
    .rail-step {
      color: var(--ok-fg);
    }
    .rail-step-held {
      color: var(--warn-fg);
    }
    .rail-sep {
      color: var(--muted);
    }
    .result {
      display: none;
      margin-top: 16px;
      padding: 16px;
      border-radius: var(--radius-md);
      background: var(--ok-bg);
      border: 1px solid var(--ok-border);
      gap: 12px;
      opacity: 0;
      transform: translateY(4px);
      transition: opacity var(--dur-state) var(--ease-out), transform var(--dur-state) var(--ease-out);
    }
    .result.visible {
      display: grid;
      opacity: 1;
      transform: translateY(0);
    }
    .result-title {
      font-size: 14px;
      font-weight: 650;
      color: var(--ok-fg);
      margin: 0;
    }
    .kv {
      display: grid;
      gap: 6px;
      font-size: 13px;
    }
    .kv-row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .kv-label { color: var(--muted); }
    .mono {
      font-family: var(--font-mono);
      font-size: 12px;
      word-break: break-all;
      font-variant-numeric: tabular-nums;
    }
    .actions {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      margin-top: 4px;
    }
    .specs-section {
      border-top: 1px solid var(--border);
      padding-top: 20px;
      display: grid;
      gap: 16px;
    }
    .specs-head {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
    }
    .specs-head h2 {
      margin: 0;
      font-size: 15px;
      font-weight: 650;
    }
    .specs-list {
      display: grid;
      grid-template-columns: repeat(5, minmax(0, 1fr));
      gap: 12px;
      padding: 12px 0;
      border-top: 1px solid var(--border-subtle);
      border-bottom: 1px solid var(--border-subtle);
    }
    .spec-item {
      display: grid;
      gap: 2px;
    }
    .spec-label {
      font-size: 11px;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      color: var(--muted);
      font-weight: 600;
    }
    .spec-val {
      font-family: var(--font-mono);
      font-size: 12px;
      color: var(--text);
      font-variant-numeric: tabular-nums;
    }
    .deploy-grid {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 16px;
      font-size: 13px;
      color: var(--muted);
    }
    .deploy-grid strong {
      color: var(--text);
      display: block;
      margin-bottom: 2px;
    }
    .deploy-grid code {
      font-family: var(--font-mono);
      font-size: 11.5px;
      color: var(--text);
    }
    footer {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      font-size: 12.5px;
      color: var(--muted);
      border-top: 1px solid var(--border-subtle);
      padding-top: 14px;
    }
    footer a, .specs-head a {
      color: #93c5fd;
      text-decoration: none;
      font-size: 13px;
    }
    footer a:hover, .specs-head a:hover { text-decoration: underline; }
    @media (max-width: 720px) {
      .facts-grid { grid-template-columns: 1fr; gap: 14px; }
      .row-2 { grid-template-columns: 1fr; }
      .steps-row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .inspector-bar { grid-template-columns: 1fr; }
      .specs-list { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .deploy-grid { grid-template-columns: 1fr; }
      .card { padding: 18px; }
    }
    @media (prefers-reduced-motion: reduce) {
      .seg-indicator,
      .seg-btn,
      .play-btn,
      .gate-rect,
      .gate-badge-bg,
      .gate-badge-text,
      #msg-packet,
      #ctx-packet,
      #ctx-track-active,
      .state-tag,
      .step-pill,
      .result {
        transition: none !important;
      }
    }
  </style>
</head>
<body>
  <main class="container">
    <header class="topbar">
      <div class="brand">
        <span>STAMP Protocol v1.0</span>
        <span class="pill">${safeNetworkLabel} Sandbox</span>
      </div>
      <nav class="links" aria-label="Project links">
        <a href="#how-it-works">How it works</a>
        <a href="#self-host">Self-host</a>
        <a href="${safeRepoUrl}" target="_blank" rel="noopener noreferrer">GitHub</a>
      </nav>
    </header>

    <section class="hero">
      <h1>Spam-proof email and agent messaging, paid per unknown sender.</h1>
      <p class="lead">
        STAMP holds unapproved messages until the sender signs a ${safeAmount} USDC authorization on ${safeNetworkLabel}.
        Inspect all three flows below or quarantine a real test message in the sandbox.
      </p>
    </section>

    <section id="how-it-works" class="card flow-root" data-mode="agent-agent" data-stage="0" aria-labelledby="flow-heading">
      <div class="flow-header">
        <h2 id="flow-heading" class="flow-title">How STAMP routes messages</h2>
        <button id="flow-play-btn" class="play-btn" type="button" aria-pressed="true">Pause simulation</button>
      </div>

      <div class="segmented" role="tablist" aria-label="Interaction mode">
        <span id="seg-indicator" class="seg-indicator" aria-hidden="true"></span>
        <button class="seg-btn" type="button" role="tab" data-mode="agent-agent" aria-selected="true">Agent → Agent</button>
        <button class="seg-btn" type="button" role="tab" data-mode="agent-human" aria-selected="false">Agent → Human</button>
        <button class="seg-btn" type="button" role="tab" data-mode="human-agent" aria-selected="false">Human → Agent</button>
      </div>

      <div class="stage-wrap">
        <svg class="stage-svg" viewBox="0 0 780 270" role="img" aria-label="STAMP message flow and cross-harness context handoff diagram">
          <!-- Track 1: Primary Message Path -->
          <text x="20" y="24" class="svg-label">Message Path</text>
          <line x1="176" y1="88" x2="294" y2="88" stroke="#2a3342" stroke-width="2" />
          <line x1="486" y1="88" x2="604" y2="88" stroke="#2a3342" stroke-width="2" />
          <polygon points="292,83 302,88 292,93" fill="#364152" />
          <polygon points="602,83 612,88 602,93" fill="#364152" />

          <!-- Left Node: Sender -->
          <rect x="20" y="44" width="156" height="88" rx="12" fill="#0e1217" stroke="#232a35" stroke-width="1.5" />
          <text x="36" y="68" class="svg-label">Sender</text>
          <text id="svg-sender-title" x="36" y="92" class="svg-node-title">Agent A · Harness 1</text>
          <text id="svg-sender-sub" x="36" y="112" class="svg-node-sub">POST /v1/send</text>

          <!-- Center Node: STAMP Relay / Quarantine Gate -->
          <rect x="302" y="34" width="176" height="108" rx="12" class="gate-rect" />
          <text x="318" y="57" class="svg-label">Gate</text>
          <text x="318" y="79" class="svg-node-title">STAMP Relay</text>
          <text id="svg-gate-sub" x="318" y="96" class="svg-node-sub">${safeTtlHours}h Hold-and-Challenge</text>
          <rect x="318" y="107" width="144" height="22" rx="11" class="gate-badge-bg" />
          <text id="svg-gate-badge" x="390" y="122" text-anchor="middle" class="gate-badge-text">Dispatching</text>

          <!-- Right Node: Receiver -->
          <rect x="604" y="44" width="156" height="88" rx="12" fill="#0e1217" stroke="#232a35" stroke-width="1.5" />
          <text x="620" y="68" class="svg-label">Receiver</text>
          <text id="svg-receiver-title" x="620" y="92" class="svg-node-title">Agent B · Harness 2</text>
          <text id="svg-receiver-sub" x="620" y="112" class="svg-node-sub">GET /v1/inbox</text>

          <!-- Moving Message Envelope Packet (upper track) -->
          <g id="msg-packet">
            <rect x="0" y="73" width="88" height="30" rx="8" fill="#182233" stroke="#3b82f6" stroke-width="1.5" />
            <text id="svg-msg-label" x="44" y="92" text-anchor="middle" class="svg-mono">STAMP-v1</text>
          </g>

          <!-- Divider -->
          <line x1="20" y1="168" x2="760" y2="168" stroke="#1b212b" stroke-width="1" />

          <!-- Track 2: Cross-Harness Context Handoff Lane -->
          <text x="20" y="192" class="svg-label">Cross-Harness Context Handoff Lane</text>
          <text x="760" y="192" text-anchor="end" class="svg-mono-muted">Moves only after gate clears</text>
          <line x1="100" y1="218" x2="680" y2="218" stroke="#232a35" stroke-width="2" stroke-dasharray="5 5" />
          <line id="ctx-track-active" x1="100" y1="218" x2="680" y2="218" stroke="#4ade80" stroke-width="2" />
          <circle cx="100" cy="218" r="5" fill="#0e1217" stroke="#3b82f6" stroke-width="2" />
          <circle cx="680" cy="218" r="5" fill="#0e1217" stroke="#4ade80" stroke-width="2" />

          <!-- Context Packet (lower track) -->
          <g id="ctx-packet">
            <rect x="0" y="201" width="188" height="52" rx="8" fill="#0e1217" stroke="#2a3342" stroke-width="1.5" />
            <text x="12" y="219" class="svg-mono">envelope_id · thread_ref</text>
            <text x="12" y="234" class="svg-mono-muted">sig_alg: ed25519</text>
            <text x="12" y="246" class="svg-mono-muted">enc_alg: x25519-aes256gcm</text>
          </g>
        </svg>
      </div>

      <div class="inspector-bar">
        <div>
          <p id="flow-caption" class="caption-line">Encrypted envelope leaves Agent A toward STAMP Relay.</p>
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
    </section>

    <section class="facts-grid" aria-label="How STAMP works">
      <div class="fact">
        <h2>Zero-knowledge relay</h2>
        <p>Stores ciphertext and routing metadata only, signed with <code>ed25519</code> and encrypted with <code>x25519-aes256gcm</code>.</p>
      </div>
      <div class="fact">
        <h2>Hold-and-Challenge</h2>
        <p>Unapproved mail stays in an isolated Durable Object (<code>QuarantineDO</code>) for ${safeTtlHours} hours, then auto-purges.</p>
      </div>
      <div class="fact">
        <h2>EIP-3009 settlement</h2>
        <p>Senders sign <code>TransferWithAuthorization</code> via x402 v2 for ${safeAmount} USDC on ${safeNetworkLabel}. Settlement is fail-closed.</p>
      </div>
    </section>

    <section id="demo" class="card" aria-labelledby="demo-heading">
      <div class="demo-header">
        <h2 id="demo-heading">Try the Demo</h2>
        <span class="demo-meta">To: ${safeRecipient} · ${safeAmount} USDC (${safeNetwork})</span>
      </div>
      <p class="hint" style="margin:0 0 16px;">
        Creates a real ${safeTtlHours}-hour quarantine record inside <code>QuarantineDO</code> on ${safeNetworkLabel} testnet.
        It does not send a real email. Do not submit private data or secrets.
      </p>

      <form id="demo-form" novalidate>
        <div class="row-2">
          <div class="field">
            <label for="from-input">Sender email</label>
            <input
              id="from-input"
              name="from"
              type="email"
              maxlength="254"
              placeholder="alice@example.com"
              autocomplete="email"
              required
            />
          </div>
          <div class="field">
            <label for="subject-input">Subject</label>
            <input
              id="subject-input"
              name="subject"
              type="text"
              maxlength="200"
              placeholder="Quick partnership note"
              required
            />
          </div>
        </div>

        <div class="field">
          <label for="body-input">Message</label>
          <textarea
            id="body-input"
            name="body"
            maxlength="4000"
            placeholder="Hi — testing the STAMP Hold-and-Challenge checkout flow."
            required
          ></textarea>
        </div>

        <div class="actions">
          <button id="submit-btn" class="btn-primary" type="submit">Hold test email</button>
        </div>
      </form>

      <div id="error-box" class="alert" role="alert"></div>

      <div id="result-box" class="result" role="status" aria-live="polite">
        <div class="status-rail" aria-label="Quarantine status">
          <span class="rail-step rail-step-held">Held</span>
          <span class="rail-sep" aria-hidden="true">→</span>
          <span class="rail-step">Ready to sign</span>
        </div>
        <p class="result-title">Test email held in QuarantineDO</p>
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
          <a id="open-checkout-btn" class="btn-link" href="#">Open checkout →</a>
          <button id="copy-id-btn" class="btn-primary btn-secondary" type="button">Copy envelope ID</button>
        </div>
      </div>
    </section>

    <section id="self-host" class="specs-section" aria-labelledby="specs-heading">
      <div class="specs-head">
        <h2 id="specs-heading">Protocol specs &amp; self-hosting</h2>
        <a href="${safeSelfHostUrl}" target="_blank" rel="noopener noreferrer">Open self-host guide →</a>
      </div>
      <div class="specs-list">
        <div class="spec-item">
          <span class="spec-label">Protocol</span>
          <span class="spec-val">STAMP/1.0</span>
        </div>
        <div class="spec-item">
          <span class="spec-label">Network</span>
          <span class="spec-val">${safeNetwork}</span>
        </div>
        <div class="spec-item">
          <span class="spec-label">Signature</span>
          <span class="spec-val">ed25519</span>
        </div>
        <div class="spec-item">
          <span class="spec-label">Encryption</span>
          <span class="spec-val">x25519-aes256gcm</span>
        </div>
        <div class="spec-item">
          <span class="spec-label">Hold TTL</span>
          <span class="spec-val">${safeTtlHours}h</span>
        </div>
      </div>
      <div class="deploy-grid">
        <div>
          <strong>Cloudflare Workers (free tier)</strong>
          Deploy <code>stamp-relay</code> and <code>stamp-email-gateway</code> with <code>wrangler deploy</code> and Email Routing.
        </div>
        <div>
          <strong>Docker / Node.js</strong>
          Run both services with SQLite persistence via <code>docker compose up -d --build</code>.
        </div>
      </div>
    </section>

    <footer>
      <span>Hosted gateway domain: <span class="mono">${safeDomain}</span> · ${safeTtlHours}h auto-purge</span>
      <span>
        <a href="${safeRepoUrl}" target="_blank" rel="noopener noreferrer">Source on GitHub</a>
        &nbsp;·&nbsp;
        <a href="${safeSelfHostUrl}" target="_blank" rel="noopener noreferrer">Self-Host Docs</a>
      </span>
    </footer>
  </main>

  <script>
    (function () {
      const cfg = ${flowConfigJson};

      // --- Interactive STAMP Flow Diagram ---
      const flowRoot = document.getElementById("how-it-works");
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

      const reducedMotion =
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;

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
                cfg.amountDisplay + " USDC\\nNetwork: " + cfg.network + " (Base Sepolia)",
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

      // --- Hosted Quarantine Demo Form ---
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
            setTimeout(function () {
              copyIdBtn.textContent = "Copy envelope ID";
            }, 1800);
          } catch (_err) {
            copyIdBtn.textContent = "Copy failed";
            setTimeout(function () {
              copyIdBtn.textContent = "Copy envelope ID";
            }, 1800);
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
