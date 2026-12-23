import { EventEmitter } from 'node:events';
import { Redis } from 'ioredis';

export interface RealtimeEvent {
  type: 'ball' | 'commentary' | 'chat' | 'leaderboard' | 'innings_summary' | 'match_reset';
  matchId: string;
  originInstanceId?: string;
  payload: unknown;
}

export interface PubSubBus {
  publish(matchId: string, event: RealtimeEvent): Promise<void>;
  subscribe(handler: (event: RealtimeEvent) => void): Promise<() => void>;
  close(): Promise<void>;
}

/**
 * Single-instance in-memory event bus (used locally or when REDIS_URL is unset).
 */
export class MemoryPubSubBus implements PubSubBus {
  private readonly emitter = new EventEmitter();

  constructor(private readonly instanceId: string) {
    this.emitter.setMaxListeners(100);
  }

  async publish(matchId: string, event: RealtimeEvent): Promise<void> {
    const envelope: RealtimeEvent = {
      ...event,
      matchId,
      originInstanceId: event.originInstanceId ?? this.instanceId,
    };
    this.emitter.emit('match-event', envelope);
  }

  async subscribe(handler: (event: RealtimeEvent) => void): Promise<() => void> {
    this.emitter.on('match-event', handler);
    return () => {
      this.emitter.off('match-event', handler);
    };
  }

  async close(): Promise<void> {
    this.emitter.removeAllListeners();
  }
}

/**
 * Multi-instance Redis Pub/Sub bus (G1 requirement: scales WebSocket hub across >=2 instances).
 */
export class RedisPubSubBus implements PubSubBus {
  private readonly pub: Redis;
  private readonly sub: Redis;
  private readonly channelPattern = 'krikbuzz:match:*';
  private readonly handlers = new Set<(event: RealtimeEvent) => void>();

  constructor(
    redisUrl: string,
    private readonly instanceId: string
  ) {
    this.pub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
    this.sub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });

    this.sub.on('pmessage', (_pattern, _channel, message) => {
      try {
        const parsed = JSON.parse(message) as RealtimeEvent;
        for (const handler of this.handlers) {
          handler(parsed);
        }
      } catch {
        // Ignore malformed pubsub payload
      }
    });
  }

  async init(): Promise<void> {
    await this.sub.psubscribe(this.channelPattern);
  }

  async publish(matchId: string, event: RealtimeEvent): Promise<void> {
    const envelope: RealtimeEvent = {
      ...event,
      matchId,
      originInstanceId: event.originInstanceId ?? this.instanceId,
    };
    await this.pub.publish(`krikbuzz:match:${matchId}`, JSON.stringify(envelope));
  }

  async subscribe(handler: (event: RealtimeEvent) => void): Promise<() => void> {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  async close(): Promise<void> {
    this.handlers.clear();
    await Promise.allSettled([this.sub.quit(), this.pub.quit()]);
  }
}

export async function createPubSubBus(
  redisUrl: string | null,
  instanceId: string
): Promise<PubSubBus> {
  if (!redisUrl) {
    return new MemoryPubSubBus(instanceId);
  }
  const bus = new RedisPubSubBus(redisUrl, instanceId);
  await bus.init();
  return bus;
}
