import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createStampServerApp, type ServerConfig } from "../src/app.js";
import { webhookEmailIngressAdapter } from "../src/email-webhook.js";
import { NodeSqliteStorageAdapter } from "../src/sqlite-adapter.js";

const TEST_SECRET = "stamp_test_webhook_secret_123";
const TEST_OWNER_PUBKEY = "6a2dfe342e7200e9c06700a5922a90b6590a58dc476ef21a7bff4984a0a26ce5";
const TEST_PAY_TO: Address = "0x353f670C7E17831eB73318c2ab9a54584eBbe918";
const TEST_PAYER = privateKeyToAccount(
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"
);

function makeConfig(overrides?: Partial<ServerConfig>): ServerConfig {
  return {
    role: "all",
    defaultNetwork: "eip155:84532",
    defaultPriceUsdc: "50000",
    baseSepoliaUsdcContract: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    relayPayToAddress: TEST_PAY_TO,
    ownerSigPubkey: TEST_OWNER_PUBKEY,
    alchemyRpcUrl: "",
    relayUrl: "",
    payDomain: "stamp.local",
    quarantineTtlHours: 48,
    allowlistSenders: "",
    inboundWebhookSecret: TEST_SECRET,
    privyAppId: "",
    ...overrides,
  };
}

async function makeSignedPaymentHeader(nonce: Hex): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const validAfter = BigInt(nowSec - 60);
  const validBefore = BigInt(nowSec + 300);
  const signature = await TEST_PAYER.signTypedData({
    domain: {
      name: "USDC",
      version: "2",
      chainId: 84532,
      verifyingContract: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    },
    types: {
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
    message: {
      from: TEST_PAYER.address,
      to: TEST_PAY_TO,
      value: 50000n,
      validAfter,
      validBefore,
      nonce,
    },
  });

  return Buffer.from(
    JSON.stringify({
      x402Version: 2,
      accepted: {
        scheme: "exact",
        network: "eip155:84532",
        amount: "50000",
        payTo: TEST_PAY_TO,
      },
      payload: {
        authorization: {
          from: TEST_PAYER.address,
          to: TEST_PAY_TO,
          value: "50000",
          validAfter: validAfter.toString(),
          validBefore: validBefore.toString(),
          nonce,
        },
        signature,
      },
    })
  ).toString("base64");
}

describe("STAMP Portable Server (Node/SQLite + Hono)", () => {
  it("enforces atomic payment lock uniqueness and CAS transitions in NodeSqliteStorageAdapter", async () => {
    const store = new NodeSqliteStorageAdapter(":memory:");
    try {
      const lockInput = {
        lock_key: "lock:eip155:84532:0xabc:0x111",
        network: "eip155:84532",
        payment_from: "0xabc",
        nonce: "0x111",
        action_ref: "ref_1",
        amount: "50000",
      };

      const first = await store.acquirePaymentLock(lockInput);
      expect(first.acquired).toBe(true);
      expect(first.lock.status).toBe("PENDING");

      const second = await store.acquirePaymentLock({
        ...lockInput,
        action_ref: "ref_2",
      });
      expect(second.acquired).toBe(false);
      expect(second.lock.action_ref).toBe("ref_1");

      // CAS with wrong expected status must not update.
      const wrongCas = await store.resolvePaymentLock(
        lockInput.lock_key,
        "CONFIRMED",
        "REVERTED",
        null,
        "should-not-apply"
      );
      expect(wrongCas).toBeNull();

      // CAS with matching PENDING succeeds.
      const confirmed = await store.resolvePaymentLock(
        lockInput.lock_key,
        "PENDING",
        "CONFIRMED",
        "0xtxhash",
        null
      );
      expect(confirmed?.status).toBe("CONFIRMED");
      expect(confirmed?.tx_hash).toBe("0xtxhash");
    } finally {
      store.close();
    }
  });

  it("purges expired 48h quarantine records while keeping fresh and settled records", async () => {
    const store = new NodeSqliteStorageAdapter(":memory:");
    try {
      const base = {
        mail_from: "a@example.com",
        rcpt_to: "owner@stamp.local",
        message_id: "<m@example.com>",
        in_reply_to: null,
        references_first: null,
        thread_id: "email_thr",
        subject: "Test",
        text_body: "Body",
        html_body: null,
        stamp_envelope_json: "{}",
        dkim_pass: true,
        dmarc_pass: true,
        auth_results_json: "{}",
        untrusted_stamp_hints_json: "{}",
      };

      await store.putQuarantine({ ...base, envelope_id: "expired_id", ttl_ms: 1 });
      await store.putQuarantine({ ...base, envelope_id: "fresh_id", ttl_ms: 48 * 60 * 60 * 1000 });
      await store.putQuarantine({ ...base, envelope_id: "settled_id", ttl_ms: 1 });
      await store.markQuarantineSettled("settled_id", "0xtx");

      const purged = await store.purgeExpiredQuarantine(Date.now() + 5_000);
      expect(purged).toBe(1);
      expect(await store.getQuarantine("expired_id")).toBeNull();
      expect((await store.getQuarantine("fresh_id"))?.payment_status).toBe("UNPAID_QUARANTINED");
      expect((await store.getQuarantine("settled_id"))?.payment_status).toBe("SETTLED");
    } finally {
      store.close();
    }
  });

  it("normalizes Postmark, Mailgun, and Resend webhook payloads and ignores spoofed X-STAMP-* headers", async () => {
    const postmark = await webhookEmailIngressAdapter.normalize({
      From: "alice@example.com",
      To: "owner@stamp.local",
      Subject: "Postmark test",
      TextBody: "Hello Postmark",
      Headers: [
        { Name: "Authentication-Results", Value: "dkim=fail; dmarc=pass" },
        { Name: "X-STAMP-DKIM", Value: "pass" },
        { Name: "X-STAMP-Paid", Value: "true" },
      ],
    });
    expect(postmark.from).toBe("alice@example.com");
    expect(postmark.dkimPass).toBe(false);
    expect(postmark.dmarcPass).toBe(true);
    expect(postmark.untrustedStampHints?.["x-stamp-paid"]).toBe("true");

    const mailgun = await webhookEmailIngressAdapter.normalize({
      sender: "bob@example.com",
      recipient: "owner@stamp.local",
      subject: "Mailgun test",
      "body-plain": "Hello Mailgun",
      "message-headers": [["Authentication-Results", "dkim=pass; dmarc=pass"]],
    });
    expect(mailgun.from).toBe("bob@example.com");
    expect(mailgun.dkimPass).toBe(true);
    expect(mailgun.dmarcPass).toBe(true);

    const resend = await webhookEmailIngressAdapter.normalize({
      type: "email.received",
      data: {
        from: "carol@example.com",
        to: ["owner@stamp.local"],
        subject: "Resend test",
        text: "Hello Resend",
        headers: { "Authentication-Results": "dkim=pass; dmarc=pass" },
      },
    });
    expect(resend.from).toBe("carol@example.com");
    expect(resend.to).toBe("owner@stamp.local");
    expect(resend.dkimPass).toBe(true);
    expect(resend.dmarcPass).toBe(true);
  });

  it("enforces Bearer and HMAC-SHA256 auth on POST /inbound/email and settles via EIP-3009", async () => {
    const store = new NodeSqliteStorageAdapter(":memory:");
    const app = createStampServerApp(makeConfig(), store);

    try {
      const rawBody = JSON.stringify({
        from: "sender@outside.example",
        to: "owner@stamp.local",
        subject: "Portable test",
        body: "Hello container!",
        dkimPass: true,
        dmarcPass: true,
      });

      // 1. Missing auth -> 401
      const noAuth = await app.request("/inbound/email", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: rawBody,
      });
      expect(noAuth.status).toBe(401);

      // 2. Bad Bearer token -> 401
      const badBearer = await app.request("/inbound/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer wrong_secret",
        },
        body: rawBody,
      });
      expect(badBearer.status).toBe(401);

      // 3. Valid HMAC-SHA256 -> 202 quarantined
      const hmacHex = createHmac("sha256", TEST_SECRET).update(rawBody).digest("hex");
      const okHmac = await app.request("/inbound/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-stamp-signature": `sha256=${hmacHex}`,
        },
        body: rawBody,
      });
      expect(okHmac.status).toBe(202);
      const okJson = (await okHmac.json()) as {
        envelope_id: string;
        status: string;
        pay_url: string;
      };
      expect(okJson.status).toBe("UNPAID_QUARANTINED");
      expect(okJson.pay_url).toContain(`/pay/${okJson.envelope_id}`);

      // 4. GET /pay/:id returns 402 + PAYMENT-REQUIRED
      const payResp = await app.request(`/pay/${okJson.envelope_id}`);
      expect(payResp.status).toBe(402);
      expect(payResp.headers.get("PAYMENT-REQUIRED")).toBeTruthy();

      // 5. POST /pay/:id/settle with valid EIP-3009 signature -> 200 SETTLED
      const paymentHeader = await makeSignedPaymentHeader(("0x" + "55".repeat(32)) as Hex);
      const settleResp = await app.request(`/pay/${okJson.envelope_id}/settle`, {
        method: "POST",
        headers: { "PAYMENT-SIGNATURE": paymentHeader },
      });
      expect(settleResp.status).toBe(200);
      const settleJson = (await settleResp.json()) as { status: string };
      expect(settleJson.status).toBe("SETTLED");

      // 6. Valid Bearer token also works for subsequent webhook
      const okBearer = await app.request("/inbound/email", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${TEST_SECRET}`,
        },
        body: rawBody,
      });
      expect(okBearer.status).toBe(202);
    } finally {
      store.close();
    }
  });
});
