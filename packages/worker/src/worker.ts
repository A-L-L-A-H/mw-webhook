import { createHmac } from 'node:crypto';
import { Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import type { Consumer, DeliveryStore } from '../../core/src/ports.ts';
import type { WebhookEvent } from '../../core/src/event.ts';
import { QUEUE_NAME, type RedisConnection } from './redis.ts';

export interface WebhookJobData {
  readonly deliveryId: string;
  readonly event: WebhookEvent;
  readonly consumer: Consumer;
}

export interface DeliveryWorkerHandle {
  close(): Promise<void>;
}

/** Creates a BullMQ delivery worker that signs and POSTs webhook events. */
export function createDeliveryWorker(
  connection: RedisConnection,
  store: DeliveryStore,
): DeliveryWorkerHandle {
  const workerConnection = new Redis(connection.url, { maxRetriesPerRequest: null });

  const worker = new Worker<WebhookJobData>(
    QUEUE_NAME,
    async (job: Job<WebhookJobData>) => {
      const { deliveryId, event, consumer } = job.data;
      const attempt = job.attemptsMade + 1;
      const maxAttempts = job.opts.attempts ?? 1;
      const input = { id: deliveryId, event, consumer };
      await store.record(input, 'delivering', attempt, null);

      const body = JSON.stringify(event);
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'X-MW-Event-Id': event.event_id,
        'X-MW-Event-Type': event.event_type,
        'X-MW-Delivery-Id': deliveryId,
      };
      if (consumer.secret) {
        const sig = createHmac('sha256', consumer.secret).update(body).digest('hex');
        headers['X-MW-Signature'] = `sha256=${sig}`;
      }

      try {
        const res = await fetch(consumer.url, {
          method: 'POST',
          headers,
          body,
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) {
          throw new Error(`Consumer ${consumer.id} responded with HTTP ${res.status}`);
        }
        await store.record(input, 'delivered', attempt, null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const terminal = attempt >= maxAttempts;
        await store.record(input, terminal ? 'dead' : 'failed', attempt, msg);
        throw err;
      }
    },
    { connection: workerConnection, concurrency: 5 },
  );

  return {
    async close(): Promise<void> {
      await worker.close();
      await workerConnection.quit();
    },
  };
}
