import fs from 'node:fs';
import { createServer, type Server as HttpServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { Redis } from 'ioredis';
import type { AppConfig } from './config.js';
import { MatchSimulatorService } from './cricket/simulator.js';
import { createDbClient, type DbClient } from './db/client.js';
import { runMigrations, seedOptionalAdmin } from './db/schema.js';
import {
  MemorySlidingWindowLimiter,
  RedisSlidingWindowLimiter,
  type SlidingWindowLimiter,
} from './middleware/rateLimit.js';
import { createPubSubBus, type PubSubBus } from './realtime/pubsub.js';
import { WsHub } from './realtime/wsHub.js';
import { createAskRouter } from './routes/ask.js';
import { createAuthRouter } from './routes/auth.js';
import { createChatRouter } from './routes/chat.js';
import { createHealthRouter } from './routes/health.js';
import { createMatchesRouter } from './routes/matches.js';
import { createPredictionsRouter } from './routes/predictions.js';
import { createPushRouter } from './routes/push.js';
import { createLlmClient } from './services/ai.js';
import { createPushService } from './services/push.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface ApplicationContext {
  app: Express;
  httpServer: HttpServer;
  db: DbClient;
  pubsub: PubSubBus;
  wsHub: WsHub;
  simulator: MatchSimulatorService;
  close(): Promise<void>;
}

export async function buildApplication(
  config: AppConfig,
  options: { startSimulator?: boolean; customPubSub?: PubSubBus } = {}
): Promise<ApplicationContext> {
  const db = createDbClient({
    databaseUrl: config.databaseUrl,
    sqlitePath: config.sqlitePath,
  });
  await runMigrations(db);
  await seedOptionalAdmin(db, config);

  let rateLimitRedis: Redis | null = null;
  let limiter: SlidingWindowLimiter;
  let shieldLimiter: SlidingWindowLimiter;

  if (config.redisUrl) {
    rateLimitRedis = new Redis(config.redisUrl, { maxRetriesPerRequest: 3 });
    limiter = new RedisSlidingWindowLimiter(
      rateLimitRedis,
      config.chatRateLimitMax,
      config.chatRateLimitWindowMs
    );
    shieldLimiter = new RedisSlidingWindowLimiter(
      rateLimitRedis,
      config.chatRateLimitMax * 5,
      config.chatRateLimitWindowMs
    );
  } else {
    limiter = new MemorySlidingWindowLimiter(
      config.chatRateLimitMax,
      config.chatRateLimitWindowMs
    );
    shieldLimiter = new MemorySlidingWindowLimiter(
      config.chatRateLimitMax * 5,
      config.chatRateLimitWindowMs
    );
  }

  const pubsub = options.customPubSub ?? (await createPubSubBus(config.redisUrl, config.instanceId));
  const llm = createLlmClient(config);
  const push = createPushService(db, config);
  const simulator = new MatchSimulatorService(
    db,
    pubsub,
    llm,
    push,
    config.demoOversPerInnings,
    config.demoBallIntervalMs
  );
  await simulator.initMatches();

  const app = express();
  app.set('trust proxy', 1);
  app.use(
    helmet({
      contentSecurityPolicy: false,
    })
  );
  app.use(
    cors({
      origin: config.corsOrigin === '*' ? true : config.corsOrigin.split(',').map((s) => s.trim()),
      credentials: true,
    })
  );
  app.use(express.json({ limit: '256kb' }));

  app.use('/api', createHealthRouter());
  app.use('/api', createAuthRouter(db, config));
  app.use('/api', createMatchesRouter(db, simulator, config.jwtSecret));
  app.use('/api', createPredictionsRouter(db, config.jwtSecret));
  app.use('/api', createChatRouter({ db, pubsub, llm, limiter, shieldLimiter, jwtSecret: config.jwtSecret }));
  app.use('/api', createAskRouter(db, llm, config.jwtSecret));
  app.use('/api', createPushRouter(push, config.jwtSecret));

  // Serve built React PWA client in production / single-container deployments
  const clientDistDir = path.resolve(__dirname, '../../client/dist');
  const clientIndex = path.join(clientDistDir, 'index.html');
  if (fs.existsSync(clientIndex)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      res.sendFile(clientIndex);
    });
  }

  app.use((err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error('[API Error]', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  const httpServer = createServer(app);
  const wsHub = new WsHub(httpServer, db, pubsub);
  await wsHub.init();

  if (options.startSimulator ?? true) {
    simulator.start();
  }

  return {
    app,
    httpServer,
    db,
    pubsub,
    wsHub,
    simulator,
    async close() {
      simulator.stop();
      await wsHub.close();
      await limiter.close();
      await shieldLimiter.close();
      if (rateLimitRedis) {
        await rateLimitRedis.quit().catch(() => {});
      }
      if (!options.customPubSub) {
        await pubsub.close();
      }
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      await db.close();
    },
  };
}
