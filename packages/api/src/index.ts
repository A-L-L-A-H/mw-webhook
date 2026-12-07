import { loadConfig } from './config.ts';
import { buildServer } from './server.ts';
import { createRedisQueue, createRedisDeliveryStore } from '../../worker/src/redis.ts';

const config = loadConfig();
const connection = { url: config.redisUrl };
const queue = createRedisQueue(connection, config.maxAttempts, config.retryDelayMs);
const store = createRedisDeliveryStore(connection);

const server = buildServer({ config, queue, store });

async function shutdown(): Promise<void> {
  await server.close();
  await queue.close();
  await store.close();
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());

try {
  await server.listen({ port: config.port, host: '0.0.0.0' });
} catch (error) {
  server.log.error(error);
  process.exit(1);
}
