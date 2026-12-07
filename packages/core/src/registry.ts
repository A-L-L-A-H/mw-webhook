import type { Consumer } from './ports.ts';

/** Parses WEBHOOK_CONSUMERS. Fails fast on invalid JSON or missing fields. */
export function parseConsumers(raw: string | undefined): Consumer[] {
  if (!raw) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed)) throw new Error('WEBHOOK_CONSUMERS must be a JSON array');
  return parsed.map((item, index) => {
    if (!item || typeof item !== 'object') throw new Error(`consumer[${index}] must be an object`);
    const record = item as Record<string, unknown>;
    const id = record['id'];
    const url = record['url'];
    const secret = record['secret'];
    const eventTypes = record['eventTypes'];
    if (typeof id !== 'string' || !id) throw new Error(`consumer[${index}].id is required`);
    if (typeof url !== 'string' || !url) throw new Error(`consumer[${index}].url is required`);
    if (typeof secret !== 'string' || !secret) throw new Error(`consumer[${index}].secret is required`);
    if (!Array.isArray(eventTypes) || eventTypes.some((t) => typeof t !== 'string')) {
      throw new Error(`consumer[${index}].eventTypes must be a string array`);
    }
    return { id, url, secret, eventTypes: eventTypes as string[] };
  });
}

/** `*` matches all; trailing `*` matches a prefix; otherwise exact. */
export function eventMatches(patterns: readonly string[], eventType: string): boolean {
  return patterns.some((pattern) => {
    if (pattern === '*') return true;
    if (pattern.endsWith('*')) return eventType.startsWith(pattern.slice(0, -1));
    return pattern === eventType;
  });
}

export function matchingConsumers(consumers: readonly Consumer[], eventType: string): Consumer[] {
  return consumers.filter((consumer) => eventMatches(consumer.eventTypes, eventType));
}

export function findConsumer(consumers: readonly Consumer[], id: string): Consumer | undefined {
  return consumers.find((consumer) => consumer.id === id);
}
