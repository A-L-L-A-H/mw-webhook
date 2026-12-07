import { createHash, timingSafeEqual } from 'node:crypto';
import { buildEvent, verifyPayloadSignature, type WebhookEvent } from './event.ts';

export interface ProviderContext {
  readonly rawBody: string;
  readonly body: Record<string, unknown>;
  readonly headers: Record<string, string | undefined>;
  readonly secret: string;
  readonly now: string;
}

export interface Provider {
  readonly id: string;
  /** Returns false when the signature does not match. */
  verify(ctx: ProviderContext): boolean;
  /** Normalizes the provider payload into the W0 envelope. */
  normalize(ctx: ProviderContext): WebhookEvent;
}

function stringField(body: Record<string, unknown>, key: string): string {
  const value = body[key];
  return typeof value === 'string' ? value : '';
}

/** mw-pay outbox: sha256(rawBody + secret) in X-Webhook-Signature. */
export const mwPayOutboxProvider: Provider = {
  id: 'mw-pay-outbox',
  verify(ctx) {
    const provided = ctx.headers['x-webhook-signature'] ?? ctx.headers['x-mw-pay-signature'];
    return verifyPayloadSignature(ctx.rawBody, ctx.secret, provided);
  },
  normalize(ctx) {
    const body = ctx.body;
    return buildEvent({
      rawBody: ctx.rawBody,
      eventType: stringField(body, 'event_type') || 'mw-pay-outbox.event',
      appId: stringField(body, 'app_id') || 'mw-pay',
      tenantId: stringField(body, 'tenant_id'),
      data: body['data'] ?? body,
      occurredAt: stringField(body, 'occurred_at') || ctx.now,
    });
  },
};

/** Midtrans: signature_key = sha512(order_id + status_code + gross_amount + server_key). */
export const midtransProvider: Provider = {
  id: 'midtrans',
  verify(ctx) {
    const provided = stringField(ctx.body, 'signature_key');
    if (!provided || !ctx.secret) return false;
    const expected = createHash('sha512')
      .update(
        `${stringField(ctx.body, 'order_id')}${stringField(ctx.body, 'status_code')}${stringField(ctx.body, 'gross_amount')}${ctx.secret}`,
      )
      .digest('hex');
    const left = Buffer.from(provided.toLowerCase(), 'utf8');
    const right = Buffer.from(expected, 'utf8');
    return left.length === right.length && timingSafeEqual(left, right);
  },
  normalize(ctx) {
    const body = ctx.body;
    const status = stringField(body, 'transaction_status');
    return buildEvent({
      rawBody: ctx.rawBody,
      eventType: status ? `midtrans.${status}` : 'midtrans.notification',
      appId: stringField(body, 'app_id') || 'mw-pay',
      tenantId: stringField(body, 'tenant_id'),
      data: body['data'] ?? body,
      occurredAt: stringField(body, 'occurred_at') || ctx.now,
    });
  },
};

export const providers: Record<string, Provider> = {
  'mw-pay-outbox': mwPayOutboxProvider,
  midtrans: midtransProvider,
};

export function getProvider(id: string): Provider | undefined {
  return providers[id];
}
