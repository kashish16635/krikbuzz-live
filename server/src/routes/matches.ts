import { Router } from 'express';
import { z } from 'zod';
import {
  buildScoreboardSnapshot,
  getActiveInnings,
  getNextPredictableOver,
  type MatchState,
} from '../cricket/engine.js';
import type { MatchSimulatorService } from '../cricket/simulator.js';
import type { DbClient } from '../db/client.js';
import { createAuthMiddleware } from '../middleware/auth.js';

const simulateBodySchema = z
  .object({
    action: z.enum(['ball', 'complete_over', 'reset']).optional(),
    batterRuns: z.number().int().min(0).max(6).optional(),
    extras: z.number().int().min(0).max(5).optional(),
    extraType: z.enum(['wd', 'nb', 'b', 'lb']).nullable().optional(),
    isWicket: z.boolean().optional(),
    wicketType: z.enum(['bowled', 'caught', 'lbw', 'run out', 'stumped']).nullable().optional(),
    commentary: z.string().trim().max(220).optional(),
  })
  .optional();

function formatMatchSummary(row: {
  id: string;
  title: string;
  format: string;
  overs_limit: number;
  team1: string;
  team2: string;
  status: string;
  cycle: number;
  last_seq: number;
  state_json: string;
  innings_summaries_json: string;
}) {
  const state = JSON.parse(row.state_json) as MatchState;
  const scoreboard = buildScoreboardSnapshot(state);
  const summaries = JSON.parse(row.innings_summaries_json || '[]');

  return {
    id: row.id,
    title: row.title,
    format: row.format,
    oversLimit: Number(row.overs_limit),
    team1: row.team1,
    team2: row.team2,
    status: state.status,
    cycle: Number(row.cycle),
    lastSeq: Number(row.last_seq),
    innings: state.activeInnings,
    battingTeam: scoreboard.battingTeam,
    bowlingTeam: scoreboard.bowlingTeam,
    runs: scoreboard.runs,
    wickets: scoreboard.wickets,
    overs: scoreboard.overs,
    legalBalls: scoreboard.legalBalls,
    runRate: scoreboard.runRate,
    target: state.target,
    currentOver: scoreboard.currentOver,
    completedOvers: scoreboard.completedOvers,
    nextPredictableOver: getNextPredictableOver(state),
    resultText: state.resultText,
    scoreboard,
    inningsSummaries: summaries,
    fullCard: {
      innings1: {
        battingTeam: state.innings1.battingTeam,
        bowlingTeam: state.innings1.bowlingTeam,
        runs: state.innings1.runs,
        wickets: state.innings1.wickets,
        overs: scoreboard.innings === 1 ? scoreboard.overs : `${Math.floor(state.innings1.legalBalls / 6)}.${state.innings1.legalBalls % 6}`,
        extras: state.innings1.extras,
        batters: state.innings1.battingOrder
          .map((name) => state.innings1.batters[name])
          .filter((b) => b.balls > 0 || b.out || b.name === state.innings1.battingOrder[state.innings1.strikerIndex] || b.name === state.innings1.battingOrder[state.innings1.nonStrikerIndex]),
        bowlers: state.innings1.bowlingOrder
          .map((name) => state.innings1.bowlers[name])
          .filter((b) => b.legalBalls > 0 || b.runs > 0 || b.wickets > 0),
      },
      innings2: state.innings2
        ? {
            battingTeam: state.innings2.battingTeam,
            bowlingTeam: state.innings2.bowlingTeam,
            runs: state.innings2.runs,
            wickets: state.innings2.wickets,
            overs: `${Math.floor(state.innings2.legalBalls / 6)}.${state.innings2.legalBalls % 6}`,
            extras: state.innings2.extras,
            batters: state.innings2.battingOrder
              .map((name) => state.innings2!.batters[name])
              .filter((b) => b.balls > 0 || b.out || b.name === state.innings2!.battingOrder[state.innings2!.strikerIndex] || b.name === state.innings2!.battingOrder[state.innings2!.nonStrikerIndex]),
            bowlers: state.innings2.bowlingOrder
              .map((name) => state.innings2!.bowlers[name])
              .filter((b) => b.legalBalls > 0 || b.runs > 0 || b.wickets > 0),
          }
        : null,
    },
  };
}

export function createMatchesRouter(
  db: DbClient,
  simulator: MatchSimulatorService,
  jwtSecret: string
): Router {
  const router = Router();
  const { requireAuth, requireRole } = createAuthMiddleware(jwtSecret);

  router.get('/matches', async (_req, res) => {
    const rows = await db.query<{
      id: string;
      title: string;
      format: string;
      overs_limit: number;
      team1: string;
      team2: string;
      status: string;
      cycle: number;
      last_seq: number;
      state_json: string;
      innings_summaries_json: string;
    }>(
      `SELECT id, title, format, overs_limit, team1, team2, status, cycle, last_seq, state_json, innings_summaries_json
       FROM matches
       ORDER BY CASE WHEN id = 'demo' THEN 0 ELSE 1 END, id ASC`
    );

    res.json({ matches: rows.map(formatMatchSummary) });
  });

  router.get('/matches/:id', async (req, res) => {
    const row = await db.queryOne<{
      id: string;
      title: string;
      format: string;
      overs_limit: number;
      team1: string;
      team2: string;
      status: string;
      cycle: number;
      last_seq: number;
      state_json: string;
      innings_summaries_json: string;
    }>(
      `SELECT id, title, format, overs_limit, team1, team2, status, cycle, last_seq, state_json, innings_summaries_json
       FROM matches WHERE id = $1`,
      [req.params.id]
    );

    if (!row) {
      res.status(404).json({ error: `Match "${req.params.id}" not found.` });
      return;
    }

    res.json({ match: formatMatchSummary(row) });
  });

  router.get('/matches/:id/balls', async (req, res) => {
    const matchExists = await db.queryOne<{ id: string }>(
      'SELECT id FROM matches WHERE id = $1',
      [req.params.id]
    );
    if (!matchExists) {
      res.status(404).json({ error: `Match "${req.params.id}" not found.` });
      return;
    }

    const sinceRaw = req.query.since;
    const parsedSince = sinceRaw !== undefined ? Number(sinceRaw) : 0;
    const sinceSeq = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

    const rows = await db.query<{
      id: string;
      match_id: string;
      cycle: number;
      seq: number;
      innings: number;
      over_num: number;
      ball_in_over: number;
      over_label: string;
      runs: number;
      batter_runs: number;
      extras: number;
      extra_type: string | null;
      is_legal: number | boolean;
      is_wicket: number | boolean;
      wicket_type: string | null;
      batter: string;
      non_striker: string;
      bowler: string;
      commentary: string;
      scoreboard_json: string;
      created_at: string;
    }>(
      `SELECT id, match_id, cycle, seq, innings, over_num, ball_in_over, over_label,
              runs, batter_runs, extras, extra_type, is_legal, is_wicket, wicket_type,
              batter, non_striker, bowler, commentary, scoreboard_json, created_at
       FROM balls
       WHERE match_id = $1 AND seq > $2
       ORDER BY seq ASC`,
      [req.params.id, sinceSeq]
    );

    const balls = rows.map((row) => ({
      type: 'ball' as const,
      id: row.id,
      matchId: row.match_id,
      cycle: Number(row.cycle),
      seq: Number(row.seq),
      innings: Number(row.innings),
      over: Number(row.over_num),
      ballInOver: Number(row.ball_in_over),
      overLabel: row.over_label,
      runs: Number(row.runs),
      batterRuns: Number(row.batter_runs),
      extras: Number(row.extras),
      extraType: row.extra_type,
      isLegal: Boolean(row.is_legal),
      isWicket: Boolean(row.is_wicket),
      wicketType: row.wicket_type,
      batter: row.batter,
      nonStriker: row.non_striker,
      bowler: row.bowler,
      commentary: row.commentary,
      scoreboard: JSON.parse(row.scoreboard_json),
      createdAt: row.created_at,
    }));

    res.json({ balls });
  });

  router.post(
    '/matches/:id/simulate',
    requireAuth,
    requireRole('admin'),
    async (req, res) => {
      const matchId = String(req.params.id);
      const parsed = simulateBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid simulate payload.' });
        return;
      }

      const matchRow = await db.queryOne<{ id: string; state_json: string }>(
        'SELECT id, state_json FROM matches WHERE id = $1',
        [matchId]
      );
      if (!matchRow) {
        res.status(404).json({ error: `Match "${matchId}" not found.` });
        return;
      }

      const body = parsed.data;
      if (body?.action === 'reset') {
        const freshState = await simulator.resetMatch(matchId);
        res.json({ reset: true, cycle: freshState.cycle });
        return;
      }

      if (body?.action === 'complete_over') {
        const state = JSON.parse(matchRow.state_json) as MatchState;
        const inn = getActiveInnings(state);
        const remainingInOver = 6 - (inn.legalBalls % 6);
        const emitted = [];
        for (let i = 0; i < remainingInOver; i++) {
          const b = await simulator.bowlNextBall(matchId, { batterRuns: body.batterRuns ?? 1 });
          emitted.push(b);
          if (b.completedOverInfo || b.inningsEnded || b.matchEnded) break;
        }
        res.json({ balls: emitted, ball: emitted[emitted.length - 1] });
        return;
      }

      const customBall =
        body && body.batterRuns !== undefined
          ? {
              batterRuns: body.batterRuns,
              extras: body.extras,
              extraType: body.extraType,
              isWicket: body.isWicket,
              wicketType: body.wicketType,
              commentary: body.commentary,
            }
          : body?.isWicket
            ? {
                batterRuns: 0,
                isWicket: true,
                wicketType: body.wicketType ?? 'caught',
                commentary: body.commentary,
              }
            : undefined;

      const ball = await simulator.bowlNextBall(matchId, customBall);
      res.json({ ball });
    }
  );

  return router;
}
