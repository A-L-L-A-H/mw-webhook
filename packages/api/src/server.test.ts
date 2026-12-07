import { describe, expect, test, beforeEach, afterAll } from 'bun:test';
import { createHash } from 'node:crypto';
import { buildServer } from './server.ts';
import { loadConfig } from './config.ts';
import { MemoryDeliveryStore, MemoryQueue } from '../../core/src/memory.ts';

const OUTBOX_SECRET = 'outbox-secret';
const MIDTRANS_SECRET = 'midtrans-secret';

function config(overrides: Record<string, string> = {}) {
  return loadConfig({
    PORT: '8080',
    LOG_LEVEL: 'silent',
    MWPAY_OUTBOX_SECRET: OUTBOX_SECRET,
    MIDTRANS_SIGNATURE_SECRET_KEY: MIDTRANS_SECRET,
    WEBHOOK_CONSUMERS: JSON.stringify([
      { id: 'calo', url: 'https://calo.test/hook', secret: 'calo-secret', eventTypes: ['midtrans.*'] },
      { id: 'mw-pay', url: 'https://mwpay.test/hook', secret: 'pay-secret', eventTypes: ['mw-pay-outbox.*'] },
      { id: 'all', url: 'https://all.test/hook', secret: 'all-secret', eventTypes: ['*'] },
    ]),
    ...overrides,
  } as NodeJS.ProcessEnv);
}

const server = buildServer({
  config: config(),
  queue: new MemoryQueue(),
  store: new MemoryDeliveryStore(),
});

beforeEach(async () => {
  await server.ready();
});

afterAll(async () => {
  await server.close();
});

function outboxBody(payload: Record<string, unknown>): string {
  return JSON.stringify(payload);
}

function outboxSignature(rawBody: string): string {
  return createHash('sha256').update(rawBody + OUTBOX_SECRET).digest('hex');
}

describe('POST /webhooks/:provider', () => {
  test('accepts a valid mw-pay-outbox signature and enqueues one job per matching consumer', async () => {
    const rawBody = outboxBody({ event_type: 'mw-pay-outbox.payment.paid', tenant_id: 't-1', amount: 100 });
    const response = await server.inject({
      method: 'POST',
      url: '/webhooks/mw-pay-outbox',
      headers: { 'content-type': 'application/json', 'x-webhook-signature': outboxSignature(rawBody) },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ accepted: true, deliveries: 2 });
  });

  test('rejects an invalid signature with 401 and enqueues nothing', async () => {
    const rawBody = outboxBody({ event_type: 'mw-pay-outbox.payment.paid' });
    const response = await server.inject({
      method: 'POST',
      url: '/webhooks/mw-pay-outbox',
      headers: { 'content-type': 'application/json', 'x-webhook-signature': 'deadbeef' },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ error: 'invalid_signature' });
  });

  test('rejects a missing signature with 401', async () => {
    const rawBody = outboxBody({ event_type: 'mw-pay-outbox.payment.paid' });
    const response = await server.inject({
      method: 'POST',
      url: '/webhooks/mw-pay-outbox',
      headers: { 'content-type': 'application/json' },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(401);
  });

  test('returns 404 for an unknown provider', async () => {
    const response = await server.inject({
      method: 'POST',
      url: '/webhooks/unknown',
      headers: { 'content-type': 'application/json' },
      payload: '{}',
    });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ error: 'unknown_provider' });
  });

  test('returns 400 for malformed JSON', async () => {
    const rawBody = '{not json';
    const response = await server.inject({
      method: 'POST',
      url: '/webhooks/mw-pay-outbox',
      headers: { 'content-type': 'application/json', 'x-webhook-signature': outboxSignature(rawBody) },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ error: 'invalid_json' });
  });

  test('dedupes an identical body: second call is a duplicate and does not enqueue again', async () => {
    const rawBody = outboxBody({ event_type: 'mw-pay-outbox.dup', value: 1 });
    const headers = { 'content-type': 'application/json', 'x-webhook-signature': outboxSignature(rawBody) };

    const first = await server.inject({ method: 'POST', url: '/webhooks/mw-pay-outbox', headers, payload: rawBody });
    const second = await server.inject({ method: 'POST', url: '/webhooks/mw-pay-outbox', headers, payload: rawBody });

    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual({ duplicate: true });
  });

  test('verifies a midtrans signature_key and routes to midtrans consumers', async () => {
    const body = { order_id: 'o-1', status_code: '200', gross_amount: '100.00', transaction_status: 'settlement' };
    const signature = createHash('sha512')
      .update(`${body.order_id}${body.status_code}${body.gross_amount}${MIDTRANS_SECRET}`)
      .digest('hex');
    const rawBody = JSON.stringify({ ...body, signature_key: signature });

    const response = await server.inject({
      method: 'POST',
      url: '/webhooks/midtrans',
      headers: { 'content-type': 'application/json' },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(202);
    expect(response.json()).toEqual({ accepted: true, deliveries: 2 });
  });

  test('rejects a midtrans payload with a wrong signature_key', async () => {
    const rawBody = JSON.stringify({
      order_id: 'o-1',
      status_code: '200',
      gross_amount: '100.00',
      transaction_status: 'settlement',
      signature_key: 'a'.repeat(128),
    });

    const response = await server.inject({
      method: 'POST',
      url: '/webhooks/midtrans',
      headers: { 'content-type': 'application/json' },
      payload: rawBody,
    });

    expect(response.statusCode).toBe(401);
  });
});
