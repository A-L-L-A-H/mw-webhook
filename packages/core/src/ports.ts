import type { WebhookEvent } from './event.ts';

/** A consumer registered to receive selected event types. */
export interface Consumer {
  readonly id: string;
  readonly url: string;
  readonly secret: string;
  readonly eventTypes: readonly string[];
}

export type DeliveryStatus = 'pending' | 'delivering' | 'delivered' | 'failed' | 'dead';

export interface DeliveryRecord {
  readonly id: string;
  readonly event_id: string;
  readonly event_type: string;
  readonly consumer_id: string;
  readonly status: DeliveryStatus;
  readonly attempts: number;
  readonly last_error: string | null;
  readonly updated_at: string;
}

export interface DeliveryInput {
  readonly id: string;
  readonly event: WebhookEvent;
  readonly consumer: Consumer;
}

/** Queue abstraction so the API can be tested without Redis. */
export interface QueuePort {
  enqueue(input: DeliveryInput): Promise<void>;
  ping(): Promise<boolean>;
  close(): Promise<void>;
}

/** Delivery state store, backed by Redis in production. */
export interface DeliveryStore {
  /** Returns false when the event was already seen (dedupe). */
  markSeen(eventId: string): Promise<boolean>;
  /** Removes the dedupe marker when ingest fails after marking. */
  unmarkSeen(eventId: string): Promise<void>;
  record(input: DeliveryInput, status: DeliveryStatus, attempts: number, lastError: string | null): Promise<void>;
  list(filter: { consumer?: string; status?: string; limit: number }): Promise<DeliveryRecord[]>;
}
