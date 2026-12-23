import type { DbClient } from '../db/client.js';
import {
  buildScoreboardSnapshot,
  calcRunRate,
  formatOvers,
  type InningsState,
  type MatchState,
} from './engine.js';

export interface LedgerBatter {
  name: string;
  team: string;
  innings: 1 | 2;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string | null;
}

export interface LedgerBowler {
  name: string;
  team: string;
  innings: 1 | 2;
  overs: string;
  legalBalls: number;
  runs: number;
  wickets: number;
  economy: number;
}

export interface MatchFactLedger {
  matchId: string;
  title: string;
  format: string;
  oversLimit: number;
  status: 'live' | 'completed';
  cycle: number;
  activeInnings: 1 | 2;
  target: number | null;
  resultText: string | null;
  totalBallsRecorded: number;
  currentScore: {
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    requiredRuns: number | null;
    requiredRunRate: number | null;
    partnership: { runs: number; balls: number };
  };
  inningsSummaries: Array<{
    innings: 1 | 2;
    battingTeam: string;
    bowlingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
    extras: InningsState['extras'];
    totalFours: number;
    totalSixes: number;
  }>;
  batters: LedgerBatter[];
  bowlers: LedgerBowler[];
  topScorer: LedgerBatter | null;
  topWicketTaker: LedgerBowler | null;
  mostSixes: LedgerBatter | null;
  mostFours: LedgerBatter | null;
  recentBalls: Array<{
    seq: number;
    innings: number;
    overLabel: string;
    batter: string;
    bowler: string;
    runs: number;
    isWicket: boolean;
    wicketType: string | null;
    extraType: string | null;
    commentary: string;
  }>;
  allowedNumbers: string[];
}

function summarizeInningsBatters(inn: InningsState): LedgerBatter[] {
  return inn.battingOrder
    .map((name) => inn.batters[name])
    .filter((b) => b && (b.balls > 0 || b.out))
    .map((b) => ({
      name: b.name,
      team: inn.battingTeam,
      innings: inn.innings,
      runs: b.runs,
      balls: b.balls,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.strikeRate,
      out: b.out,
      dismissal: b.dismissal,
    }));
}

function summarizeInningsBowlers(inn: InningsState): LedgerBowler[] {
  return inn.bowlingOrder
    .map((name) => inn.bowlers[name])
    .filter((b) => b && (b.legalBalls > 0 || b.runs > 0 || b.wickets > 0))
    .map((b) => ({
      name: b.name,
      team: inn.bowlingTeam,
      innings: inn.innings,
      overs: b.overs,
      legalBalls: b.legalBalls,
      runs: b.runs,
      wickets: b.wickets,
      economy: b.economy,
    }));
}

function collectNumericTokens(obj: unknown, bag: Set<string>): void {
  if (typeof obj === 'number' && Number.isFinite(obj)) {
    bag.add(String(obj));
    if (Number.isInteger(obj)) {
      bag.add(`${obj}.0`);
    } else {
      bag.add(obj.toFixed(1));
      bag.add(obj.toFixed(2));
    }
    return;
  }
  if (typeof obj === 'string') {
    const matches = obj.match(/\d+(?:\.\d+)?/g);
    if (matches) {
      for (const m of matches) {
        bag.add(m);
      }
    }
    return;
  }
  if (Array.isArray(obj)) {
    for (const item of obj) collectNumericTokens(item, bag);
    return;
  }
  if (obj && typeof obj === 'object') {
    for (const value of Object.values(obj)) {
      collectNumericTokens(value, bag);
    }
  }
}

/**
 * Builds a deterministic ground-truth fact ledger strictly from stored match state
 * and persisted deliveries. All AI commentary & Q&A is anchored to this object.
 */
export async function buildMatchFactLedger(db: DbClient, matchId: string): Promise<MatchFactLedger | null> {
  const matchRow = await db.queryOne<{
    id: string;
    cycle: number;
    state_json: string;
  }>('SELECT id, cycle, state_json FROM matches WHERE id = $1', [matchId]);

  if (!matchRow) return null;

  const state = JSON.parse(matchRow.state_json) as MatchState;
  const ballRows = await db.query<{
    seq: number;
    innings: number;
    over_label: string;
    batter: string;
    bowler: string;
    runs: number;
    is_wicket: number | boolean;
    wicket_type: string | null;
    extra_type: string | null;
    commentary: string;
  }>(
    `SELECT seq, innings, over_label, batter, bowler, runs, is_wicket, wicket_type, extra_type, commentary
     FROM balls
     WHERE match_id = $1 AND cycle = $2
     ORDER BY seq DESC
     LIMIT 250`,
    [matchId, matchRow.cycle]
  );

  const snapshot = buildScoreboardSnapshot(state);
  const inningsList: InningsState[] = [state.innings1];
  if (state.innings2 && (state.innings2.legalBalls > 0 || state.innings2.runs > 0 || state.activeInnings === 2)) {
    inningsList.push(state.innings2);
  }

  const batters: LedgerBatter[] = [];
  const bowlers: LedgerBowler[] = [];
  const inningsSummaries: MatchFactLedger['inningsSummaries'] = [];

  for (const inn of inningsList) {
    const innBatters = summarizeInningsBatters(inn);
    const innBowlers = summarizeInningsBowlers(inn);
    batters.push(...innBatters);
    bowlers.push(...innBowlers);

    inningsSummaries.push({
      innings: inn.innings,
      battingTeam: inn.battingTeam,
      bowlingTeam: inn.bowlingTeam,
      runs: inn.runs,
      wickets: inn.wickets,
      overs: formatOvers(inn.legalBalls),
      runRate: calcRunRate(inn.runs, inn.legalBalls),
      extras: inn.extras,
      totalFours: innBatters.reduce((acc, b) => acc + b.fours, 0),
      totalSixes: innBatters.reduce((acc, b) => acc + b.sixes, 0),
    });
  }

  const topScorer =
    [...batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0] ?? null;
  const topWicketTaker =
    [...bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0] ?? null;
  const mostSixes =
    [...batters].filter((b) => b.sixes > 0).sort((a, b) => b.sixes - a.sixes || b.runs - a.runs)[0] ?? null;
  const mostFours =
    [...batters].filter((b) => b.fours > 0).sort((a, b) => b.fours - a.fours || b.runs - a.runs)[0] ?? null;

  const recentBalls = [...ballRows]
    .slice(0, 8)
    .reverse()
    .map((r) => ({
      seq: Number(r.seq),
      innings: Number(r.innings),
      overLabel: r.over_label,
      batter: r.batter,
      bowler: r.bowler,
      runs: Number(r.runs),
      isWicket: Boolean(r.is_wicket),
      wicketType: r.wicket_type,
      extraType: r.extra_type,
      commentary: r.commentary,
    }));

  const ledgerWithoutNums = {
    matchId: state.matchId,
    title: state.title,
    format: state.format,
    oversLimit: state.oversLimit,
    status: state.status,
    cycle: state.cycle,
    activeInnings: state.activeInnings,
    target: state.target,
    resultText: state.resultText,
    totalBallsRecorded: ballRows.length,
    currentScore: {
      battingTeam: snapshot.battingTeam,
      bowlingTeam: snapshot.bowlingTeam,
      runs: snapshot.runs,
      wickets: snapshot.wickets,
      overs: snapshot.overs,
      runRate: snapshot.runRate,
      requiredRuns: snapshot.requiredRuns,
      requiredRunRate: snapshot.requiredRunRate,
      partnership: snapshot.partnership,
    },
    inningsSummaries,
    batters,
    bowlers,
    topScorer,
    topWicketTaker,
    mostSixes,
    mostFours,
    recentBalls,
  };

  const allowedSet = new Set<string>(['0', '1', '2', '3', '4', '6', '10']);
  collectNumericTokens(ledgerWithoutNums, allowedSet);

  return {
    ...ledgerWithoutNums,
    allowedNumbers: Array.from(allowedSet),
  };
}
