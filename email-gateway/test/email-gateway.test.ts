import { describe, expect, it } from "vitest";
import { env } from "cloudflare:workers";
import {
  listDurableObjectIds,
  runDurableObjectAlarm,
  runInDurableObject,
} from "cloudflare:test";
import worker, {
  extractUntrustedStampHints,
  parseAuthenticationResults,
  type Env,
  type QuarantineDO,
} from "../src/index";

const encoder = new TextEncoder();

function buildRawMimeEmail(options: {
  from: string;
  to: string;
  subject: string;
  messageId: string;
  authResults?: string;
  extraHeaders?: Record<string, string>;
  textBody: string;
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

  if (options.attachment) {
    const attB64 = btoa(options.attachment.content);
    lines.push(
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      "",
      `--${boundary}`,
      `Content-Type: text/plain; charset="utf-8"`,
      "",
      options.textBody,
      `--${boundary}`,
      `Content-Type: ${options.attachment.contentType}; name="${options.attachment.filename}"`,
      `Content-Disposition: attachment; filename="${options.attachment.filename}"`,
      `Content-Transfer-Encoding: base64`,
      "",
      attB64,
      `--${boundary}--`,
      ""
    );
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
}): ForwardableEmailMessage {
  return {
    from: params.from,
    to: params.to,
    headers: params.headers,
    raw: params.raw,
    rawSize: 0,
    setReject: (reason: string) => {
      throw new Error(`setReject called: ${reason}`);
    },
    forward: async () => {},
    reply: async () => {},
  } as unknown as ForwardableEmailMessage;
}

const dummyCtx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

describe("STAMP email-gateway (Sprint 2B)", () => {
  it("parses MIME body & attachments with postal-mime, checks DKIM/DMARC, isolates X-STAMP-* hints, schedules 48h alarm, and purges on alarm", async () => {
    const typedEnv = env as unknown as Env;
    const beforeIds = new Set(
      (await listDurableObjectIds(typedEnv.QUARANTINE_DO)).map((id) =>
        id.toString()
      )
    );

    const { raw, headers } = buildRawMimeEmail({
      from: "sender@example.com",
      to: "owner@stamp.test",
      subject: "Quarterly invoice",
      messageId: "<inv-001@example.com>",
      authResults:
        "mx.cloudflare.net; dkim=pass header.d=example.com; dmarc=pass action=none header.from=example.com",
      extraHeaders: {
        "X-STAMP-Same-Owner": "true",
        "X-STAMP-Paid": "true",
        "X-STAMP-Trust": "owner_verified",
      },
      textBody: "Hello from SMTP with an attachment.",
      attachment: {
        filename: "invoice.txt",
        contentType: "text/plain",
        content: "INV-2026-001",
      },
    });

    const beforeMs = Date.now();
    await worker.email(
      makeEmailMessage({
        from: "sender@example.com",
        to: "owner@stamp.test",
        raw,
        headers,
      }),
      typedEnv,
      dummyCtx
    );

    const afterIds = await listDurableObjectIds(typedEnv.QUARANTINE_DO);
    const createdId = afterIds.find((id) => !beforeIds.has(id.toString()));
    expect(createdId).toBeDefined();

    const stub = typedEnv.QUARANTINE_DO.get(
      createdId!
    ) as unknown as DurableObjectStub<QuarantineDO>;

    const record = await runInDurableObject(stub, async (instance, state) => {
      const row = state.storage.sql
        .exec<{ envelope_id: string }>(
          "SELECT envelope_id FROM quarantine_entries LIMIT 1"
        )
        .one();
      const alarm = await state.storage.getAlarm();
      return {
        entry: instance.getQuarantineRecord(row.envelope_id),
        alarm,
      };
    });

    expect(record.entry).not.toBeNull();
    const entry = record.entry!;
    expect(entry.subject).toBe("Quarterly invoice");
    expect(entry.text_body?.trim()).toBe("Hello from SMTP with an attachment.");
    expect(entry.attachments.length).toBe(1);
    expect(entry.attachments[0].filename).toBe("invoice.txt");
    expect(atob(entry.attachments[0].content_base64)).toBe("INV-2026-001");

    // Authentication-Results strictly verified.
    expect(entry.dkim_pass).toBe(true);
    expect(entry.dmarc_pass).toBe(true);

    // X-STAMP-* headers strictly quarantined as untrusted hints; never promote trust/payment.
    expect(entry.trust_level).toBe("untrusted_external");
    expect(entry.payment_status).toBe("UNPAID_QUARANTINED");
    expect(entry.untrusted_stamp_hints["x-stamp-same-owner"]).toBe("true");
    expect(entry.untrusted_stamp_hints["x-stamp-paid"]).toBe("true");
    expect(entry.untrusted_stamp_hints["x-stamp-trust"]).toBe("owner_verified");

    // 48-hour alarm scheduled.
    const expected48h = 48 * 60 * 60 * 1000;
    expect(record.alarm).not.toBeNull();
    expect(record.alarm! - beforeMs).toBeGreaterThanOrEqual(expected48h - 5_000);
    expect(record.alarm! - beforeMs).toBeLessThanOrEqual(expected48h + 60_000);

    // HTTP GET inspection works.
    const getResp = await worker.fetch(
      new Request(`https://gateway.local/v1/quarantine/${entry.envelope_id}`),
      typedEnv,
      dummyCtx
    );
    expect(getResp.status).toBe(200);
    const getJson = (await getResp.json()) as { ok: boolean; record: { envelope_id: string } };
    expect(getJson.ok).toBe(true);
    expect(getJson.record.envelope_id).toBe(entry.envelope_id);

    // Triggering the 48h alarm purges entry + attachments completely.
    const alarmRan = await runDurableObjectAlarm(stub);
    expect(alarmRan).toBe(true);

    const afterPurge = await runInDurableObject(stub, (_instance, state) => {
      const entries = state.storage.sql
        .exec<{ c: number }>("SELECT COUNT(*) as c FROM quarantine_entries")
        .one().c;
      const attachments = state.storage.sql
        .exec<{ c: number }>("SELECT COUNT(*) as c FROM quarantine_attachments")
        .one().c;
      return { entries, attachments };
    });
    expect(afterPurge.entries).toBe(0);
    expect(afterPurge.attachments).toBe(0);
  });

  it("marks dkim_pass/dmarc_pass false when Authentication-Results fails or is missing, even if X-STAMP-* claims pass", () => {
    const headers = [
      { key: "Authentication-Results", value: "mx.cloudflare.net; dkim=fail; dmarc=fail" },
      { key: "X-STAMP-DKIM", value: "pass" },
      { key: "X-STAMP-DMARC", value: "pass" },
      { key: "X-STAMP-Paid", value: "true" },
    ];
    const auth = parseAuthenticationResults(headers);
    expect(auth.dkim_pass).toBe(false);
    expect(auth.dmarc_pass).toBe(false);

    const hints = extractUntrustedStampHints(headers);
    expect(hints).toEqual({
      "x-stamp-dkim": "pass",
      "x-stamp-dmarc": "pass",
      "x-stamp-paid": "true",
    });
  });

  it("exposes /health confirming isolation from InboxDO and 48h TTL", async () => {
    const resp = await worker.fetch(
      new Request("https://gateway.local/health"),
      env as unknown as Env,
      dummyCtx
    );
    expect(resp.status).toBe(200);
    const json = (await resp.json()) as {
      ok: boolean;
      service: string;
      quarantine_ttl_hours: number;
      isolated_from_inbox_do: boolean;
    };
    expect(json.ok).toBe(true);
    expect(json.service).toBe("stamp-email-gateway");
    expect(json.quarantine_ttl_hours).toBe(48);
    expect(json.isolated_from_inbox_do).toBe(true);
  });
});
