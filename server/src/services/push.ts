import crypto from 'node:crypto';
import webPush from 'web-push';
import type { AppConfig } from '../config.js';
import type { EmittedBall } from '../cricket/engine.js';
import type { DbClient } from '../db/client.js';

export interface PushService {
  readonly publicKey: string;
  subscribe(params: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
    userId: string | null;
    matchId: string;
  }): Promise<void>;
  notifyWicketAsync(ball: EmittedBall): Promise<void>;
}

export function createPushService(db: DbClient, config: AppConfig): PushService {
  const keys =
    config.vapidPublicKey && config.vapidPrivateKey
      ? { publicKey: config.vapidPublicKey, privateKey: config.vapidPrivateKey }
      : webPush.generateVAPIDKeys();

  webPush.setVapidDetails(config.vapidSubject, keys.publicKey, keys.privateKey);

  return {
    publicKey: keys.publicKey,

    async subscribe({ endpoint, keys: subKeys, userId, matchId }): Promise<void> {
      const now = new Date().toISOString();
      await db.execute(
        `INSERT INTO push_subscriptions (id, endpoint, keys_json, user_id, match_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (endpoint) DO UPDATE SET
           keys_json = EXCLUDED.keys_json,
           user_id = EXCLUDED.user_id,
           match_id = EXCLUDED.match_id`,
        [crypto.randomUUID(), endpoint, JSON.stringify(subKeys), userId, matchId, now]
      );
    },

    async notifyWicketAsync(ball: EmittedBall): Promise<void> {
      if (!ball.isWicket) return;

      const subs = await db.query<{ id: string; endpoint: string; keys_json: string }>(
        'SELECT id, endpoint, keys_json FROM push_subscriptions WHERE match_id = $1 OR match_id = $2',
        [ball.matchId, '*']
      );
      if (subs.length === 0) return;

      const payload = JSON.stringify({
        title: `WICKET! ${ball.scoreboard.battingTeam} ${ball.scoreboard.runs}/${ball.scoreboard.wickets}`,
        body: `${ball.batter} is ${ball.wicketType || 'out'} off ${ball.bowler} (${ball.overLabel} ov)`,
        matchId: ball.matchId,
        seq: ball.seq,
        url: `/?match=${encodeURIComponent(ball.matchId)}`,
      });

      await Promise.allSettled(
        subs.map(async (sub) => {
          try {
            await webPush.sendNotification(
              {
                endpoint: sub.endpoint,
                keys: JSON.parse(sub.keys_json),
              },
              payload
            );
          } catch (err: unknown) {
            const status = (err as { statusCode?: number }).statusCode;
            if (status === 404 || status === 410) {
              await db.execute('DELETE FROM push_subscriptions WHERE id = $1', [sub.id]);
            }
          }
        })
      );
    },
  };
}
