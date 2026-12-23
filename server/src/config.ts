import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootEnvPath = path.resolve(__dirname, '../../../.env');
const serverEnvPath = path.resolve(__dirname, '../../.env');

if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
}
if (fs.existsSync(serverEnvPath)) {
  dotenv.config({ path: serverEnvPath, override: true });
}

export type LlmProvider = 'gemini' | 'groq' | 'openrouter' | 'openai' | 'fallback';

export interface AppConfig {
  port: number;
  nodeEnv: string;
  corsOrigin: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  databaseUrl: string | null;
  sqlitePath: string;
  redisUrl: string | null;
  instanceId: string;
  llmProvider: LlmProvider;
  geminiApiKey: string | null;
  geminiModel: string;
  groqApiKey: string | null;
  groqModel: string;
  openRouterApiKey: string | null;
  openRouterModel: string;
  openAiApiKey: string | null;
  openAiModel: string;
  demoBallIntervalMs: number;
  demoOversPerInnings: number;
  runSimulator: boolean;
  adminEmail: string | null;
  adminPassword: string | null;
  adminName: string;
  vapidSubject: string;
  vapidPublicKey: string | null;
  vapidPrivateKey: string | null;
  chatRateLimitMax: number;
  chatRateLimitWindowMs: number;
}

function resolveJwtSecret(nodeEnv: string): string {
  const configured = process.env.JWT_SECRET?.trim();
  if (configured && configured !== 'change-this-to-a-long-random-secret-in-production') {
    return configured;
  }
  if (nodeEnv === 'production') {
    throw new Error('JWT_SECRET must be configured with a strong secret in production.');
  }
  // Ephemeral secret per dev/test process avoids hardcoded secrets in source control.
  return process.env.TEST_JWT_SECRET || crypto.randomBytes(32).toString('hex');
}

function detectLlmProvider(): LlmProvider {
  const explicit = process.env.LLM_PROVIDER?.trim().toLowerCase();
  if (explicit === 'gemini' || explicit === 'groq' || explicit === 'openrouter' || explicit === 'openai' || explicit === 'fallback') {
    return explicit;
  }
  if (process.env.GEMINI_API_KEY?.trim()) return 'gemini';
  if (process.env.GROQ_API_KEY?.trim()) return 'groq';
  if (process.env.OPENROUTER_API_KEY?.trim()) return 'openrouter';
  if (process.env.OPENAI_API_KEY?.trim()) return 'openai';
  return 'fallback';
}

export function loadConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const nodeEnv = overrides.nodeEnv ?? process.env.NODE_ENV ?? 'development';
  const defaultSqlite = path.resolve(__dirname, '../../../data/krikbuzz.db');

  return {
    port: Number(process.env.PORT ?? 4000),
    nodeEnv,
    corsOrigin: process.env.CORS_ORIGIN ?? '*',
    jwtSecret: resolveJwtSecret(nodeEnv),
    jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '7d',
    databaseUrl: process.env.DATABASE_URL?.trim() || null,
    sqlitePath: process.env.SQLITE_PATH?.trim() || defaultSqlite,
    redisUrl: process.env.REDIS_URL?.trim() || null,
    instanceId: process.env.INSTANCE_ID?.trim() || `api-${process.pid}`,
    llmProvider: detectLlmProvider(),
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || null,
    geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-2.0-flash',
    groqApiKey: process.env.GROQ_API_KEY?.trim() || null,
    groqModel: process.env.GROQ_MODEL?.trim() || 'llama-3.1-8b-instant',
    openRouterApiKey: process.env.OPENROUTER_API_KEY?.trim() || null,
    openRouterModel: process.env.OPENROUTER_MODEL?.trim() || 'google/gemini-2.0-flash-001',
    openAiApiKey: process.env.OPENAI_API_KEY?.trim() || null,
    openAiModel: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
    demoBallIntervalMs: Number(process.env.DEMO_BALL_INTERVAL_MS ?? 2500),
    demoOversPerInnings: Number(process.env.DEMO_OVERS_PER_INNINGS ?? 10),
    runSimulator: process.env.RUN_SIMULATOR !== 'false',
    adminEmail: process.env.ADMIN_EMAIL?.trim() || null,
    adminPassword: process.env.ADMIN_PASSWORD?.trim() || null,
    adminName: process.env.ADMIN_NAME?.trim() || 'Match Admin',
    vapidSubject: process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@krikbuzz.live',
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY?.trim() || null,
    vapidPrivateKey: process.env.VAPID_PRIVATE_KEY?.trim() || null,
    chatRateLimitMax: Number(process.env.CHAT_RATE_LIMIT_MAX ?? 5),
    chatRateLimitWindowMs: Number(process.env.CHAT_RATE_LIMIT_WINDOW_MS ?? 10_000),
    ...overrides,
  };
}
