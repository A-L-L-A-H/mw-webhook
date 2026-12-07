import { parseConsumers } from '../../core/src/registry.ts';
import type { Consumer } from '../../core/src/ports.ts';

export interface AppConfig {
  readonly port: number;
  readonly logLevel: string;
  readonly redisUrl: string;
  readonly adminApiKey?: string;
  readonly consumers: Consumer[];
  readonly providerSecrets: Record<string, string>;
  readonly maxAttempts: number;
  readonly retryDelayMs: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const midtransSecret = env.MIDTRANS_SIGNATURE_SECRET_KEY || env.MIDTRANS_SERVER_KEY || '';
  const providerSecrets: Record<string, string> = {};
  if (env.MWPAY_OUTBOX_SECRET) providerSecrets['mw-pay-outbox'] = env.MWPAY_OUTBOX_SECRET;
  if (midtransSecret) providerSecrets['midtrans'] = midtransSecret;

  return {
    port: Number(env.PORT ?? 8080),
    logLevel: env.LOG_LEVEL ?? 'info',
    redisUrl: env.REDIS_URL ?? 'redis://127.0.0.1:6379',
    adminApiKey: env.ADMIN_API_KEY || undefined,
    consumers: parseConsumers(env.WEBHOOK_CONSUMERS),
    providerSecrets,
    maxAttempts: Number(env.MAX_ATTEMPTS ?? 5),
    retryDelayMs: Number(env.RETRY_DELAY_MS ?? 1000),
  };
}
