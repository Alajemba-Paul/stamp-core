import {
  EIP3009_DOMAIN_NAME,
  EIP3009_DOMAIN_VERSION,
} from "../../relay/src/eip3009";

export function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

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

function chainIdForNetwork(network: string): number {
  return network === "eip155:8453" ? 8453 : 84532;
}

function chainConfigForNetwork(network: string) {
  if (network === "eip155:8453") {
    return {
      chainId: 8453,
      chainIdHex: "0x2105",
      chainName: "Base",
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: ["https://mainnet.base.org"],
      blockExplorerUrls: ["https://basescan.org"],
    };
  }
  return {
    chainId: 84532,
    chainIdHex: "0x14a34",
    chainName: "Base Sepolia",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://sepolia.base.org"],
    blockExplorerUrls: ["https://sepolia.basescan.org"],
  };
}

export interface CheckoutPageParams {
  envelopeId: string;
  sender: string;
  subject: string | null;
  status: "UNPAID_QUARANTINED" | "SETTLED";
  amountAtomic: string;
  network: string;
  asset: string;
  payTo: string;
  dkimPass: boolean;
  dmarcPass: boolean;
  expiresAt: number;
  settlementTxHash?: string | null;
  settledAt?: number | null;
  privyAppId?: string;
  settleUrl?: string;
  requiredNonce?: string;
}

export function renderCheckoutHtml(params: CheckoutPageParams): string {
  const safeSender = escapeHtml(params.sender);
  const safeSubject = escapeHtml(params.subject?.trim() || "(No subject)");
  const safeEnvelopeId = escapeHtml(params.envelopeId);
  const shortId = escapeHtml(
    `${params.envelopeId.slice(0, 10)}…${params.envelopeId.slice(-6)}`
  );
  const amountDisplay = escapeHtml(formatUsdcDollars(params.amountAtomic));
  const networkLabel = escapeHtml(formatNetworkLabel(params.network));
  const safeNetwork = escapeHtml(params.network);
  const safeAsset = escapeHtml(params.asset);
  const safePayTo = escapeHtml(params.payTo);
  const safeAmount = escapeHtml(params.amountAtomic);
  const requiredNonce = (params.requiredNonce || `0x${params.envelopeId}`).toLowerCase();
  const safeRequiredNonce = escapeHtml(requiredNonce);
  const chainId = chainIdForNetwork(params.network);
  const chainCfg = chainConfigForNetwork(params.network);
  const expiresIso = escapeHtml(
    new Date(params.expiresAt).toISOString().replace("T", " ").slice(0, 16) + " UTC"
  );
  const isSettled = params.status === "SETTLED";
  const safeTxHash = escapeHtml(params.settlementTxHash ?? "");
  const settledIso = params.settledAt
    ? escapeHtml(
        new Date(params.settledAt).toISOString().replace("T", " ").slice(0, 16) + " UTC"
      )
    : "";
  const privyAppId = (params.privyAppId ?? "").trim();
  const safePrivyAppId = escapeHtml(privyAppId);
  const settleUrl =
    params.settleUrl?.trim() || `/pay/${params.envelopeId}/settle`;
  const safeCliCmd = escapeHtml(
    `curl -X POST "${settleUrl}" \\\n  -H "PAYMENT-SIGNATURE: <BASE64_X402_V2_JSON>"`
  );

  const authBadge = (label: string, passed: boolean) =>
    `<span class="badge ${passed ? "badge-ok" : "badge-fail"}">${escapeHtml(label)}=${passed ? "pass" : "fail"}</span>`;

  // Escape '<', '>', '&' so untrusted values can never break out of the inline <script> tag.
  const configJson = JSON.stringify({
    envelopeId: params.envelopeId,
    requiredNonce,
    network: params.network,
    chainId,
    chainIdHex: chainCfg.chainIdHex,
    chainName: chainCfg.chainName,
    nativeCurrency: chainCfg.nativeCurrency,
    rpcUrls: chainCfg.rpcUrls,
    blockExplorerUrls: chainCfg.blockExplorerUrls,
    domainName: EIP3009_DOMAIN_NAME,
    domainVersion: EIP3009_DOMAIN_VERSION,
    amountAtomic: params.amountAtomic,
    asset: params.asset,
    payTo: params.payTo,
    privyAppId,
  })
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>STAMP Checkout — ${amountDisplay} USDC</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #050507;
      --card: #0f1218;
      --surface: #0a0b0f;
      --border: #1c222d;
      --border-subtle: #141922;
      --text: #eef2f7;
      --muted: #8e98aa;
      --accent: #22d3ee;
      --accent-hover: #06b6d4;
      --accent-soft: rgba(34, 211, 238, 0.12);
      --accent-border: rgba(34, 211, 238, 0.42);
      --ok-bg: rgba(52, 211, 153, 0.12);
      --ok-fg: #34d399;
      --ok-border: rgba(52, 211, 153, 0.38);
      --fail-bg: rgba(248, 113, 113, 0.12);
      --fail-fg: #f87171;
      --fail-border: rgba(248, 113, 113, 0.38);
      --warn-bg: rgba(245, 197, 66, 0.12);
      --warn-fg: #f5c542;
      --warn-border: rgba(245, 197, 66, 0.42);
      --radius-lg: 16px;
      --radius-md: 12px;
      --radius-sm: 8px;
      --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
      --dur-fast: 140ms;
      --dur-state: 220ms;
      --font-sans: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      --font-mono: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px 16px;
      background: var(--bg);
      color: var(--text);
      font-family: var(--font-sans);
      line-height: 1.5;
    }
    .card {
      width: 100%;
      max-width: 440px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: var(--radius-lg);
      padding: 24px;
    }
    .brand {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 18px;
      font-size: 12px;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: var(--muted);
      font-weight: 700;
    }
    h1 {
      margin: 0 0 6px;
      font-size: 20px;
      font-weight: 650;
      letter-spacing: -0.015em;
    }
    .subtitle {
      margin: 0 0 20px;
      font-size: 14px;
      color: var(--muted);
    }
    .meta {
      border-top: 1px solid var(--border-subtle);
      border-bottom: 1px solid var(--border-subtle);
      padding: 14px 0;
      margin-bottom: 16px;
      display: grid;
      gap: 10px;
    }
    .row {
      display: flex;
      justify-content: space-between;
      gap: 12px;
      font-size: 13px;
    }
    .label { color: var(--muted); flex-shrink: 0; }
    .value {
      text-align: right;
      word-break: break-word;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
    }
    .mono {
      font-family: var(--font-mono);
      font-size: 12px;
      font-variant-numeric: tabular-nums;
    }
    .badges { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
    .badge {
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      font-family: var(--font-mono);
    }
    .badge-ok { background: var(--ok-bg); color: var(--ok-fg); border: 1px solid var(--ok-border); }
    .badge-fail { background: var(--fail-bg); color: var(--fail-fg); border: 1px solid var(--fail-border); }
    .badge-state { background: var(--warn-bg); color: var(--warn-fg); border: 1px solid var(--warn-border); }
    .price-box {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      padding: 14px 16px;
      background: var(--surface);
      border-radius: var(--radius-md);
      border: 1px solid var(--border);
      margin-bottom: 14px;
    }
    .price {
      font-size: 24px;
      font-weight: 700;
      color: var(--warn-fg);
      font-variant-numeric: tabular-nums;
    }
    .net {
      font-size: 12.5px;
      color: var(--muted);
      font-family: var(--font-mono);
      font-variant-numeric: tabular-nums;
    }
    .steps {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 4px;
      margin-bottom: 14px;
      font-size: 11px;
      color: var(--muted);
      font-variant-numeric: tabular-nums;
    }
    .step {
      padding: 4px 8px;
      border-radius: 6px;
      border: 1px solid transparent;
      transition: color var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out), background var(--dur-fast) var(--ease-out);
    }
    .step.active {
      color: var(--text);
      border-color: var(--accent-border);
      background: var(--accent-soft);
      font-weight: 600;
    }
    .step.done {
      color: var(--ok-fg);
      border-color: var(--ok-border);
      background: var(--ok-bg);
    }
    button {
      width: 100%;
      height: 44px;
      padding: 0 16px;
      border-radius: var(--radius-sm);
      border: 0;
      background: var(--accent);
      color: #041016;
      font-family: var(--font-sans);
      font-size: 14.5px;
      font-weight: 600;
      cursor: pointer;
      transition: background var(--dur-fast) var(--ease-out);
    }
    button:hover { background: var(--accent-hover); }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    button:disabled { opacity: 0.6; cursor: not-allowed; }
    .status {
      margin-top: 12px;
      font-size: 13px;
      color: var(--muted);
      min-height: 20px;
      word-break: break-word;
    }
    .status.ok { color: var(--ok-fg); }
    .status.err { color: var(--fail-fg); }
    .note {
      margin-top: 16px;
      padding-top: 14px;
      border-top: 1px solid var(--border-subtle);
      font-size: 12px;
      color: var(--muted);
    }
    .fallback {
      margin-top: 14px;
      border: 1px solid var(--border);
      border-radius: var(--radius-md);
      padding: 12px 14px;
      background: var(--surface);
      font-size: 12px;
      color: var(--muted);
    }
    .fallback summary {
      cursor: pointer;
      color: var(--text);
      font-weight: 600;
      user-select: none;
      min-height: 24px;
    }
    .fallback p { margin: 8px 0 6px; }
    .fallback pre {
      margin: 6px 0 8px;
      padding: 10px;
      border-radius: var(--radius-sm);
      background: var(--bg);
      border: 1px solid var(--border);
      color: #c9d4e5;
      overflow-x: auto;
      font-family: var(--font-mono);
      font-size: 11px;
      line-height: 1.45;
    }
    @media (prefers-reduced-motion: reduce) {
      .step, button { transition: none !important; }
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="brand">
      <span>STAMP Protocol v1.0</span>
      <span class="mono">${shortId}</span>
    </div>

    ${
      isSettled
        ? `<h1>Message Released</h1>
    <p class="subtitle">Payment settled and delivered to the recipient's inbox.</p>
    <div class="meta">
      <div class="row"><span class="label">Status</span><span class="badge badge-ok">SETTLED</span></div>
      <div class="row"><span class="label">From</span><span class="value">${safeSender}</span></div>
      <div class="row"><span class="label">Subject</span><span class="value">${safeSubject}</span></div>
      ${settledIso ? `<div class="row"><span class="label">Settled</span><span class="value">${settledIso}</span></div>` : ""}
      ${safeTxHash ? `<div class="row"><span class="label">Receipt</span><span class="value mono">${safeTxHash}</span></div>` : ""}
    </div>`
        : `<h1>Release Held Email</h1>
    <p class="subtitle">Pay the one-time spam bond to release this email into the recipient's STAMP inbox.</p>

    <div class="meta">
      <div class="row"><span class="label">From</span><span class="value">${safeSender}</span></div>
      <div class="row"><span class="label">Subject</span><span class="value">${safeSubject}</span></div>
      <div class="row"><span class="label">Auth</span><span class="badges">${authBadge("dkim", params.dkimPass)}${authBadge("dmarc", params.dmarcPass)}</span></div>
      <div class="row"><span class="label">Expires</span><span class="value">${expiresIso}</span></div>
      <div class="row"><span class="label">Pay To</span><span class="value mono">${safePayTo}</span></div>
    </div>

    <div class="price-box">
      <span class="price">${amountDisplay} <span style="font-size:14px;font-weight:500;color:var(--muted)">USDC</span></span>
      <span class="net">${networkLabel} (${safeNetwork})</span>
    </div>

    <div class="steps" aria-label="Checkout progress">
      <span id="step-idle" class="step active">Idle</span>
      <span id="step-connecting" class="step">Connecting</span>
      <span id="step-signing" class="step">Signing</span>
      <span id="step-settling" class="step">Settling</span>
      <span id="step-delivered" class="step">Delivered!</span>
    </div>

    <button id="pay-btn" type="button">Connect Wallet &amp; Sign EIP-3009</button>
    <div id="status" class="status" role="status" aria-live="polite">
      State: Idle — MetaMask, Coinbase Wallet, Rabby, or Privy hook supported.
    </div>

    <details id="no-wallet-fallback" class="fallback">
      <summary>No wallet detected? Pay via CLI or Agent</summary>
      <p>Sign an x402 v2 EIP-3009 <code>TransferWithAuthorization</code> for <span class="mono">${safeAmount}</span> atomic USDC on <span class="mono">${safeNetwork}</span> with nonce <span class="mono">${safeRequiredNonce}</span>, Base64-encode the JSON, and POST to:</p>
      <pre><code>${safeCliCmd}</code></pre>
      <p>${
        privyAppId
          ? `Embedded wallet configured: <strong>Privy App ID</strong> <span class="mono">${safePrivyAppId}</span> (attach <code>window.__STAMP_PRIVY_SIGN__</code>).`
          : `Optional embedded wallet: set <code>PRIVY_APP_ID</code> in <code>email-gateway/wrangler.toml</code> and attach <code>window.__STAMP_PRIVY_SIGN__</code> to enable Privy signing.`
      }</p>
    </details>

    <div class="note">
      <strong>x402 v2 · EIP-3009 exact</strong> · Asset <span class="mono">${safeAsset}</span> · Atomic amount <span class="mono">${safeAmount}</span>.<br />
      Quarantined messages auto-purge after 48 hours if unpaid. Envelope ID: <span class="mono">${safeEnvelopeId}</span>.
    </div>

    <script>
      (function () {
        const cfg = ${configJson};
        const btn = document.getElementById("pay-btn");
        const statusEl = document.getElementById("status");
        const stepOrder = ["idle", "connecting", "signing", "settling", "delivered"];

        function setStep(activeKey) {
          const activeIdx = stepOrder.indexOf(activeKey);
          for (let i = 0; i < stepOrder.length; i++) {
            const el = document.getElementById("step-" + stepOrder[i]);
            if (!el) continue;
            if (i < activeIdx) {
              el.className = "step done";
            } else if (i === activeIdx) {
              el.className = activeKey === "delivered" ? "step done" : "step active";
            } else {
              el.className = "step";
            }
          }
        }

        function setStatus(msg, cls) {
          statusEl.textContent = msg;
          statusEl.className = "status" + (cls ? " " + cls : "");
        }

        function formatWalletError(err) {
          const code = err && (err.code || (err.cause && err.cause.code));
          const raw = (err && err.message) ? String(err.message) : String(err);
          if (code === 4001 || code === "ACTION_REJECTED" || /user rejected|denied/i.test(raw)) {
            return "Request cancelled in wallet. You were not charged.";
          }
          if (/insufficient funds|insufficient balance|exceeds balance/i.test(raw)) {
            return "Insufficient USDC balance on " + cfg.chainName + " to cover this authorization.";
          }
          if (/chain/i.test(raw) && /switch|add|unsupported/i.test(raw)) {
            return "Please switch your wallet to " + cfg.chainName + " (" + cfg.chainIdHex + ") and try again.";
          }
          return raw;
        }

        async function ensureNetwork(provider) {
          const currentChainId = await provider.request({ method: "eth_chainId" });
          if (typeof currentChainId === "string" && currentChainId.toLowerCase() === cfg.chainIdHex.toLowerCase()) {
            return;
          }
          try {
            await provider.request({
              method: "wallet_switchEthereumChain",
              params: [{ chainId: cfg.chainIdHex }],
            });
          } catch (switchErr) {
            const code = switchErr && (switchErr.code || (switchErr.data && switchErr.data.originalError && switchErr.data.originalError.code));
            if (code === 4902) {
              await provider.request({
                method: "wallet_addEthereumChain",
                params: [
                  {
                    chainId: cfg.chainIdHex,
                    chainName: cfg.chainName,
                    nativeCurrency: cfg.nativeCurrency,
                    rpcUrls: cfg.rpcUrls,
                    blockExplorerUrls: cfg.blockExplorerUrls,
                  },
                ],
              });
            } else {
              throw switchErr;
            }
          }
        }

        btn.addEventListener("click", async () => {
          btn.disabled = true;
          try {
            const nowSec = Math.floor(Date.now() / 1000);
            const authorizationBase = {
              to: cfg.payTo,
              value: cfg.amountAtomic,
              validAfter: String(nowSec - 60),
              validBefore: String(nowSec + 300),
              nonce: cfg.requiredNonce,
            };

            let paymentSignatureB64 = null;

            if (typeof window.__STAMP_PRIVY_SIGN__ === "function") {
              setStep("signing");
              setStatus("Signing — requesting Privy EIP-3009 signature…");
              paymentSignatureB64 = await window.__STAMP_PRIVY_SIGN__(cfg, authorizationBase);
            } else if (window.ethereum && typeof window.ethereum.request === "function") {
              setStep("connecting");
              setStatus("Connecting — requesting wallet account…");
              const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
              const from = accounts && accounts[0];
              if (!from) throw new Error("No wallet account returned.");

              setStatus("Connecting — switching wallet to " + cfg.chainName + " (" + cfg.chainIdHex + ")…");
              await ensureNetwork(window.ethereum);

              const authorization = { from, ...authorizationBase };
              const typedData = {
                types: {
                  EIP712Domain: [
                    { name: "name", type: "string" },
                    { name: "version", type: "string" },
                    { name: "chainId", type: "uint256" },
                    { name: "verifyingContract", type: "address" },
                  ],
                  TransferWithAuthorization: [
                    { name: "from", type: "address" },
                    { name: "to", type: "address" },
                    { name: "value", type: "uint256" },
                    { name: "validAfter", type: "uint256" },
                    { name: "validBefore", type: "uint256" },
                    { name: "nonce", type: "bytes32" },
                  ],
                },
                primaryType: "TransferWithAuthorization",
                domain: {
                  name: cfg.domainName,
                  version: cfg.domainVersion,
                  chainId: cfg.chainId,
                  verifyingContract: cfg.asset,
                },
                message: authorization,
              };

              setStep("signing");
              setStatus("Signing — approve TransferWithAuthorization in your wallet…");
              const signature = await window.ethereum.request({
                method: "eth_signTypedData_v4",
                params: [from, JSON.stringify(typedData)],
              });

              const payload = {
                x402Version: 2,
                accepted: {
                  scheme: "exact",
                  network: cfg.network,
                  amount: cfg.amountAtomic,
                  payTo: cfg.payTo,
                },
                payload: { authorization, signature },
              };
              paymentSignatureB64 = btoa(JSON.stringify(payload));
            } else {
              setStep("idle");
              const fallbackEl = document.getElementById("no-wallet-fallback");
              if (fallbackEl) fallbackEl.open = true;
              setStatus(
                "No injected wallet detected. Open in MetaMask, Coinbase Wallet, Rabby, or use the CLI/agent fallback below.",
                "err"
              );
              btn.disabled = false;
              return;
            }

            setStep("settling");
            setStatus("Settling — verifying EIP-3009 signature & releasing email…");
            const resp = await fetch("/pay/" + cfg.envelopeId + "/settle", {
              method: "POST",
              headers: { "PAYMENT-SIGNATURE": paymentSignatureB64 },
            });
            const body = await resp.json().catch(() => ({}));
            if (!resp.ok) {
              throw new Error(body.message || body.error || ("HTTP " + resp.status));
            }
            setStep("delivered");
            btn.textContent = "Delivered!";
            setStatus(
              "Delivered! Email released to inbox. Receipt: " + (body.settlement_tx_hash || "confirmed"),
              "ok"
            );
          } catch (err) {
            setStep("idle");
            setStatus(formatWalletError(err), "err");
            btn.disabled = false;
          }
        });
      })();
    </script>`
    }
  </main>
</body>
</html>`;
}
