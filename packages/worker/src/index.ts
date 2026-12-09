import { loadConfig } from '../../api/src/config.ts';
import { createRedisDeliveryStore } from './redis.ts';
import { createDeliveryWorker } from './worker.ts';

const config = loadConfig();
const connection = { url: config.redisUrl };
const store = createRedisDeliveryStore(connection);
const worker = createDeliveryWorker(connection, store);

async function shutdown(): Promise<void> {
  await worker.close();
  await store.close();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
