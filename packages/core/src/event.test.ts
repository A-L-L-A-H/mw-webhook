import { describe, expect, test } from 'bun:test';
import {
  buildEvent,
  consumerIdempotencyKey,
  sha256Hex,
  signPayload,
  verifyPayloadSignature,
} from './event.ts';

describe('signature', () => {
  test('accepts a correct sha256(payload + secret) signature', () => {
    const payload = JSON.stringify({ hello: 'world' });
    const secret = 's3cr3t';
    expect(verifyPayloadSignature(payload, secret, signPayload(payload, secret))).toBe(true);
  });

  test('accepts the sha256= prefixed form', () => {
    const payload = 'body';
    const secret = 's3cr3t';
    expect(verifyPayloadSignature(payload, secret, `sha256=${signPayload(payload, secret)}`)).toBe(true);
  });

  test('rejects a wrong signature', () => {
    expect(verifyPayloadSignature('body', 's3cr3t', sha256Hex('body+other'))).toBe(false);
  });

  test('rejects malformed, empty and missing signatures', () => {
    expect(verifyPayloadSignature('body', 's3cr3t', 'not-hex')).toBe(false);
    expect(verifyPayloadSignature('body', 's3cr3t', '')).toBe(false);
    expect(verifyPayloadSignature('body', 's3cr3t', undefined)).toBe(false);
    expect(verifyPayloadSignature('body', '', signPayload('body', ''))).toBe(false);
  });

  test('signature is not HMAC: sha256(payload + secret) equals manual digest', () => {
    const payload = 'abc';
    const secret = 'key';
    expect(signPayload(payload, secret)).toBe(sha256Hex('abckey'));
  });
});

describe('buildEvent', () => {
  test('event_id is deterministic sha256 of the raw body', () => {
    const rawBody = '{"order_id":"o-1"}';
    const first = buildEvent({
      rawBody,
      eventType: 'midtrans.settlement',
      appId: 'mw-pay',
      tenantId: 't-1',
      data: { order_id: 'o-1' },
      occurredAt: '2026-12-08T00:00:00.000Z',
    });
    const second = buildEvent({
      rawBody,
      eventType: 'midtrans.settlement',
      appId: 'mw-pay',
      tenantId: 't-1',
      data: { order_id: 'o-1' },
      occurredAt: '2026-12-08T00:00:00.000Z',
    });
    expect(first.event_id).toBe(sha256Hex(rawBody));
    expect(first).toEqual(second);
  });

  test('carries the W0 envelope fields', () => {
    const event = buildEvent({
      rawBody: '{}',
      eventType: 'outbox.payment.paid',
      appId: 'mw-pay',
      tenantId: 'tenant-9',
      data: { amount: 100 },
      occurredAt: '2026-12-08T00:00:00.000Z',
    });
    expect(event.event_type).toBe('outbox.payment.paid');
    expect(event.app_id).toBe('mw-pay');
    expect(event.tenant_id).toBe('tenant-9');
    expect(event.data).toEqual({ amount: 100 });
    expect(event.occurred_at).toBe('2026-12-08T00:00:00.000Z');
  });
});

describe('consumerIdempotencyKey', () => {
  test('is stable for the same consumer and event', () => {
    const key = consumerIdempotencyKey('calo', 'evt-1');
    expect(key).toBe(consumerIdempotencyKey('calo', 'evt-1'));
    expect(key).toBe(sha256Hex('calo:evt-1'));
  });

  test('differs per consumer and per event', () => {
    expect(consumerIdempotencyKey('calo', 'evt-1')).not.toBe(consumerIdempotencyKey('mw-pay', 'evt-1'));
    expect(consumerIdempotencyKey('calo', 'evt-1')).not.toBe(consumerIdempotencyKey('calo', 'evt-2'));
  });
});
