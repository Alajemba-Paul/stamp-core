/**
 * Runtime-agnostic inbound email adapter for STAMP Protocol v1.0.
 *
 * Normalizes emails from:
 *  - Cloudflare Email Routing (`ForwardableEmailMessage` + `postal-mime`)
 *  - Standard inbound HTTP webhooks (Postmark, Mailgun, Resend, or normalized JSON)
 */

export interface NormalizedInboundEmail {
  from: string;
  to: string;
  subject: string | null;
  body: string;
  htmlBody?: string | null;
  rawHeaders: Record<string, string>;
  dkimPass: boolean;
  dmarcPass: boolean;
  messageId?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
  untrustedStampHints?: Record<string, string>;
}

export interface EmailIngressAdapter<TRawInput = unknown> {
  readonly name: string;
  normalize(input: TRawInput): Promise<NormalizedInboundEmail>;
}
