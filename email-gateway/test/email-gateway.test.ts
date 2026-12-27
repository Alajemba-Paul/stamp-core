import { describe, expect, it, vi } from "vitest";
import { env } from "cloudflare:workers";
import {
  listDurableObjectIds,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import { encodeAbiParameters, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  DEFAULT_BASE_SEPOLIA_USDC,
  EIP3009_TYPES,
  buildEip3009Domain,
} from "../../relay/src/eip3009";
import worker, {
  extractUntrustedStampHints,
  parseAuthenticationResultsTrusted,
  type Env,
  type QuarantineDO,
} from "../src/index";
import { renderCheckoutHtml } from "../src/checkout";

const TEST_PAYER_ACCOUNT = privateKeyToAccount(
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
);
const TEST_FACILITATOR_KEY: Hex =
  "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const TEST_PAY_TO: Address = "0x353f670C7E17831eB73318c2ab9a54584eBbe918";
const TEST_OPERATOR_TOKEN = "stamp_gw_operator_secret_123";
const TEST_TX_HASH: Hex = `0x${"ab".repeat(32)}`;
const encoder = new TextEncoder();

function buildRawMimeEmail(options: {
  from: string;
  to: string;
  subject: string;
  messageId: string;
  inReplyTo?: string;
  references?: string;
  platformAuthResults?: string;
  mimeAuthResults?: string;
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
  if (options.mimeAuthResults) {
    lines.push(`Authentication-Results: ${options.mimeAuthResults}`);
  }
  if (options.platformAuthResults) {
    headers.set("authentication-results", options.platformAuthResults);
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
      return { messageId: "<reply@stamp.example.com>" };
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

function installMockChainFetch() {
  let settled = false;
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
    const req = JSON.parse(String(init?.body ?? "{}")) as { id?: number; method?: string };
    const id = req.id ?? 1;
    switch (req.method) {
      case "eth_chainId":
        return Response.json({ jsonrpc: "2.0", id, result: "0x14a34" });
      case "eth_call": {
        const result = encodeAbiParameters([{ type: "bool" }], [settled]);
        return Response.json({ jsonrpc: "2.0", id, result });
      }
      case "eth_getTransactionCount":
        return Response.json({ jsonrpc: "2.0", id, result: "0x1" });
      case "eth_estimateGas":
        return Response.json({ jsonrpc: "2.0", id, result: "0x186a0" });
      case "eth_gasPrice":
        return Response.json({ jsonrpc: "2.0", id, result: "0x3b9aca00" });
      case "eth_maxPriorityFeePerGas":
        return Response.json({ jsonrpc: "2.0", id, result: "0x59682f00" });
      case "eth_feeHistory":
        return Response.json({
          jsonrpc: "2.0",
          id,
          result: {
            oldestBlock: "0x1",
            baseFeePerGas: ["0x3b9aca00", "0x3b9aca00"],
            gasUsedRatio: [0.5],
            reward: [["0x59682f00"]],
          },
        });
      case "eth_getBlockByNumber":
        return Response.json({
          jsonrpc: "2.0",
          id,
          result: {
            number: "0x10",
            baseFeePerGas: "0x3b9aca00",
            gasLimit: "0x1c9c380",
            gasUsed: "0x10000",
            timestamp: "0x67000000",
          },
        });
      case "eth_sendRawTransaction":
        settled = true;
        return Response.json({ jsonrpc: "2.0", id, result: TEST_TX_HASH });
      case "eth_getTransactionReceipt":
        return Response.json({
          jsonrpc: "2.0",
          id,
          result: {
            transactionHash: TEST_TX_HASH,
            blockHash: `0x${"12".repeat(32)}`,
            blockNumber: "0x10",
            transactionIndex: "0x0",
            from: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
            to: "0x036cbd53842c5426634e7929541ec2318f3dcf7e",
            cumulativeGasUsed: "0x10000",
            gasUsed: "0x10000",
            logs: [],
            logsBloom: `0x${"00".repeat(256)}`,
            status: "0x1",
            type: "0x2",
          },
        });
      default:
        return Response.json(
          { jsonrpc: "2.0", id, error: { message: `unexpected ${req.method}` } },
          { status: 500 }
        );
    }
  });
}

function makeEmbeddedEnvelope(mailFrom: string, rcptTo: string) {
  return {
    version: "1.0",
    type: "external_dm",
    sender_id: `smtp:${mailFrom.toLowerCase()}`,
    recipient_handle: rcptTo.toLowerCase(),
    thread_id: "email_embedded_thr",
    timestamp: new Date().toISOString(),
    action_ref: "a".repeat(64),
    payload_hash: "b".repeat(64),
    sig_alg: "ed25519",
    enc_alg: "x25519-aes256gcm",
    sender_pubkey: "c".repeat(64),
    signature: "d".repeat(128),
    ciphertext: btoa("opaque-ciphertext"),
    nonce: btoa("123456789012"),
    is_same_owner: false,
    trust_level: "untrusted_external",
  };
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
    PAY_DOMAIN: "stamp.example.com",
    AUTHSERV_ID: "mx.cloudflare.net",
    RELAY_PAY_TO_ADDRESS: TEST_PAY_TO,
    RELAY_FACILITATOR_PRIVATE_KEY: TEST_FACILITATOR_KEY,
    ALCHEMY_RPC_URL: "https://rpc.mock.local",
    OPERATOR_API_TOKEN: TEST_OPERATOR_TOKEN,
    CORS_ORIGINS: "https://app.stamp.example.com",
    ...overrides,
  };
}

describe("STAMP email-gateway (Hardened)", () => {
  it("T-04: rejects forged MIME Authentication-Results and spoofed authserv-id even when X-STAMP-* claims pass", async () => {
    const gatewayEnv = makeGatewayEnv();
    let rejectedReason: string | null = null;
    const beforeIds = new Set(
      (await listDurableObjectIds(gatewayEnv.QUARANTINE_DO)).map((id) => id.toString())
    );

    const { raw, headers } = buildRawMimeEmail({
      from: "spoof@evil.example",
      to: "owner@stamp.example.com",
      subject: "Forged auth results",
      messageId: "<spoof-001@evil.example>",
      mimeAuthResults: "evil.example; dkim=pass; dmarc=pass",
      platformAuthResults: "mx.cloudflare.net; dkim=fail; dmarc=fail",
      extraHeaders: {
        "X-STAMP-DKIM": "pass",
        "X-STAMP-Paid": "true",
      },
      textBody: "Should be rejected.",
    });

    await worker.email(
      makeEmailMessage({
        from: "spoof@evil.example",
        to: "owner@stamp.example.com",
        raw,
        headers,
        onReject: (reason) => {
          rejectedReason = reason;
        },
      }),
      gatewayEnv,
      dummyCtx
    );

    expect(rejectedReason).toContain("dkim=pass");
    const afterIds = await listDurableObjectIds(gatewayEnv.QUARANTINE_DO);
    expect(afterIds.filter((id) => !beforeIds.has(id.toString())).length).toBe(0);

    // Untrusted authserv-id fails closed.
    const spoofedAuth = parseAuthenticationResultsTrusted(
      "evil.example; dkim=pass; dmarc=pass",
      "mx.cloudflare.net"
    );
    expect(spoofedAuth.authserv_id_matched).toBe(false);
    expect(spoofedAuth.dkim_pass).toBe(false);
    expect(spoofedAuth.dmarc_pass).toBe(false);

    // Valid platform header passes.
    const validAuth = parseAuthenticationResultsTrusted(
      "mx.cloudflare.net; dkim=pass; dmarc=pass",
      "mx.cloudflare.net"
    );
    expect(validAuth.authserv_id_matched).toBe(true);
    expect(validAuth.dkim_pass).toBe(true);
    expect(validAuth.dmarc_pass).toBe(true);

    expect(
      extractUntrustedStampHints([{ key: "X-STAMP-Paid", value: "true" }])
    ).toEqual({ "x-stamp-paid": "true" });
  });

  it("F-10 / F-11: rejects plain allowlisted email without encrypted envelope, and forwards valid bound embedded envelope", async () => {
    const forwardedPayloads: Array<Record<string, unknown>> = [];
    let gatewayAuthHeader: string | null = null;
    const mockRelay: Fetcher = {
      fetch: async (input, init) => {
        const req = input instanceof Request ? input : new Request(String(input), init);
        gatewayAuthHeader = req.headers.get("X-Stamp-Gateway-Auth");
        forwardedPayloads.push(JSON.parse(await req.text()));
        return Response.json({ ok: true, receipt: { action_ref: "a".repeat(64) } });
      },
    } as Fetcher;

    const gatewayEnv = makeGatewayEnv({
      ALLOWLIST_SENDERS: "trusted@partner.example",
      RELAY_SERVICE: mockRelay,
      RELAY_GATEWAY_TOKEN: "gw_shared_secret",
    });

    // 1. Plain allowlisted email without encrypted envelope MUST be rejected.
    let plainRejected: string | null = null;
    const plainMail = buildRawMimeEmail({
      from: "trusted@partner.example",
      to: "owner@stamp.example.com",
      subject: "Plain allowlisted",
      messageId: "<plain-001@partner.example>",
      platformAuthResults: "mx.cloudflare.net; dkim=pass; dmarc=pass",
      textBody: "Should NOT be wrapped as fake ciphertext.",
    });
    await worker.email(
      makeEmailMessage({
        from: "trusted@partner.example",
        to: "owner@stamp.example.com",
        raw: plainMail.raw,
        headers: plainMail.headers,
        onReject: (r) => {
          plainRejected = r;
        },
      }),
      gatewayEnv,
      dummyCtx
    );
    expect(plainRejected).toContain("application/stamp-envelope+json");
    expect(forwardedPayloads.length).toBe(0);

    // 2. Mismatched embedded sender_id MUST be rejected.
    let mismatchRejected: string | null = null;
    const badEmbedded = makeEmbeddedEnvelope("attacker@other.example", "owner@stamp.example.com");
    const mismatchMail = buildRawMimeEmail({
      from: "trusted@partner.example",
      to: "owner@stamp.example.com",
      subject: "Mismatched embedded",
      messageId: "<mismatch-001@partner.example>",
      platformAuthResults: "mx.cloudflare.net; dkim=pass; dmarc=pass",
      textBody: "Embedded mismatch.",
      attachment: {
        filename: "envelope.stamp.json",
        contentType: "application/stamp-envelope+json",
        content: JSON.stringify(badEmbedded),
      },
    });
    await worker.email(
      makeEmailMessage({
        from: "trusted@partner.example",
        to: "owner@stamp.example.com",
        raw: mismatchMail.raw,
        headers: mismatchMail.headers,
        onReject: (r) => {
          mismatchRejected = r;
        },
      }),
      gatewayEnv,
      dummyCtx
    );
    expect(mismatchRejected).toContain("application/stamp-envelope+json");
    expect(forwardedPayloads.length).toBe(0);

    // 3. Valid embedded envelope bound to MAIL FROM and RCPT TO forwards cleanly with gateway auth.
    const validEmbedded = makeEmbeddedEnvelope("trusted@partner.example", "owner@stamp.example.com");
    const validMail = buildRawMimeEmail({
      from: "trusted@partner.example",
      to: "owner@stamp.example.com",
      subject: "Valid embedded",
      messageId: "<valid-001@partner.example>",
      platformAuthResults: "mx.cloudflare.net; dkim=pass; dmarc=pass",
      textBody: "See encrypted part.",
      attachment: {
        filename: "envelope.stamp.json",
        contentType: "application/stamp-envelope+json",
        content: JSON.stringify(validEmbedded),
      },
    });
    await worker.email(
      makeEmailMessage({
        from: "trusted@partner.example",
        to: "owner@stamp.example.com",
        raw: validMail.raw,
        headers: validMail.headers,
      }),
      gatewayEnv,
      dummyCtx
    );
    expect(forwardedPayloads.length).toBe(1);
    expect(gatewayAuthHeader).toBe("gw_shared_secret");
  });

  it("T-05 / P0.1 / P1.2: protects /v1/quarantine/:id (401 unauth), rejects stamp.local, binds nonce, and settles quarantine-only email on-chain", async () => {
    const gatewayEnv = makeGatewayEnv();
    const beforeIds = new Set(
      (await listDurableObjectIds(gatewayEnv.QUARANTINE_DO)).map((id) => id.toString())
    );

    // Unauthenticated quarantine GET/DELETE on unknown id -> 401 (no existence leak)
    const unknownId = "e".repeat(64);
    expect(
      (
        await worker.fetch(
          new Request(`https://pay.stamp.example.com/v1/quarantine/${unknownId}`),
          gatewayEnv,
          dummyCtx
        )
      ).status
    ).toBe(401);
    expect(
      (
        await worker.fetch(
          new Request(`https://pay.stamp.example.com/v1/quarantine/${unknownId}`, {
            method: "DELETE",
          }),
          gatewayEnv,
          dummyCtx
        )
      ).status
    ).toBe(401);

    // stamp.local PAY_DOMAIN fails closed via setReject.
    let localDomainRejected: string | null = null;
    const localMail = buildRawMimeEmail({
      from: "stranger@outside.example",
      to: "owner@stamp.example.com",
      subject: "Local domain reject",
      messageId: "<local-001@outside.example>",
      platformAuthResults: "mx.cloudflare.net; dkim=pass; dmarc=pass",
      textBody: "Should fail closed.",
    });
    await worker.email(
      makeEmailMessage({
        from: "stranger@outside.example",
        to: "owner@stamp.example.com",
        raw: localMail.raw,
        headers: localMail.headers,
        onReject: (r) => {
          localDomainRejected = r;
        },
      }),
      makeGatewayEnv({ PAY_DOMAIN: "stamp.local" }),
      dummyCtx
    );
    expect(localDomainRejected).toContain("PAY_DOMAIN");

    // Normal quarantine email flow with valid public PAY_DOMAIN.
    let replyCaptured: EmailMessage | null = null;
    const { raw, headers } = buildRawMimeEmail({
      from: "stranger@outside.example",
      to: "owner@stamp.example.com",
      subject: "Business pitch",
      messageId: "<pitch-001@outside.example>",
      platformAuthResults: "mx.cloudflare.net; dkim=pass; dmarc=pass",
      textBody: "Unpaid inbound pitch.",
      attachment: {
        filename: "deck.txt",
        contentType: "text/plain",
        content: "PITCH-DECK",
      },
    });
    await worker.email(
      makeEmailMessage({
        from: "stranger@outside.example",
        to: "owner@stamp.example.com",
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
    const createdId = afterIds.find((id) => !beforeIds.has(id.toString()))!;
    const stub = gatewayEnv.QUARANTINE_DO.get(
      createdId
    ) as unknown as DurableObjectStub<QuarantineDO>;

    const entry = await runInDurableObject(stub, (instance, state) => {
      const row = state.storage.sql
        .exec<{ envelope_id: string }>("SELECT envelope_id FROM quarantine_entries LIMIT 1")
        .one();
      return instance.getQuarantineRecord(row.envelope_id);
    });
    expect(entry).not.toBeNull();
    const envelopeId = entry!.envelope_id;

    // Unauthenticated GET/DELETE on real id -> 401
    expect(
      (
        await worker.fetch(
          new Request(`https://pay.stamp.example.com/v1/quarantine/${envelopeId}`),
          gatewayEnv,
          dummyCtx
        )
      ).status
    ).toBe(401);
    expect(
      (
        await worker.fetch(
          new Request(`https://pay.stamp.example.com/v1/quarantine/${envelopeId}`, {
            method: "DELETE",
          }),
          gatewayEnv,
          dummyCtx
        )
      ).status
    ).toBe(401);

    // Operator token GET -> 200 (and quarantine_token_hash is stripped!)
    const opGet = await worker.fetch(
      new Request(`https://pay.stamp.example.com/v1/quarantine/${envelopeId}`, {
        headers: { Authorization: `Bearer ${TEST_OPERATOR_TOKEN}` },
      }),
      gatewayEnv,
      dummyCtx
    );
    expect(opGet.status).toBe(200);
    const opJson = (await opGet.json()) as { record: Record<string, unknown> };
    expect(opJson.record.quarantine_token_hash).toBeUndefined();

    // Wrong nonce on settle -> 400
    const badNonceResp = await worker.fetch(
      new Request(`https://pay.stamp.example.com/pay/${envelopeId}/settle`, {
        method: "POST",
        headers: {
          "PAYMENT-SIGNATURE": await makeSignedEip3009Header(`0x${"11".repeat(32)}` as Hex),
        },
      }),
      gatewayEnv,
      dummyCtx
    );
    expect(badNonceResp.status).toBe(400);

    // Valid settle with nonce === 0x + envelopeId -> on-chain tx confirmed, NOT forwarded plaintext
    const spy = installMockChainFetch();
    try {
      const settleResp = await worker.fetch(
        new Request(`https://pay.stamp.example.com/pay/${envelopeId}/settle`, {
          method: "POST",
          headers: {
            "PAYMENT-SIGNATURE": await makeSignedEip3009Header(`0x${envelopeId}` as Hex),
          },
        }),
        gatewayEnv,
        dummyCtx
      );
      expect(settleResp.status).toBe(200);
      const settleJson = (await settleResp.json()) as {
        status: string;
        settlement_tx_hash: string;
        released_to_relay: boolean;
      };
      expect(settleJson.status).toBe("SETTLED");
      expect(settleJson.settlement_tx_hash).toBe(TEST_TX_HASH);
      expect(settleJson.released_to_relay).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it("purges unpaid quarantine record completely when 48h alarm fires", async () => {
    const gatewayEnv = makeGatewayEnv();
    const beforeIds = new Set(
      (await listDurableObjectIds(gatewayEnv.QUARANTINE_DO)).map((id) => id.toString())
    );

    const { raw, headers } = buildRawMimeEmail({
      from: "expire@outside.example",
      to: "owner@stamp.example.com",
      subject: "Will expire",
      messageId: "<expire-001@outside.example>",
      platformAuthResults: "mx.cloudflare.net; dkim=pass; dmarc=pass",
      textBody: "Purge me after 48h.",
    });

    await worker.email(
      makeEmailMessage({
        from: "expire@outside.example",
        to: "owner@stamp.example.com",
        raw,
        headers,
      }),
      gatewayEnv,
      dummyCtx
    );

    const afterIds = await listDurableObjectIds(gatewayEnv.QUARANTINE_DO);
    const createdId = afterIds.find((id) => !beforeIds.has(id.toString()))!;
    const stub = gatewayEnv.QUARANTINE_DO.get(
      createdId
    ) as unknown as DurableObjectStub<QuarantineDO>;

    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const counts = await runInDurableObject(stub, (_instance, state) => ({
      entries: state.storage.sql
        .exec<{ c: number }>("SELECT COUNT(*) as c FROM quarantine_entries")
        .one().c,
    }));
    expect(counts.entries).toBe(0);
  });

  it("escapes untrusted HTML, binds requiredNonce, and enforces CORS allowlist", async () => {
    const envelopeId = "c".repeat(64);
    const html = renderCheckoutHtml({
      envelopeId,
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
      requiredNonce: `0x${envelopeId}`,
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain(`"requiredNonce":"0x${envelopeId}"`);
    expect(html).toContain("nonce: cfg.requiredNonce");
    expect(html).not.toContain("randomNonce32");

    // Allowed origin gets echoed ACAO.
    const okResp = await worker.fetch(
      new Request("https://pay.stamp.example.com/health", {
        headers: { Origin: "https://app.stamp.example.com" },
      }),
      makeGatewayEnv(),
      dummyCtx
    );
    expect(okResp.status).toBe(200);
    expect(okResp.headers.get("access-control-allow-origin")).toBe(
      "https://app.stamp.example.com"
    );

    // Disallowed origin preflight returns 403.
    const badOptions = await worker.fetch(
      new Request(`https://pay.stamp.example.com/pay/${envelopeId}/settle`, {
        method: "OPTIONS",
        headers: { Origin: "https://evil.example" },
      }),
      makeGatewayEnv(),
      dummyCtx
    );
    expect(badOptions.status).toBe(403);
  });
});
