import { buildApplication } from './app.js';
import { loadConfig } from './config.js';

async function main() {
  const config = loadConfig();
  const ctx = await buildApplication(config, { startSimulator: config.runSimulator });

  ctx.httpServer.listen(config.port, () => {
    console.log(
      `[Krikbuzz Live] listening on http://localhost:${config.port} (db=${config.databaseUrl ? 'postgres' : 'sqlite'}, pubsub=${config.redisUrl ? 'redis' : 'memory'}, instance=${config.instanceId})`
    );
  });

  const shutdown = async (signal: string) => {
    console.log(`[Krikbuzz Live] ${signal} received, shutting down gracefully...`);
    await ctx.close();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('[Krikbuzz Live] Fatal startup error:', err);
  process.exit(1);
});
