import crypto from 'node:crypto';
import {
  applyBall,
  createInitialMatchState,
  type BallInput,
  type EmittedBall,
  type MatchState,
  type WicketType,
} from '../cricket/engine.js';
import { buildMatchFactLedger } from '../cricket/ledger.js';
import type { DbClient } from '../db/client.js';
import type { PubSubBus } from '../realtime/pubsub.js';
import type { LlmClient } from '../services/ai.js';
import { enrichBallCommentaryAsync, generateInningsSummaryAsync } from '../services/commentary.js';
import { scoreCompletedOverPredictions } from '../services/predictions.js';
import type { PushService } from '../services/push.js';

const WICKET_TYPES: Exclude<WicketType, null>[] = ['caught', 'bowled', 'lbw', 'caught', 'stumped', 'run out'];

export function pickWeightedBall(state: MatchState): BallInput {
  const inn = state.activeInnings === 2 && state.innings2 ? state.innings2 : state.innings1;
  const r = Math.random();

  // Slightly higher boundary probability in death overs or chasing
  const aggroBoost = inn.completedOvers >= state.oversLimit - 3 ? 0.06 : 0;

  if (r < 0.25) return { batterRuns: 0 };
  if (r < 0.56) return { batterRuns: 1 };
  if (r < 0.67) return { batterRuns: 2 };
  if (r < 0.70) return { batterRuns: 3 };
  if (r < 0.81 + aggroBoost * 0.5) return { batterRuns: 4 };
  if (r < 0.88 + aggroBoost) return { batterRuns: 6 };
  if (r < 0.915) return { batterRuns: 0, extras: 1, extraType: 'wd' };
  if (r < 0.935) return { batterRuns: Math.random() < 0.5 ? 1 : 4, extras: 1, extraType: 'nb' };
  if (r < 0.95) return { batterRuns: 0, extras: 1, extraType: 'lb' };

  const wicketType = WICKET_TYPES[Math.floor(Math.random() * WICKET_TYPES.length)];
  return { batterRuns: 0, isWicket: true, wicketType };
}

export class MatchSimulatorService {
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;
  private readonly matchSeeds = [
    { id: 'demo', title: 'India vs Australia — Live Demo', format: 'T10', team1: 'IND', team2: 'AUS' },
    { id: 'mi-csk', title: 'Mumbai vs Chennai — Rivalry Clash', format: 'T10', team1: 'MI', team2: 'CSK' },
  ];

  constructor(
    private readonly db: DbClient,
    private readonly pubsub: PubSubBus,
    private readonly llm: LlmClient,
    private readonly push: PushService,
    private readonly oversLimit: number,
    private readonly intervalMs: number
  ) {}

  async initMatches(): Promise<void> {
    const now = new Date().toISOString();

    for (const seed of this.matchSeeds) {
      const existing = await this.db.queryOne<{ id: string }>('SELECT id FROM matches WHERE id = $1', [
        seed.id,
      ]);

      if (!existing) {
        const initialState = createInitialMatchState({
          matchId: seed.id,
          title: seed.title,
          format: seed.format,
          oversLimit: this.oversLimit,
          team1: seed.team1,
          team2: seed.team2,
          cycle: 1,
          lastSeq: 0,
        });

        await this.db.execute(
          `INSERT INTO matches (id, title, format, overs_limit, team1, team2, status, cycle, last_seq, state_json, innings_summaries_json, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, 'live', 1, 0, $7, '[]', $8, $8)`,
          [
            seed.id,
            seed.title,
            seed.format,
            this.oversLimit,
            seed.team1,
            seed.team2,
            JSON.stringify(initialState),
            now,
          ]
        );

        // Pre-bowl 14 deliveries (~2.2 overs) for `demo` so visitors immediately
        // land on a live scorecard with active batters, bowlers, and commentary.
        if (seed.id === 'demo') {
          for (let i = 0; i < 14; i++) {
            await this.bowlNextBall('demo', undefined, false);
          }
        }
      }
    }
  }

  start(): void {
    if (this.timer) return;
    const safeInterval = Math.min(Math.max(this.intervalMs, 500), 2800);
    this.timer = setInterval(() => {
      if (this.isTicking) return;
      this.isTicking = true;
      this.bowlNextBall('demo')
        .catch((err) => {
          console.error('[Simulator] tick failed:', err);
        })
        .finally(() => {
          this.isTicking = false;
        });
    }, safeInterval);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Atomically advances a match by one ball (or resets to next cycle when completed),
   * persists to DB, publishes immediately via PubSub, and fires non-blocking AI & Push tasks.
   */
  async bowlNextBall(
    matchId: string,
    customInput?: BallInput,
    broadcast = true
  ): Promise<EmittedBall> {
    const result = await this.db.transaction(async (tx) => {
      const row = await tx.queryOne<{
        id: string;
        title: string;
        format: string;
        overs_limit: number;
        team1: string;
        team2: string;
        cycle: number;
        last_seq: number;
        state_json: string;
      }>(
        'SELECT id, title, format, overs_limit, team1, team2, cycle, last_seq, state_json FROM matches WHERE id = $1',
        [matchId]
      );

      if (!row) {
        throw new Error(`Match "${matchId}" not found.`);
      }

      let state = JSON.parse(row.state_json) as MatchState;
      let cycleReset = false;

      // Loop forever for demo match (or reset on admin simulate if completed) while keeping `seq` monotonic!
      if (state.status === 'completed') {
        const nextCycle = Number(row.cycle) + 1;
        state = createInitialMatchState({
          matchId: row.id,
          title: row.title,
          format: row.format,
          oversLimit: Number(row.overs_limit),
          team1: row.team1,
          team2: row.team2,
          cycle: nextCycle,
          lastSeq: Number(row.last_seq),
        });
        cycleReset = true;
      }

      const input = customInput ?? pickWeightedBall(state);
      const ballId = crypto.randomUUID();
      const createdAt = new Date().toISOString();
      const { nextState, ball } = applyBall(state, input, ballId, createdAt);

      if (cycleReset) {
        // Keep DB compact over days of looping while retaining recent cycle for replay
        await tx.execute('DELETE FROM balls WHERE match_id = $1 AND cycle < $2', [
          matchId,
          nextState.cycle - 1,
        ]);
        await tx.execute(
          `UPDATE matches
           SET status = $1, cycle = $2, last_seq = $3, state_json = $4, innings_summaries_json = '[]', updated_at = $5
           WHERE id = $6`,
          [
            nextState.status,
            nextState.cycle,
            nextState.lastSeq,
            JSON.stringify(nextState),
            createdAt,
            matchId,
          ]
        );
      } else {
        await tx.execute(
          `UPDATE matches
           SET status = $1, cycle = $2, last_seq = $3, state_json = $4, updated_at = $5
           WHERE id = $6`,
          [
            nextState.status,
            nextState.cycle,
            nextState.lastSeq,
            JSON.stringify(nextState),
            createdAt,
            matchId,
          ]
        );
      }

      await tx.execute(
        `INSERT INTO balls (
           id, match_id, cycle, seq, innings, over_num, ball_in_over, over_label,
           runs, batter_runs, extras, extra_type, is_legal, is_wicket, wicket_type,
           batter, non_striker, bowler, commentary, scoreboard_json, created_at
         ) VALUES (
           $1, $2, $3, $4, $5, $6, $7, $8,
           $9, $10, $11, $12, $13, $14, $15,
           $16, $17, $18, $19, $20, $21
         )`,
        [
          ball.id,
          ball.matchId,
          ball.cycle,
          ball.seq,
          ball.innings,
          ball.over,
          ball.ballInOver,
          ball.overLabel,
          ball.runs,
          ball.batterRuns,
          ball.extras,
          ball.extraType,
          ball.isLegal,
          ball.isWicket,
          ball.wicketType,
          ball.batter,
          ball.nonStriker,
          ball.bowler,
          ball.commentary,
          JSON.stringify(ball.scoreboard),
          ball.createdAt,
        ]
      );

      return { ball, cycleReset };
    });

    const { ball, cycleReset } = result;

    if (broadcast) {
      if (cycleReset) {
        await this.pubsub.publish(matchId, {
          type: 'match_reset',
          matchId,
          payload: { type: 'match_reset', matchId, cycle: ball.cycle },
        });
      }

      // Immediate WS fan-out (<50ms, never blocked by AI!)
      await this.pubsub.publish(matchId, {
        type: 'ball',
        matchId,
        payload: ball,
      });
    }

    // Score completed over predictions right after DB commit
    if (ball.completedOverInfo) {
      await scoreCompletedOverPredictions({
        db: this.db,
        pubsub: this.pubsub,
        matchId,
        cycle: ball.cycle,
        innings: ball.completedOverInfo.innings,
        over: ball.completedOverInfo.over,
        totalRuns: ball.completedOverInfo.totalRuns,
      });
    }

    if (broadcast) {
      // Non-blocking async AI commentary & wicket push notifications
      void enrichBallCommentaryAsync({
        ball,
        db: this.db,
        pubsub: this.pubsub,
        llm: this.llm,
      }).catch(() => {});

      if (ball.isWicket) {
        void this.push.notifyWicketAsync(ball).catch(() => {});
      }
    }

    if (ball.inningsEnded) {
      void (async () => {
        const ledger = await buildMatchFactLedger(this.db, matchId);
        if (ledger) {
          await generateInningsSummaryAsync({
            matchId,
            innings: ball.inningsEnded!,
            ledger,
            db: this.db,
            pubsub: this.pubsub,
            llm: this.llm,
          });
        }
      })().catch(() => {});
    }

    return ball;
  }

  async resetMatch(matchId: string): Promise<MatchState> {
    const updated = await this.db.transaction(async (tx) => {
      const row = await tx.queryOne<{
        id: string;
        title: string;
        format: string;
        overs_limit: number;
        team1: string;
        team2: string;
        cycle: number;
        last_seq: number;
      }>('SELECT id, title, format, overs_limit, team1, team2, cycle, last_seq FROM matches WHERE id = $1', [
        matchId,
      ]);

      if (!row) throw new Error(`Match "${matchId}" not found.`);

      const nextCycle = Number(row.cycle) + 1;
      const freshState = createInitialMatchState({
        matchId: row.id,
        title: row.title,
        format: row.format,
        oversLimit: Number(row.overs_limit),
        team1: row.team1,
        team2: row.team2,
        cycle: nextCycle,
        lastSeq: Number(row.last_seq),
      });

      const now = new Date().toISOString();
      await tx.execute(
        `UPDATE matches
         SET status = 'live', cycle = $1, state_json = $2, innings_summaries_json = '[]', updated_at = $3
         WHERE id = $4`,
        [nextCycle, JSON.stringify(freshState), now, matchId]
      );

      return freshState;
    });

    await this.pubsub.publish(matchId, {
      type: 'match_reset',
      matchId,
      payload: { type: 'match_reset', matchId, cycle: updated.cycle },
    });

    return updated;
  }
}
