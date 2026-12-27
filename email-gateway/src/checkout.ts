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
  const chainId = chainIdForNetwork(params.network);
  const expiresIso = escapeHtml(new Date(params.expiresAt).toISOString().replace("T", " ").slice(0, 16) + " UTC");
  const isSettled = params.status === "SETTLED";
  const safeTxHash = escapeHtml(params.settlementTxHash ?? "");
  const settledIso = params.settledAt
    ? escapeHtml(new Date(params.settledAt).toISOString().replace("T", " ").slice(0, 16) + " UTC")
    : "";

  const authBadge = (label: string, passed: boolean) =>
    `<span class="badge ${passed ? "badge-ok" : "badge-fail"}">${escapeHtml(label)}=${passed ? "pass" : "fail"}</span>`;

  const configJson = JSON.stringify({
    envelopeId: params.envelopeId,
    network: params.network,
    chainId,
    amountAtomic: params.amountAtomic,
    asset: params.asset,
    payTo: params.payTo,
  }).replace(/</g, "\\u003c");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>STAMP Checkout — ${amountDisplay} USDC</title>
  <style>
    :root {
      color-scheme: dark;
      --bg: #0b0d10;
      --card: #12161c;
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
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 20px 16px;
      background: var(--bg);
      color: var(--text);
      font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif;
      line-height: 1.5;
    }
    .card {
      width: 100%;
      max-width: 440px;
      background: var(--card);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.45);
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
      font-weight: 600;
    }
    h1 {
      margin: 0 0 6px;
      font-size: 20px;
      font-weight: 650;
    }
    .subtitle {
      margin: 0 0 20px;
      font-size: 14px;
      color: var(--muted);
    }
    .meta {
      background: rgba(255, 255, 255, 0.02);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 14px;
      margin-bottom: 18px;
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
    }
    .mono {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
    }
    .badges { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
    .badge {
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    }
    .badge-ok { background: var(--ok-bg); color: var(--ok-fg); border: 1px solid var(--ok-border); }
    .badge-fail { background: var(--fail-bg); color: var(--fail-fg); }
    .price-box {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      padding: 14px 16px;
      border-radius: 12px;
      border: 1px solid var(--border);
      margin-bottom: 16px;
    }
    .price { font-size: 24px; font-weight: 700; }
    .net { font-size: 13px; color: var(--muted); }
    button {
      width: 100%;
      padding: 13px 16px;
      border-radius: 10px;
      border: 0;
      background: var(--accent);
      color: #fff;
      font-size: 15px;
      font-weight: 600;
      cursor: pointer;
      transition: background 0.15s ease;
    }
    button:hover { background: var(--accent-hover); }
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
      border-top: 1px solid var(--border);
      font-size: 12px;
      color: var(--muted);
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

    <button id="pay-btn" type="button">Sign EIP-3009 &amp; Release Email</button>
    <div id="status" class="status" role="status" aria-live="polite">
      Supports Privy embedded wallet hook or injected EIP-1193 wallet.
    </div>

    <div class="note">
      <strong>x402 v2 · EIP-3009 exact</strong> · Asset <span class="mono">${safeAsset}</span> · Atomic amount <span class="mono">${safeAmount}</span>.<br />
      Quarantined messages auto-purge after 48 hours if unpaid. Envelope ID: <span class="mono">${safeEnvelopeId}</span>.
    </div>

    <script>
      (function () {
        const cfg = ${configJson};
        const btn = document.getElementById("pay-btn");
        const statusEl = document.getElementById("status");

        function setStatus(msg, cls) {
          statusEl.textContent = msg;
          statusEl.className = "status" + (cls ? " " + cls : "");
        }

        function randomNonce32() {
          const bytes = new Uint8Array(32);
          crypto.getRandomValues(bytes);
          return "0x" + Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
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
              nonce: randomNonce32(),
            };

            let paymentSignatureB64 = null;

            if (typeof window.__STAMP_PRIVY_SIGN__ === "function") {
              setStatus("Requesting Privy EIP-3009 signature…");
              paymentSignatureB64 = await window.__STAMP_PRIVY_SIGN__(cfg, authorizationBase);
            } else if (window.ethereum && typeof window.ethereum.request === "function") {
              setStatus("Connecting wallet…");
              const accounts = await window.ethereum.request({ method: "eth_requestAccounts" });
              const from = accounts && accounts[0];
              if (!from) throw new Error("No wallet account returned.");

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
                  name: "USDC",
                  version: "2",
                  chainId: cfg.chainId,
                  verifyingContract: cfg.asset,
                },
                message: authorization,
              };

              setStatus("Please sign TransferWithAuthorization in your wallet…");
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
              setStatus(
                "No injected wallet detected. Open in a wallet browser or connect Privy to sign the EIP-3009 authorization.",
                "err"
              );
              btn.disabled = false;
              return;
            }

            setStatus("Verifying signature & releasing email…");
            const resp = await fetch("/pay/" + cfg.envelopeId + "/settle", {
              method: "POST",
              headers: { "PAYMENT-SIGNATURE": paymentSignatureB64 },
            });
            const body = await resp.json().catch(() => ({}));
            if (!resp.ok) {
              throw new Error(body.message || body.error || ("HTTP " + resp.status));
            }
            setStatus("Email released to inbox. Receipt: " + (body.settlement_tx_hash || "confirmed"), "ok");
          } catch (err) {
            setStatus(err instanceof Error ? err.message : String(err), "err");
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
