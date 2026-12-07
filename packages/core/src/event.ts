import { createHash, timingSafeEqual } from 'node:crypto';

/** Canonical event envelope delivered to consumers. */
export interface WebhookEvent {
  readonly event_id: string;
  readonly event_type: string;
  readonly app_id: string;
  readonly tenant_id: string;
  readonly data: unknown;
  readonly occurred_at: string;
}

export function sha256Hex(input: string): string {
  return createHash('sha256').update(input).digest('hex');
}

/** Contract: sha256(payload + secret) — not HMAC. */
export function signPayload(payload: string, secret: string): string {
  return sha256Hex(payload + secret);
}

export function timingSafeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a.toLowerCase(), 'utf8');
  const right = Buffer.from(b.toLowerCase(), 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/** Accepts `sha256=<hex>` or bare hex. Returns false on any malformed value. */
export function verifyPayloadSignature(payload: string, secret: string, provided: string | undefined): boolean {
  if (!provided || !secret) return false;
  const normalized = provided.startsWith('sha256=') ? provided.slice('sha256='.length) : provided;
  if (!/^[0-9a-f]{64}$/i.test(normalized)) return false;
  return timingSafeEqualHex(normalized, signPayload(payload, secret));
}

export interface BuildEventInput {
  readonly rawBody: string;
  readonly eventType: string;
  readonly appId: string;
  readonly tenantId: string;
  readonly data: unknown;
  readonly occurredAt: string;
}

/** event_id is sha256(rawBody) so a provider retry of the same body dedupes. */
export function buildEvent(input: BuildEventInput): WebhookEvent {
  return {
    event_id: sha256Hex(input.rawBody),
    event_type: input.eventType,
    app_id: input.appId,
    tenant_id: input.tenantId,
    data: input.data,
    occurred_at: input.occurredAt,
  };
}

/** Stable per consumer + event, so retries carry the same Idempotency-Key. */
export function consumerIdempotencyKey(consumerId: string, eventId: string): string {
  return sha256Hex(`${consumerId}:${eventId}`);
}
