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
  const safeNetworkLabel = escapeHtml(formatNetworkLabel(params.network));
  const safeNetwork = escapeHtml(params.network);
  const safeTtlHours = escapeHtml(String(params.ttlHours));
  const safeDomain = escapeHtml(params.payDomain ?? "unconfigured");
  const safeRepoUrl = escapeHtml(GITHUB_REPO_URL);
  const safeSelfHostUrl = escapeHtml(SELF_HOST_GUIDE_URL);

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
      --text: #e8edf5;
      --muted: #8b95a7;
      --accent: #3b82f6;
      --accent-hover: #2563eb;
      --ok-bg: #0d2b1f;
      --ok-fg: #4ade80;
      --ok-border: #1d5b3f;
      --fail-bg: #2e1518;
      --fail-fg: #f87171;
      --fail-border: #5c242b;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: var(--bg);
      color: var(--text);
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      line-height: 1.55;
      padding: 32px 16px 56px;
    }
    .container {
      width: 100%;
      max-width: 820px;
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
      font-size: 13px;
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
      letter-spacing: 0.02em;
      text-transform: none;
      background: rgba(59, 130, 246, 0.14);
      border: 1px solid rgba(59, 130, 246, 0.4);
      color: #93c5fd;
    }
    nav.links {
      display: flex;
      gap: 14px;
      flex-wrap: wrap;
      font-size: 13px;
    }
    nav.links a {
      color: #93c5fd;
      text-decoration: none;
      font-weight: 500;
    }
    nav.links a:hover {
      text-decoration: underline;
    }
    .hero {
      padding: 8px 0 4px;
    }
    h1 {
      margin: 0 0 10px;
      font-size: clamp(28px, 4.5vw, 38px);
      line-height: 1.15;
      letter-spacing: -0.02em;
      font-weight: 750;
    }
    .lead {
      margin: 0;
      font-size: 16px;
      color: var(--muted);
      max-width: 64ch;
    }
    .grid-3 {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
      gap: 14px;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 20px;
      box-shadow: 0 16px 40px rgba(0, 0, 0, 0.35);
    }
    .card h2 {
      margin: 0 0 8px;
      font-size: 15px;
      font-weight: 650;
      color: var(--text);
    }
    .card p {
      margin: 0;
      font-size: 13.5px;
      color: var(--muted);
    }
    .demo-card {
      padding: 24px;
    }
    .demo-header {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      margin-bottom: 16px;
    }
    .demo-header h2 {
      font-size: 20px;
      margin: 0;
    }
    .demo-meta {
      font-size: 12px;
      color: var(--muted);
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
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
      grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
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
      border-radius: 10px;
      padding: 11px 12px;
      color: var(--text);
      font: inherit;
      font-size: 14px;
      outline: none;
      transition: border-color 0.15s ease;
    }
    input:focus, textarea:focus {
      border-color: var(--accent);
    }
    textarea {
      min-height: 110px;
      resize: vertical;
    }
    .hint {
      font-size: 12px;
      color: var(--muted);
    }
    button, .btn-link {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      padding: 12px 18px;
      border-radius: 10px;
      border: 0;
      background: var(--accent);
      color: #fff;
      font-size: 14.5px;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      transition: background 0.15s ease;
    }
    button:hover, .btn-link:hover {
      background: var(--accent-hover);
    }
    button:disabled {
      opacity: 0.6;
      cursor: not-allowed;
    }
    .btn-secondary {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--text);
    }
    .btn-secondary:hover {
      background: rgba(255, 255, 255, 0.05);
    }
    .alert {
      display: none;
      margin-top: 14px;
      padding: 12px 14px;
      border-radius: 10px;
      background: var(--fail-bg);
      border: 1px solid var(--fail-border);
      color: var(--fail-fg);
      font-size: 13.5px;
      word-break: break-word;
    }
    .alert.visible { display: block; }
    .result {
      display: none;
      margin-top: 18px;
      padding: 16px;
      border-radius: 12px;
      background: var(--ok-bg);
      border: 1px solid var(--ok-border);
      gap: 12px;
    }
    .result.visible {
      display: grid;
    }
    .result-title {
      font-size: 14px;
      font-weight: 700;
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
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      word-break: break-all;
    }
    .actions {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
      margin-top: 4px;
    }
    footer {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      flex-wrap: wrap;
      font-size: 12.5px;
      color: var(--muted);
      border-top: 1px solid var(--border);
      padding-top: 16px;
    }
    footer a {
      color: #93c5fd;
      text-decoration: none;
    }
    footer a:hover {
      text-decoration: underline;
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
        <a href="${safeRepoUrl}" target="_blank" rel="noopener noreferrer">GitHub Repo</a>
        <a href="${safeSelfHostUrl}" target="_blank" rel="noopener noreferrer">Self-Host Guide</a>
      </nav>
    </header>

    <section class="hero">
      <h1>Spam-proof email and agent messaging, paid per unknown sender.</h1>
      <p class="lead">
        STAMP quarantines unapproved messages until the sender posts a tiny refundable-style USDC spam bond.
        Test the live Cloudflare Workers quarantine flow below — no email client needed.
      </p>
    </section>

    <section class="grid-3" aria-label="How STAMP works">
      <article class="card">
        <h2>STAMP Protocol</h2>
        <p>
          An open, zero-knowledge messaging protocol for humans and AI agents.
          Known contacts pass directly with end-to-end encryption (<code>ed25519</code> and <code>x25519-aes256gcm</code>).
        </p>
      </article>
      <article class="card">
        <h2>Hold-and-Challenge</h2>
        <p>
          Messages from unknown senders are held in an isolated <strong>Durable Object</strong> quarantine for ${safeTtlHours} hours.
          The gateway replies with a checkout link and auto-purges unpaid messages when the timer expires.
        </p>
      </article>
      <article class="card">
        <h2>EIP-3009 Settlement</h2>
        <p>
          Senders sign an off-chain USDC <code>TransferWithAuthorization</code> (via x402 v2) for ${safeAmount} on ${safeNetworkLabel}.
          No gas is required from the sender; the gateway settles on-chain using the signed authorization.
        </p>
      </article>
    </section>

    <section class="card demo-card" aria-labelledby="demo-heading">
      <div class="demo-header">
        <h2 id="demo-heading">Try the Demo</h2>
        <span class="demo-meta">To: ${safeRecipient} · ${safeAmount} USDC (${safeNetwork})</span>
      </div>
      <p class="hint" style="margin:0 0 16px;">
        Submitting this form creates a real quarantine entry inside <code>QuarantineDO</code> with a ${safeTtlHours}-hour auto-purge TTL.
        Do not enter sensitive secrets or real private data.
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
          <button id="submit-btn" type="submit">Quarantine Demo Message</button>
          <a class="btn-link btn-secondary" href="${safeSelfHostUrl}" target="_blank" rel="noopener noreferrer">Deploy Your Own</a>
        </div>
      </form>

      <div id="error-box" class="alert" role="alert"></div>

      <div id="result-box" class="result" role="status" aria-live="polite">
        <p class="result-title">Message held in STAMP Quarantine</p>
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
        </div>
        <div class="actions">
          <a id="open-checkout-btn" class="btn-link" href="#">Open Checkout Page</a>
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
      const openCheckoutBtn = document.getElementById("open-checkout-btn");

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
        submitBtn.textContent = "Creating Quarantine Entry…";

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

          resEnvelopeId.textContent = envId;
          resPayUrl.textContent = typeof data.pay_url === "string" ? data.pay_url : ("/pay/" + envId);
          resExpiresAt.textContent = data.expires_at
            ? new Date(data.expires_at).toISOString().replace("T", " ").slice(0, 16) + " UTC"
            : "48 hours from now";
          openCheckoutBtn.setAttribute("href", "/pay/" + envId);
          resultBox.className = "result visible";
        } catch (err) {
          showError(err && err.message ? err.message : "Network error submitting demo message.");
        } finally {
          submitBtn.disabled = false;
          submitBtn.textContent = "Quarantine Demo Message";
        }
      });
    })();
  </script>
</body>
</html>`;
}
