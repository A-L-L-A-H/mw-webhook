import type { DeliveryInput, DeliveryRecord, DeliveryStatus, DeliveryStore, QueuePort } from './ports.ts';

/** In-memory queue for tests and local runs without Redis. */
export class MemoryQueue implements QueuePort {
  readonly jobs: DeliveryInput[] = [];

  async enqueue(input: DeliveryInput): Promise<void> {
    this.jobs.push(input);
  }

  async ping(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {}
}

export class MemoryDeliveryStore implements DeliveryStore {
  private readonly seen = new Set<string>();
  private readonly records = new Map<string, DeliveryRecord>();

  async markSeen(eventId: string): Promise<boolean> {
    if (this.seen.has(eventId)) return false;
    this.seen.add(eventId);
    return true;
  }

  async unmarkSeen(eventId: string): Promise<void> {
    this.seen.delete(eventId);
  }

  async record(input: DeliveryInput, status: DeliveryStatus, attempts: number, lastError: string | null): Promise<void> {
    this.records.set(input.id, {
      id: input.id,
      event_id: input.event.event_id,
      event_type: input.event.event_type,
      consumer_id: input.consumer.id,
      status,
      attempts,
      last_error: lastError,
      updated_at: new Date().toISOString(),
    });
  }

  async list(filter: { consumer?: string; status?: string; limit: number }): Promise<DeliveryRecord[]> {
    const all = [...this.records.values()].sort((a, b) => b.updated_at.localeCompare(a.updated_at));
    return all
      .filter((record) => (filter.consumer ? record.consumer_id === filter.consumer : true))
      .filter((record) => (filter.status ? record.status === filter.status : true))
      .slice(0, filter.limit);
  }
}
