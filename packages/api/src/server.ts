import { randomUUID, timingSafeEqual } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import { getProvider } from '../../core/src/providers.ts';
import { matchingConsumers } from '../../core/src/registry.ts';
import type { DeliveryStore, QueuePort } from '../../core/src/ports.ts';
import type { AppConfig } from './config.ts';

export interface ServerDeps {
  readonly config: AppConfig;
  readonly queue: QueuePort;
  readonly store: DeliveryStore;
  readonly now?: () => string;
}

function adminKeyValid(expected: string | undefined, provided: string | undefined): boolean {
  if (!expected) return true;
  if (!provided) return false;
  const left = Buffer.from(expected);
  const right = Buffer.from(provided);
  return left.length === right.length && timingSafeEqual(left, right);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
}

export function buildServer(deps: ServerDeps): FastifyInstance {
  const { config, queue, store } = deps;
  const now = deps.now ?? (() => new Date().toISOString());
  const app = Fastify({ logger: { level: config.logLevel } });

  // Capture the raw body verbatim — signatures are computed over the exact bytes.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    done(null, body);
  });

  app.post('/webhooks/:provider', async (request, reply) => {
    const { provider: providerId } = request.params as { provider: string };
    const provider = getProvider(providerId);
    const secret = config.providerSecrets[providerId];
    if (!provider || !secret) return reply.code(404).send({ error: 'unknown_provider' });

    const rawBody = typeof request.body === 'string' ? request.body : '';
    if (!rawBody) return reply.code(400).send({ error: 'invalid_json' });

    const headers = request.headers as Record<string, string | undefined>;
    const body = (() => {
      try {
        return asRecord(JSON.parse(rawBody));
      } catch {
        return undefined;
      }
    })();
    if (!body) return reply.code(400).send({ error: 'invalid_json' });

    const ctx = { rawBody, body, headers, secret, now: now() };
    if (!provider.verify(ctx)) return reply.code(401).send({ error: 'invalid_signature' });

    const event = provider.normalize(ctx);

    // Dedupe first so a provider retry never double-enqueues. Undo on enqueue failure.
    if (!(await store.markSeen(event.event_id))) {
      return reply.code(200).send({ duplicate: true });
    }

    const consumers = matchingConsumers(config.consumers, event.event_type);
    try {
      for (const consumer of consumers) {
        const delivery = { id: randomUUID(), event, consumer };
        await store.record(delivery, 'pending', 0, null);
        await queue.enqueue(delivery);
      }
    } catch (error) {
      await store.unmarkSeen(event.event_id);
      request.log.error({ err: error }, 'webhook enqueue failed');
      return reply.code(500).send({ error: 'enqueue_failed' });
    }

    return reply.code(202).send({ accepted: true, deliveries: consumers.length });
  });

  app.get('/deliveries', async (request, reply) => {
    const key = request.headers['x-admin-key'];
    if (!adminKeyValid(config.adminApiKey, typeof key === 'string' ? key : undefined)) {
      return reply.code(401).send({ error: 'unauthorized' });
    }
    const query = request.query as { consumer?: string; status?: string; limit?: string };
    const limit = Math.min(Math.max(Number(query.limit ?? 50) || 50, 1), 200);
    const deliveries = await store.list({ consumer: query.consumer, status: query.status, limit });
    return reply.send({ deliveries });
  });

  app.get('/health', async (_request, reply) => {
    const redisUp = await queue.ping().catch(() => false);
    return reply.code(redisUp ? 200 : 503).send({ ok: redisUp, redis: redisUp ? 'up' : 'down' });
  });

  return app;
}
