import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import {
  listDurableObjectIds,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  DEFAULT_BASE_SEPOLIA_USDC,
  EIP3009_TYPES,
  buildEip3009Domain,
} from "../../relay/src/eip3009";
import worker, {
  deriveEmailThreadIds,
  extractUntrustedStampHints,
  parseAuthenticationResults,
  type Env,
  type QuarantineDO,
} from "../src/index";
import { renderCheckoutHtml } from "../src/checkout";

const TEST_PAYER_ACCOUNT = privateKeyToAccount(
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
);
const TEST_PAY_TO: Address = "0x353f670C7E17831eB73318c2ab9a54584eBbe918";
const encoder = new TextEncoder();

function buildRawMimeEmail(options: {
  from: string;
  to: string;
  subject: string;
  messageId: string;
  inReplyTo?: string;
  references?: string;
  authResults?: string;
  extraHeaders?: Record<string, string>;
  textBody: string;
  htmlBody?: string;
  attachment?: { filename: string; contentType: string; content: string };
}): { raw: ReadableStream<Uint8Array>; headers: Headers } {
  const boundary = "----stamp-mime-boundary";
  const lines: string[] = [
    `From: ${options.from}`,
    `To: ${options.to}`,
    `Subject: ${options.subject}`,
    `Message-ID: ${options.messageId}`,
    `MIME-Version: 1.0`,
  ];

  const headers = new Headers();
  if (options.inReplyTo) {
    lines.push(`In-Reply-To: ${options.inReplyTo}`);
    headers.set("in-reply-to", options.inReplyTo);
  }
  if (options.references) {
    lines.push(`References: ${options.references}`);
    headers.set("references", options.references);
  }
  if (options.authResults) {
    lines.push(`Authentication-Results: ${options.authResults}`);
    headers.set("authentication-results", options.authResults);
  }
  if (options.extraHeaders) {
    for (const [k, v] of Object.entries(options.extraHeaders)) {
      lines.push(`${k}: ${v}`);
      headers.set(k, v);
    }
  }

  if (options.attachment || options.htmlBody) {
    lines.push(`Content-Type: multipart/mixed; boundary="${boundary}"`, "");
    lines.push(
      `--${boundary}`,
      `Content-Type: text/plain; charset="utf-8"`,
      "",
      options.textBody
    );
    if (options.htmlBody) {
      lines.push(
        `--${boundary}`,
        `Content-Type: text/html; charset="utf-8"`,
        "",
        options.htmlBody
      );
    }
    if (options.attachment) {
      lines.push(
        `--${boundary}`,
        `Content-Type: ${options.attachment.contentType}; name="${options.attachment.filename}"`,
        `Content-Disposition: attachment; filename="${options.attachment.filename}"`,
        `Content-Transfer-Encoding: base64`,
        "",
        btoa(options.attachment.content)
      );
    }
    lines.push(`--${boundary}--`, "");
  } else {
    lines.push(`Content-Type: text/plain; charset="utf-8"`, "", options.textBody, "");
  }

  const bytes = encoder.encode(lines.join("\r\n"));
  const raw = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  return { raw, headers };
}

function makeEmailMessage(params: {
  from: string;
  to: string;
  raw: ReadableStream<Uint8Array>;
  headers: Headers;
  onReject?: (reason: string) => void;
  onReply?: (replyMsg: EmailMessage) => void;
}): ForwardableEmailMessage {
  return {
    from: params.from,
    to: params.to,
    headers: params.headers,
    raw: params.raw,
    rawSize: 0,
    setReject: (reason: string) => {
      if (params.onReject) {
        params.onReject(reason);
      } else {
        throw new Error(`setReject called: ${reason}`);
      }
    },
    forward: async () => {},
    reply: async (replyMsg: EmailMessage) => {
      params.onReply?.(replyMsg);
      return { messageId: "<reply@stamp.local>" };
    },
  } as unknown as ForwardableEmailMessage;
}

async function makeSignedEip3009Header(nonce: Hex): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const validAfter = BigInt(nowSec - 60);
  const validBefore = BigInt(nowSec + 300);
  const value = "50000";
  const domain = buildEip3009Domain("eip155:84532", DEFAULT_BASE_SEPOLIA_USDC);
  const signature = await TEST_PAYER_ACCOUNT.signTypedData({
    domain,
    types: EIP3009_TYPES,
    primaryType: "TransferWithAuthorization",
    message: {
      from: TEST_PAYER_ACCOUNT.address,
      to: TEST_PAY_TO,
      value: BigInt(value),
      validAfter,
      validBefore,
      nonce,
    },
  });

  return btoa(
    JSON.stringify({
      x402Version: 2,
      accepted: {
        scheme: "exact",
        network: "eip155:84532",
        amount: value,
        payTo: TEST_PAY_TO,
      },
      payload: {
        authorization: {
          from: TEST_PAYER_ACCOUNT.address,
          to: TEST_PAY_TO,
          value,
          validAfter: validAfter.toString(),
          validBefore: validBefore.toString(),
          nonce,
        },
        signature,
      },
    })
  );
}

const dummyCtx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function makeGatewayEnv(overrides?: Partial<Env>): Env {
  return {
    ...(env as unknown as Env),
    QUARANTINE_TTL_HOURS: "48",
    DEFAULT_NETWORK: "eip155:84532",
    DEFAULT_PRICE_USDC: "50000",
    PAY_DOMAIN: "stamp.test",
    RELAY_PAY_TO_ADDRESS: TEST_PAY_TO,
    ...overrides,
  };
}

describe("STAMP email-gateway (Sprint 2B)", () => {
  it("rejects emails failing DKIM/DMARC even when X-STAMP-* headers claim pass", async () => {
    const gatewayEnv = makeGatewayEnv();
    let rejectedReason: string | null = null;
    let replied = false;
    const beforeIds = new Set(
      (await listDurableObjectIds(gatewayEnv.QUARANTINE_DO)).map((id) => id.toString())
    );

    const { raw, headers } = buildRawMimeEmail({
      from: "spoof@evil.example",
      to: "owner@stamp.test",
      subject: "Spoofed email",
      messageId: "<spoof-001@evil.example>",
      authResults: "mx.cloudflare.net; dkim=fail; dmarc=pass",
      extraHeaders: {
        "X-STAMP-DKIM": "pass",
        "X-STAMP-Paid": "true",
        "X-STAMP-Same-Owner": "true",
      },
      textBody: "Should be rejected.",
    });

    await worker.email(
      makeEmailMessage({
        from: "spoof@evil.example",
        to: "owner@stamp.test",
        raw,
        headers,
        onReject: (reason) => {
          rejectedReason = reason;
        },
        onReply: () => {
          replied = true;
        },
      }),
      gatewayEnv,
      dummyCtx
    );

    expect(rejectedReason).toContain("dkim=pass");
    expect(replied).toBe(false);

    // Must NOT create any QuarantineDO entry.
    const afterIds = await listDurableObjectIds(gatewayEnv.QUARANTINE_DO);
    const created = afterIds.filter((id) => !beforeIds.has(id.toString()));
    expect(created.length).toBe(0);

    // Helper sanity check.
    const auth = parseAuthenticationResults([
      { key: "Authentication-Results", value: "dkim=fail; dmarc=pass" },
      { key: "X-STAMP-DKIM", value: "pass" },
    ]);
    expect(auth.dkim_pass).toBe(false);
    expect(auth.dmarc_pass).toBe(true);
    expect(
      extractUntrustedStampHints([{ key: "X-STAMP-Paid", value: "true" }])
    ).toEqual({ "x-stamp-paid": "true" });
  });

  it("bypasses quarantine and forwards allowlisted senders directly to relay/", async () => {
    const forwardedPayloads: Array<Record<string, unknown>> = [];
    const mockRelay: Fetcher = {
      fetch: async (_input, init) => {
        forwardedPayloads.push(JSON.parse(String(init?.body ?? "{}")));
        return Response.json({ ok: true, receipt: { action_ref: "abc" } });
      },
    } as Fetcher;

    const gatewayEnv = makeGatewayEnv({
      ALLOWLIST_SENDERS: "trusted@partner.example",
      RELAY_SERVICE: mockRelay,
    });

    let replied = false;
    const beforeIds = new Set(
      (await listDurableObjectIds(gatewayEnv.QUARANTINE_DO)).map((id) => id.toString())
    );

    const { raw, headers } = buildRawMimeEmail({
      from: "trusted@partner.example",
      to: "owner@stamp.test",
      subject: "Allowlisted update",
      messageId: "<allow-002@partner.example>",
      inReplyTo: "<allow-001@partner.example>",
      references: "<root-000@partner.example> <allow-001@partner.example>",
      authResults: "mx.cloudflare.net; dkim=pass; dmarc=pass",
      textBody: "Direct delivery please.",
      htmlBody: "<p>Direct delivery please.</p>",
    });

    await worker.email(
      makeEmailMessage({
        from: "trusted@partner.example",
        to: "owner@stamp.test",
        raw,
        headers,
        onReply: () => {
          replied = true;
        },
      }),
      gatewayEnv,
      dummyCtx
    );

    expect(replied).toBe(false);
    expect(forwardedPayloads.length).toBe(1);

    const sent = forwardedPayloads[0];
    const expectedThread = await deriveEmailThreadIds({
      messageId: "<allow-002@partner.example>",
      inReplyTo: "<allow-001@partner.example>",
      referencesHeader: "<root-000@partner.example> <allow-001@partner.example>",
      mailFrom: "trusted@partner.example",
      rcptTo: "owner@stamp.test",
    });
    expect(sent.version).toBe("1.0");
    expect(sent.type).toBe("external_dm");
    expect(sent.thread_id).toBe(expectedThread.thread_id);
    expect(sent.in_reply_to).toBe("<allow-001@partner.example>");
    expect(sent.references_first).toBe("<root-000@partner.example>");

    // Confirm QuarantineDO was completely bypassed.
    const afterIds = await listDurableObjectIds(gatewayEnv.QUARANTINE_DO);
    expect(afterIds.filter((id) => !beforeIds.has(id.toString())).length).toBe(0);
  });

  it("quarantines unpaid email for 48h, sends Hold-and-Challenge reply link, challenges on GET /pay/:id, and releases to relay/ on valid EIP-3009 settle", async () => {
    const relayCalls: Array<{
      envelope: Record<string, unknown>;
      paymentHeader: string | null;
    }> = [];
    const mockRelay: Fetcher = {
      fetch: async (input, init) => {
        const req = input instanceof Request ? input : new Request(String(input), init);
        const body = JSON.parse(await req.text()) as Record<string, unknown>;
        relayCalls.push({
          envelope: body,
          paymentHeader: req.headers.get("PAYMENT-SIGNATURE"),
        });
        return Response.json({
          ok: true,
          receipt: {
            action_ref: body.action_ref,
            payment_status: "CONFIRMED",
            payment_tx_hash: "0x" + "ab".repeat(32),
          },
        });
      },
    } as Fetcher;

    const gatewayEnv = makeGatewayEnv({ RELAY_SERVICE: mockRelay });
    const beforeIds = new Set(
      (await listDurableObjectIds(gatewayEnv.QUARANTINE_DO)).map((id) => id.toString())
    );

    let replyCaptured: EmailMessage | null = null;
    const { raw, headers } = buildRawMimeEmail({
      from: "stranger@outside.example",
      to: "owner@stamp.test",
      subject: "Business pitch",
      messageId: "<pitch-001@outside.example>",
      authResults: "mx.cloudflare.net; dkim=pass; dmarc=pass",
      extraHeaders: {
        "X-STAMP-Paid": "true",
        "X-STAMP-Trust": "owner_verified",
      },
      textBody: "Unpaid inbound pitch.",
      attachment: {
        filename: "deck.txt",
        contentType: "text/plain",
        content: "PITCH-DECK",
      },
    });

    const beforeMs = Date.now();
    await worker.email(
      makeEmailMessage({
        from: "stranger@outside.example",
        to: "owner@stamp.test",
        raw,
        headers,
        onReply: (replyMsg) => {
          replyCaptured = replyMsg;
        },
      }),
      gatewayEnv,
      dummyCtx
    );

    expect(replyCaptured).not.toBeNull();
    const afterIds = await listDurableObjectIds(gatewayEnv.QUARANTINE_DO);
    const createdId = afterIds.find((id) => !beforeIds.has(id.toString()));
    expect(createdId).toBeDefined();

    const stub = gatewayEnv.QUARANTINE_DO.get(
      createdId!
    ) as unknown as DurableObjectStub<QuarantineDO>;

    const { entry, alarm } = await runInDurableObject(stub, async (instance, state) => {
      const row = state.storage.sql
        .exec<{ envelope_id: string }>("SELECT envelope_id FROM quarantine_entries LIMIT 1")
        .one();
      return {
        entry: instance.getQuarantineRecord(row.envelope_id),
        alarm: await state.storage.getAlarm(),
      };
    });

    expect(entry).not.toBeNull();
    const envelopeId = entry!.envelope_id;
    expect(entry!.payment_status).toBe("UNPAID_QUARANTINED");
    expect(entry!.trust_level).toBe("untrusted_external");
    expect(entry!.untrusted_stamp_hints["x-stamp-paid"]).toBe("true");
    expect(entry!.attachments.length).toBe(1);

    // 48-hour alarm scheduled.
    const expected48h = 48 * 60 * 60 * 1000;
    expect(alarm).not.toBeNull();
    expect(alarm! - beforeMs).toBeGreaterThanOrEqual(expected48h - 5_000);

    // GET /pay/:envelope_id returns HTTP 402 with x402 v2 PAYMENT-REQUIRED challenge.
    const payResp = await worker.fetch(
      new Request(`https://pay.stamp.test/pay/${envelopeId}`),
      gatewayEnv,
      dummyCtx
    );
    expect(payResp.status).toBe(402);
    expect(payResp.headers.get("PAYMENT-REQUIRED")).toBeTruthy();
    const payJson = (await payResp.json()) as { pay_url: string; status: string };
    expect(payJson.pay_url).toBe(`https://pay.stamp.test/pay/${envelopeId}`);
    expect(payJson.status).toBe("UNPAID_QUARANTINED");

    // GET /pay/:envelope_id with Accept: text/html returns 402 + PAYMENT-REQUIRED + responsive HTML checkout.
    const htmlResp = await worker.fetch(
      new Request(`https://pay.stamp.test/pay/${envelopeId}`, {
        headers: { Accept: "text/html" },
      }),
      gatewayEnv,
      dummyCtx
    );
    expect(htmlResp.status).toBe(402);
    expect(htmlResp.headers.get("PAYMENT-REQUIRED")).toBeTruthy();
    expect(htmlResp.headers.get("content-type")).toContain("text/html");
    expect(htmlResp.headers.get("content-security-policy")).toContain("default-src 'none'");
    const htmlBody = await htmlResp.text();
    expect(htmlBody).toContain("$0.05");
    expect(htmlBody).toContain("Base Sepolia");
    expect(htmlBody).toContain("stranger@outside.example");
    expect(htmlBody).toContain("Business pitch");
    expect(htmlBody).toContain("window.__STAMP_PRIVY_SIGN__");

    // POST /pay/:envelope_id/settle with valid EIP-3009 signature releases email to relay/.
    const paymentHeader = await makeSignedEip3009Header(("0x" + "77".repeat(32)) as Hex);
    const settleResp = await worker.fetch(
      new Request(`https://pay.stamp.test/pay/${envelopeId}/settle`, {
        method: "POST",
        headers: { "PAYMENT-SIGNATURE": paymentHeader },
      }),
      gatewayEnv,
      dummyCtx
    );
    expect(settleResp.status).toBe(200);
    const settleJson = (await settleResp.json()) as {
      ok: boolean;
      status: string;
      released_to_relay: boolean;
    };
    expect(settleJson.ok).toBe(true);
    expect(settleJson.status).toBe("SETTLED");
    expect(settleJson.released_to_relay).toBe(true);
    expect(settleResp.headers.get("PAYMENT-RESPONSE")).toBeTruthy();

    expect(relayCalls.length).toBe(1);
    expect(relayCalls[0].paymentHeader).toBe(paymentHeader);

    // GET /pay/:envelope_id with Accept: text/html after settlement returns 200 Message Released.
    const settledHtmlResp = await worker.fetch(
      new Request(`https://pay.stamp.test/pay/${envelopeId}`, {
        headers: { Accept: "text/html" },
      }),
      gatewayEnv,
      dummyCtx
    );
    expect(settledHtmlResp.status).toBe(200);
    expect(await settledHtmlResp.text()).toContain("Message Released");

    // Verify QuarantineDO marked SETTLED and hot body/attachments cleared.
    const settledRecord = await runInDurableObject(stub, (instance) =>
      instance.getQuarantineRecord(envelopeId)
    );
    expect(settledRecord?.payment_status).toBe("SETTLED");
    expect(settledRecord?.text_body).toBeNull();
    expect(settledRecord?.attachments.length).toBe(0);
  });

  it("purges unpaid quarantine record completely when 48h alarm fires", async () => {
    const gatewayEnv = makeGatewayEnv();
    const beforeIds = new Set(
      (await listDurableObjectIds(gatewayEnv.QUARANTINE_DO)).map((id) => id.toString())
    );

    const { raw, headers } = buildRawMimeEmail({
      from: "expire@outside.example",
      to: "owner@stamp.test",
      subject: "Will expire",
      messageId: "<expire-001@outside.example>",
      authResults: "mx.cloudflare.net; dkim=pass; dmarc=pass",
      textBody: "Purge me after 48h.",
    });

    await worker.email(
      makeEmailMessage({
        from: "expire@outside.example",
        to: "owner@stamp.test",
        raw,
        headers,
      }),
      gatewayEnv,
      dummyCtx
    );

    const afterIds = await listDurableObjectIds(gatewayEnv.QUARANTINE_DO);
    const createdId = afterIds.find((id) => !beforeIds.has(id.toString()));
    expect(createdId).toBeDefined();
    const stub = gatewayEnv.QUARANTINE_DO.get(
      createdId!
    ) as unknown as DurableObjectStub<QuarantineDO>;

    const ran = await runDurableObjectAlarm(stub);
    expect(ran).toBe(true);

    const counts = await runInDurableObject(stub, (_instance, state) => ({
      entries: state.storage.sql
        .exec<{ c: number }>("SELECT COUNT(*) as c FROM quarantine_entries")
        .one().c,
      attachments: state.storage.sql
        .exec<{ c: number }>("SELECT COUNT(*) as c FROM quarantine_attachments")
        .one().c,
    }));
    expect(counts.entries).toBe(0);
    expect(counts.attachments).toBe(0);
  });

  it("escapes untrusted HTML and embeds exact Base Sepolia EIP-3009 wallet config and UI states", () => {
    const html = renderCheckoutHtml({
      envelopeId: "a".repeat(64),
      sender: `evil@x.test"><script>alert(1)</script>`,
      subject: `<img src=x onerror=alert(2)>`,
      status: "UNPAID_QUARANTINED",
      amountAtomic: "50000",
      network: "eip155:84532",
      asset: DEFAULT_BASE_SEPOLIA_USDC,
      payTo: TEST_PAY_TO,
      dkimPass: true,
      dmarcPass: true,
      expiresAt: Date.now() + 48 * 60 * 60 * 1000,
    });
    // Zero unescaped HTML injection.
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x onerror=alert(2)>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(2)&gt;");

    // Exact Base Sepolia EIP-3009 config matching relay/src/eip3009.ts.
    expect(html).toContain(DEFAULT_BASE_SEPOLIA_USDC);
    expect(html).toContain('"chainId":84532');
    expect(html).toContain('"chainIdHex":"0x14a34"');
    expect(html).toContain('"domainName":"USDC"');
    expect(html).toContain('"domainVersion":"2"');

    // Injected EIP-1193 wallet & network switch flow.
    expect(html).toContain("eth_requestAccounts");
    expect(html).toContain("wallet_switchEthereumChain");
    expect(html).toContain("wallet_addEthereumChain");
    expect(html).toContain("eth_signTypedData_v4");
    expect(html).toContain("PAYMENT-SIGNATURE");

    // Required UI progress states.
    expect(html).toContain(">Idle<");
    expect(html).toContain(">Connecting<");
    expect(html).toContain(">Signing<");
    expect(html).toContain(">Settling<");
    expect(html).toContain(">Delivered!<");

    // Verify script tag breakout escaping inside embedded JSON config.
    const breakoutHtml = renderCheckoutHtml({
      envelopeId: "b".repeat(64),
      sender: "s@example.com",
      subject: "ok",
      status: "UNPAID_QUARANTINED",
      amountAtomic: "50000",
      network: "eip155:84532",
      asset: DEFAULT_BASE_SEPOLIA_USDC,
      payTo: `0x0000</script><script>alert(9)</script>` as Address,
      dkimPass: true,
      dmarcPass: true,
      expiresAt: Date.now() + 48 * 60 * 60 * 1000,
    });
    expect(breakoutHtml).not.toContain("</script><script>alert(9)</script>");
    expect(breakoutHtml).toContain("\\u003c/script\\u003e");
  });

  it("renders no-wallet CLI fallback with copy-paste curl command, optional PRIVY_APP_ID, and CORS headers", async () => {
    const envelopeId = "c".repeat(64);
    const html = renderCheckoutHtml({
      envelopeId,
      sender: "alice@example.com",
      subject: "Quick question",
      status: "UNPAID_QUARANTINED",
      amountAtomic: "50000",
      network: "eip155:84532",
      asset: DEFAULT_BASE_SEPOLIA_USDC,
      payTo: TEST_PAY_TO,
      dkimPass: true,
      dmarcPass: true,
      expiresAt: Date.now() + 48 * 60 * 60 * 1000,
      privyAppId: "cm_privy_test_123",
      settleUrl: `https://pay.stamp.test/pay/${envelopeId}/settle`,
    });

    expect(html).toContain("No wallet detected? Pay via CLI or Agent");
    expect(html).toContain("curl -X POST");
    expect(html).toContain(`https://pay.stamp.test/pay/${envelopeId}/settle`);
    expect(html).toContain("PAYMENT-SIGNATURE");
    expect(html).toContain("cm_privy_test_123");
    expect(html).toContain('"privyAppId":"cm_privy_test_123"');

    // CORS headers on /health and OPTIONS preflight.
    const healthResp = await worker.fetch(
      new Request("https://pay.stamp.test/health"),
      makeGatewayEnv(),
      dummyCtx
    );
    expect(healthResp.status).toBe(200);
    expect(healthResp.headers.get("access-control-allow-origin")).toBe("*");
    expect(healthResp.headers.get("access-control-expose-headers")).toContain("PAYMENT-REQUIRED");

    const optionsResp = await worker.fetch(
      new Request(`https://pay.stamp.test/pay/${envelopeId}/settle`, {
        method: "OPTIONS",
      }),
      makeGatewayEnv(),
      dummyCtx
    );
    expect(optionsResp.status).toBe(204);
    expect(optionsResp.headers.get("access-control-allow-origin")).toBe("*");
  });
});
