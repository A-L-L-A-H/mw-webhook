import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import type { DeliveryInput, DeliveryRecord, DeliveryStatus, DeliveryStore, QueuePort } from '../../core/src/ports.ts';

export const QUEUE_NAME = 'mw-webhook';
const DEDUPE_TTL_SECONDS = 7 * 24 * 60 * 60;

export interface RedisConnection {
  readonly url: string;
}

function createClient(connection: RedisConnection): Redis {
  return new Redis(connection.url, { maxRetriesPerRequest: null });
}

/** BullMQ-backed queue implementing the core QueuePort. */
export class BullQueue implements QueuePort {
  private readonly queue: Queue;
  private readonly connection: Redis;

  constructor(connection: RedisConnection, private readonly maxAttempts: number, private readonly retryDelayMs: number) {
    this.connection = createClient(connection);
    this.queue = new Queue(QUEUE_NAME, { connection: this.connection });
  }

  async enqueue(input: DeliveryInput): Promise<void> {
    await this.queue.add(
      'deliver',
      { deliveryId: input.id, event: input.event, consumer: input.consumer },
      {
        attempts: this.maxAttempts,
        backoff: { type: 'exponential', delay: this.retryDelayMs },
        removeOnComplete: 1000,
        removeOnFail: 5000,
      },
    );
  }

  async ping(): Promise<boolean> {
    try {
      return (await this.connection.ping()) === 'PONG';
    } catch {
      return false;
    }
  }

  async close(): Promise<void> {
    await this.queue.close();
    await this.connection.quit();
  }
}

/** Redis-backed delivery store and ingest dedupe. */
export class RedisDeliveryStore implements DeliveryStore {
  private readonly connection: Redis;

  constructor(connection: RedisConnection) {
    this.connection = createClient(connection);
  }

  async markSeen(eventId: string): Promise<boolean> {
    const result = await this.connection.set(`mw:webhook:seen:${eventId}`, '1', 'EX', DEDUPE_TTL_SECONDS, 'NX');
    return result === 'OK';
  }

  async unmarkSeen(eventId: string): Promise<void> {
    await this.connection.del(`mw:webhook:seen:${eventId}`);
  }

  async record(input: DeliveryInput, status: DeliveryStatus, attempts: number, lastError: string | null): Promise<void> {
    const key = `mw:webhook:delivery:${input.id}`;
    const now = new Date().toISOString();
    await this.connection
      .multi()
      .hset(key, {
        id: input.id,
        event_id: input.event.event_id,
        event_type: input.event.event_type,
        consumer_id: input.consumer.id,
        status,
        attempts: String(attempts),
        last_error: lastError ?? '',
        updated_at: now,
      })
      .zadd('mw:webhook:deliveries', Date.parse(now), input.id)
      .exec();
  }

  async list(filter: { consumer?: string; status?: string; limit: number }): Promise<DeliveryRecord[]> {
    const ids = await this.connection.zrevrange('mw:webhook:deliveries', 0, filter.limit * 5 - 1);
    if (ids.length === 0) return [];

    const pipeline = this.connection.pipeline();
    for (const id of ids) pipeline.hgetall(`mw:webhook:delivery:${id}`);
    const results = await pipeline.exec();
    if (!results) return [];

    const records: DeliveryRecord[] = [];
    for (const [error, value] of results) {
      if (error) continue;
      const hash = value as Record<string, string>;
      if (!hash['id']) continue;
      const record: DeliveryRecord = {
        id: hash['id'] ?? '',
        event_id: hash['event_id'] ?? '',
        event_type: hash['event_type'] ?? '',
        consumer_id: hash['consumer_id'] ?? '',
        status: (hash['status'] ?? 'pending') as DeliveryStatus,
        attempts: Number(hash['attempts'] ?? 0),
        last_error: hash['last_error'] ? hash['last_error'] : null,
        updated_at: hash['updated_at'] ?? '',
      };
      if (filter.consumer && record.consumer_id !== filter.consumer) continue;
      if (filter.status && record.status !== filter.status) continue;
      records.push(record);
      if (records.length >= filter.limit) break;
    }
    return records;
  }

  async close(): Promise<void> {
    await this.connection.quit();
  }
}

export function createRedisQueue(connection: RedisConnection, maxAttempts: number, retryDelayMs: number): BullQueue {
  return new BullQueue(connection, maxAttempts, retryDelayMs);
}

export function createRedisDeliveryStore(connection: RedisConnection): RedisDeliveryStore {
  return new RedisDeliveryStore(connection);
}
