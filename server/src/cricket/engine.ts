export type ExtraType = 'wd' | 'nb' | 'b' | 'lb' | null;
export type WicketType = 'bowled' | 'caught' | 'lbw' | 'run out' | 'stumped' | null;

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string | null;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}

export interface InningsState {
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  battingOrder: string[];
  bowlingOrder: string[];
  runs: number;
  wickets: number;
  legalBalls: number;
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
    total: number;
  };
  startedOver: number;
  completedOvers: number;
  currentOverRuns: number;
  strikerIndex: number;
  nonStrikerIndex: number;
  nextBatterIndex: number;
  bowlerIndex: number;
  batters: Record<string, BatterStats>;
  bowlers: Record<string, BowlerStats>;
  partnershipRuns: number;
  partnershipBalls: number;
}

export interface MatchState {
  matchId: string;
  title: string;
  format: string;
  oversLimit: number;
  team1: string;
  team2: string;
  status: 'live' | 'completed';
  cycle: number;
  lastSeq: number;
  activeInnings: 1 | 2;
  target: number | null;
  resultText: string | null;
  innings1: InningsState;
  innings2: InningsState | null;
  recentBalls: Array<{
    seq: number;
    overLabel: string;
    label: string;
    runs: number;
    isWicket: boolean;
    extraType: ExtraType;
  }>;
}

export interface BallInput {
  batterRuns: number;
  extras?: number;
  extraType?: ExtraType;
  isWicket?: boolean;
  wicketType?: WicketType;
  commentary?: string;
}

export interface ScoreboardSnapshot {
  matchId: string;
  title: string;
  status: 'live' | 'completed';
  cycle: number;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
  requiredRuns: number | null;
  requiredRunRate: number | null;
  currentOver: number;
  completedOvers: number;
  nextPredictableOver: number | null;
  resultText: string | null;
  batters: Array<BatterStats & { onStrike: boolean }>;
  bowler: BowlerStats;
  partnership: { runs: number; balls: number };
  recentBalls: MatchState['recentBalls'];
  innings1Summary?: {
    battingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
  };
}

export interface EmittedBall {
  type: 'ball';
  id: string;
  matchId: string;
  cycle: number;
  seq: number;
  innings: 1 | 2;
  over: number;
  ballInOver: number;
  overLabel: string;
  runs: number;
  batterRuns: number;
  extras: number;
  extraType: ExtraType;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: WicketType;
  batter: string;
  nonStriker: string;
  bowler: string;
  commentary: string;
  scoreboard: ScoreboardSnapshot;
  completedOverInfo: { innings: 1 | 2; over: number; totalRuns: number } | null;
  inningsEnded: 1 | 2 | null;
  matchEnded: boolean;
  createdAt: string;
}

export const TEAM_ROSTERS: Record<string, { batters: string[]; bowlers: string[] }> = {
  IND: {
    batters: [
      'R. Sharma', 'Y. Jaiswal', 'V. Kohli', 'S. Yadav', 'R. Pant',
      'H. Pandya', 'R. Jadeja', 'A. Patel', 'K. Yadav', 'J. Bumrah', 'A. Singh',
    ],
    bowlers: ['J. Bumrah', 'A. Singh', 'H. Pandya', 'K. Yadav', 'A. Patel'],
  },
  AUS: {
    batters: [
      'T. Head', 'M. Marsh', 'S. Smith', 'G. Maxwell', 'M. Stoinis',
      'T. David', 'M. Wade', 'P. Cummins', 'M. Starc', 'A. Zampa', 'J. Hazlewood',
    ],
    bowlers: ['M. Starc', 'J. Hazlewood', 'P. Cummins', 'A. Zampa', 'G. Maxwell'],
  },
  MI: {
    batters: [
      'R. Sharma', 'I. Kishan', 'S. Yadav', 'T. Varma', 'H. Pandya',
      'T. David', 'N. Wadhera', 'G. Coetzee', 'P. Chawla', 'J. Bumrah', 'A. Madhwal',
    ],
    bowlers: ['J. Bumrah', 'G. Coetzee', 'H. Pandya', 'P. Chawla', 'A. Madhwal'],
  },
  CSK: {
    batters: [
      'R. Gaikwad', 'R. Ravindra', 'A. Rahane', 'S. Dube', 'D. Mitchell',
      'M. Dhoni', 'R. Jadeja', 'S. Thakur', 'D. Chahar', 'M. Pathirana', 'M. Theekshana',
    ],
    bowlers: ['D. Chahar', 'M. Pathirana', 'R. Jadeja', 'M. Theekshana', 'S. Thakur'],
  },
};

export function formatOvers(legalBalls: number): string {
  const completed = Math.floor(legalBalls / 6);
  const balls = legalBalls % 6;
  return `${completed}.${balls}`;
}

export function calcRunRate(runs: number, legalBalls: number): number {
  if (legalBalls <= 0) return 0;
  return Number(((runs * 6) / legalBalls).toFixed(2));
}

function createInningsState(innings: 1 | 2, battingTeam: string, bowlingTeam: string): InningsState {
  const batRoster = TEAM_ROSTERS[battingTeam]?.batters ?? TEAM_ROSTERS.IND.batters;
  const bowlRoster = TEAM_ROSTERS[bowlingTeam]?.bowlers ?? TEAM_ROSTERS.AUS.bowlers;

  const batters: Record<string, BatterStats> = {};
  for (const name of batRoster) {
    batters[name] = {
      name,
      runs: 0,
      balls: 0,
      fours: 0,
      sixes: 0,
      strikeRate: 0,
      out: false,
      dismissal: null,
    };
  }

  const bowlers: Record<string, BowlerStats> = {};
  for (const name of bowlRoster) {
    bowlers[name] = {
      name,
      legalBalls: 0,
      overs: '0.0',
      runs: 0,
      wickets: 0,
      economy: 0,
    };
  }

  return {
    innings,
    battingTeam,
    bowlingTeam,
    battingOrder: [...batRoster],
    bowlingOrder: [...bowlRoster],
    runs: 0,
    wickets: 0,
    legalBalls: 0,
    extras: { wides: 0, noBalls: 0, byes: 0, legByes: 0, total: 0 },
    startedOver: 0,
    completedOvers: 0,
    currentOverRuns: 0,
    strikerIndex: 0,
    nonStrikerIndex: 1,
    nextBatterIndex: 2,
    bowlerIndex: 0,
    batters,
    bowlers,
    partnershipRuns: 0,
    partnershipBalls: 0,
  };
}

export function createInitialMatchState(options: {
  matchId: string;
  title: string;
  format?: string;
  oversLimit?: number;
  team1?: string;
  team2?: string;
  cycle?: number;
  lastSeq?: number;
}): MatchState {
  const team1 = options.team1 ?? 'IND';
  const team2 = options.team2 ?? 'AUS';
  return {
    matchId: options.matchId,
    title: options.title,
    format: options.format ?? 'T10',
    oversLimit: options.oversLimit ?? 10,
    team1,
    team2,
    status: 'live',
    cycle: options.cycle ?? 1,
    lastSeq: options.lastSeq ?? 0,
    activeInnings: 1,
    target: null,
    resultText: null,
    innings1: createInningsState(1, team1, team2),
    innings2: null,
    recentBalls: [],
  };
}

export function getActiveInnings(state: MatchState): InningsState {
  return state.activeInnings === 2 && state.innings2 ? state.innings2 : state.innings1;
}

export function getNextPredictableOver(state: MatchState): number | null {
  if (state.status === 'completed') return null;
  const inn = getActiveInnings(state);
  const next = inn.startedOver + 1;
  return next <= state.oversLimit ? next : null;
}

export function buildScoreboardSnapshot(
  state: MatchState,
  inningsOverride?: InningsState
): ScoreboardSnapshot {
  const inn = inningsOverride ?? getActiveInnings(state);
  const strikerName = inn.battingOrder[inn.strikerIndex];
  const nonStrikerName = inn.battingOrder[inn.nonStrikerIndex];
  const bowlerName = inn.bowlingOrder[inn.bowlerIndex];

  const activeBatters: Array<BatterStats & { onStrike: boolean }> = [];
  if (strikerName && inn.batters[strikerName] && !inn.batters[strikerName].out) {
    activeBatters.push({ ...inn.batters[strikerName], onStrike: true });
  }
  if (nonStrikerName && inn.batters[nonStrikerName] && !inn.batters[nonStrikerName].out && nonStrikerName !== strikerName) {
    activeBatters.push({ ...inn.batters[nonStrikerName], onStrike: false });
  }

  const totalBallsInInnings = state.oversLimit * 6;
  const ballsRemaining = Math.max(0, totalBallsInInnings - inn.legalBalls);
  const requiredRuns =
    inn.innings === 2 && state.target !== null ? Math.max(0, state.target - inn.runs) : null;
  const requiredRunRate =
    requiredRuns !== null && ballsRemaining > 0
      ? Number(((requiredRuns * 6) / ballsRemaining).toFixed(2))
      : requiredRuns === 0
        ? 0
        : null;

  return {
    matchId: state.matchId,
    title: state.title,
    status: state.status,
    cycle: state.cycle,
    innings: inn.innings,
    battingTeam: inn.battingTeam,
    bowlingTeam: inn.bowlingTeam,
    runs: inn.runs,
    wickets: inn.wickets,
    overs: formatOvers(inn.legalBalls),
    legalBalls: inn.legalBalls,
    runRate: calcRunRate(inn.runs, inn.legalBalls),
    target: state.target,
    requiredRuns,
    requiredRunRate,
    currentOver: inn.startedOver,
    completedOvers: inn.completedOvers,
    nextPredictableOver: inningsOverride ? null : getNextPredictableOver(state),
    resultText: state.resultText,
    batters: activeBatters,
    bowler: { ...inn.bowlers[bowlerName] },
    partnership: { runs: inn.partnershipRuns, balls: inn.partnershipBalls },
    recentBalls: [...state.recentBalls],
    ...(state.activeInnings === 2
      ? {
          innings1Summary: {
            battingTeam: state.innings1.battingTeam,
            runs: state.innings1.runs,
            wickets: state.innings1.wickets,
            overs: formatOvers(state.innings1.legalBalls),
            runRate: calcRunRate(state.innings1.runs, state.innings1.legalBalls),
          },
        }
      : {}),
  };
}

function formatDeterministicCommentary(params: {
  batter: string;
  bowler: string;
  runs: number;
  batterRuns: number;
  extraType: ExtraType;
  isWicket: boolean;
  wicketType: WicketType;
  overLabel: string;
}): string {
  const { batter, bowler, runs, batterRuns, extraType, isWicket, wicketType, overLabel } = params;
  const seed = overLabel.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0) + runs;

  if (isWicket) {
    const lines = [
      `${overLabel}: WICKET! ${bowler} strikes — ${batter} is ${wicketType || 'out'}!`,
      `${overLabel}: OUT! Big breakthrough by ${bowler}, ${batter} departs (${wicketType || 'caught'}).`,
      `${overLabel}: GONE! ${bowler} outfoxes ${batter} — ${wicketType || 'out'}!`,
    ];
    return lines[seed % lines.length];
  }
  if (extraType === 'wd') {
    return `${overLabel}: Wide down the leg side by ${bowler}, ${runs} extra run${runs > 1 ? 's' : ''}.`;
  }
  if (extraType === 'nb') {
    return `${overLabel}: No-ball from ${bowler}! ${batterRuns > 0 ? `${batter} punishes it for ${batterRuns}!` : 'Free hit coming up.'}`;
  }
  if (extraType === 'b' || extraType === 'lb') {
    return `${overLabel}: ${extraType === 'b' ? 'Bye' : 'Leg-bye'} — batters steal ${runs} run${runs > 1 ? 's' : ''}.`;
  }
  if (batterRuns === 6) {
    const lines = [
      `${overLabel}: MAXIMUM! ${batter} launches ${bowler} deep into the stands for 6!`,
      `${overLabel}: HUGE SIX! ${batter} gets right under ${bowler} and clears the ropes!`,
      `${overLabel}: CLEAN HIT! ${batter} sends ${bowler} sailing over long-on for 6!`,
    ];
    return lines[seed % lines.length];
  }
  if (batterRuns === 4) {
    const lines = [
      `${overLabel}: Cracking boundary! ${batter} threads the gap off ${bowler} for 4.`,
      `${overLabel}: FOUR! ${batter} leans into the drive and races it past cover off ${bowler}.`,
      `${overLabel}: Crisp timing! ${batter} finds the fence off ${bowler} for 4 runs.`,
    ];
    return lines[seed % lines.length];
  }
  if (runs === 0) {
    const lines = [
      `${overLabel}: Tight delivery from ${bowler}, ${batter} defends solidly for a dot ball.`,
      `${overLabel}: Good length by ${bowler}, punched straight to the fielder — no run.`,
      `${overLabel}: Dot ball! ${bowler} keeps ${batter} quiet with sharp seam movement.`,
      `${overLabel}: Watchful from ${batter}, lets ${bowler}'s delivery go safely through.`,
    ];
    return lines[seed % lines.length];
  }
  const lines = [
    `${overLabel}: ${batter} works ${bowler} away for ${runs} run${runs > 1 ? 's' : ''}.`,
    `${overLabel}: Smart rotation — ${batter} tucks ${bowler} into the gap for ${runs}.`,
    `${overLabel}: Placed softly off ${bowler}, quick ${runs} run${runs > 1 ? 's' : ''} taken by ${batter}.`,
  ];
  return lines[seed % lines.length];
}

function computeTickerLabel(input: {
  runs: number;
  extraType: ExtraType;
  isWicket: boolean;
}): string {
  if (input.isWicket) return 'W';
  if (input.extraType === 'wd') return `${input.runs}wd`;
  if (input.extraType === 'nb') return `${input.runs}nb`;
  if (input.extraType === 'b') return `${input.runs}b`;
  if (input.extraType === 'lb') return `${input.runs}lb`;
  return String(input.runs);
}

/**
 * Pure state transition: applies one delivery onto a cloned MatchState and
 * produces the EmittedBall payload plus over/innings completion markers.
 */
export function applyBall(
  prevState: MatchState,
  input: BallInput,
  ballId: string,
  createdAt = new Date().toISOString()
): { nextState: MatchState; ball: EmittedBall } {
  const state: MatchState = structuredClone(prevState);

  if (state.status === 'completed') {
    throw new Error('Cannot bowl a ball on a completed match cycle.');
  }

  const inn = getActiveInnings(state);
  const extraType: ExtraType = input.extraType ?? null;
  const isLegal = extraType !== 'wd' && extraType !== 'nb';
  const extras = input.extras ?? (extraType === 'wd' || extraType === 'nb' ? 1 : 0);
  const batterRuns = extraType === 'wd' || extraType === 'b' || extraType === 'lb' ? 0 : input.batterRuns;
  const totalRuns = batterRuns + extras;
  const isWicket = Boolean(input.isWicket);
  const wicketType: WicketType = isWicket ? input.wicketType ?? 'caught' : null;

  const overNumber = Math.floor(inn.legalBalls / 6) + 1;
  inn.startedOver = Math.max(inn.startedOver, overNumber);

  const strikerName = inn.battingOrder[inn.strikerIndex];
  const nonStrikerName = inn.battingOrder[inn.nonStrikerIndex];
  const bowlerName = inn.bowlingOrder[inn.bowlerIndex];

  const batterStats = inn.batters[strikerName];
  const bowlerStats = inn.bowlers[bowlerName];

  // Update team totals and extras
  inn.runs += totalRuns;
  inn.currentOverRuns += totalRuns;
  inn.partnershipRuns += totalRuns;

  if (extraType === 'wd') {
    inn.extras.wides += extras;
    inn.extras.total += extras;
  } else if (extraType === 'nb') {
    inn.extras.noBalls += extras;
    inn.extras.total += extras;
  } else if (extraType === 'b') {
    inn.extras.byes += extras;
    inn.extras.total += extras;
  } else if (extraType === 'lb') {
    inn.extras.legByes += extras;
    inn.extras.total += extras;
  }

  // Update batter stats (wides do not count as a ball faced)
  if (extraType !== 'wd') {
    batterStats.balls += 1;
    inn.partnershipBalls += 1;
  }
  batterStats.runs += batterRuns;
  if (batterRuns === 4) batterStats.fours += 1;
  if (batterRuns === 6) batterStats.sixes += 1;
  batterStats.strikeRate =
    batterStats.balls > 0 ? Number(((batterStats.runs * 100) / batterStats.balls).toFixed(1)) : 0;

  // Update legal ball count and bowler stats (byes & leg-byes don't count against bowler)
  if (isLegal) {
    inn.legalBalls += 1;
    bowlerStats.legalBalls += 1;
    bowlerStats.overs = formatOvers(bowlerStats.legalBalls);
  }
  const bowlerCharged = extraType === 'b' || extraType === 'lb' ? 0 : totalRuns;
  bowlerStats.runs += bowlerCharged;

  const ballInOver = isLegal ? ((inn.legalBalls - 1) % 6) + 1 : (inn.legalBalls % 6) + 1;
  const overLabel = `${overNumber - 1}.${ballInOver}`;

  // Handle wicket before strike rotation
  if (isWicket) {
    inn.wickets += 1;
    batterStats.out = true;
    batterStats.dismissal =
      wicketType === 'run out' ? 'run out' : `${wicketType} b ${bowlerName}`;
    if (wicketType !== 'run out') {
      bowlerStats.wickets += 1;
    }
    inn.partnershipRuns = 0;
    inn.partnershipBalls = 0;
    if (inn.wickets < 10 && inn.nextBatterIndex < inn.battingOrder.length) {
      inn.strikerIndex = inn.nextBatterIndex;
      inn.nextBatterIndex += 1;
    }
  } else {
    // Rotate strike when odd runs are crossed
    const runsCrossed = extraType === 'wd' ? Math.max(0, extras - 1) : extraType === 'nb' ? batterRuns : totalRuns;
    if (runsCrossed % 2 === 1) {
      const tmp = inn.strikerIndex;
      inn.strikerIndex = inn.nonStrikerIndex;
      inn.nonStrikerIndex = tmp;
    }
  }

  bowlerStats.economy =
    bowlerStats.legalBalls > 0
      ? Number(((bowlerStats.runs * 6) / bowlerStats.legalBalls).toFixed(2))
      : 0;

  // Check over completion (only on 6th legal delivery)
  let completedOverInfo: EmittedBall['completedOverInfo'] = null;
  if (isLegal && inn.legalBalls % 6 === 0) {
    inn.completedOvers = Math.floor(inn.legalBalls / 6);
    completedOverInfo = {
      innings: inn.innings,
      over: inn.completedOvers,
      totalRuns: inn.currentOverRuns,
    };
    inn.currentOverRuns = 0;

    // Swap ends & rotate bowler at over completion
    const tmp = inn.strikerIndex;
    inn.strikerIndex = inn.nonStrikerIndex;
    inn.nonStrikerIndex = tmp;
    inn.bowlerIndex = (inn.bowlerIndex + 1) % inn.bowlingOrder.length;
  }

  state.lastSeq += 1;
  const seq = state.lastSeq;

  const tickerEntry = {
    seq,
    overLabel,
    label: computeTickerLabel({ runs: totalRuns, extraType, isWicket }),
    runs: totalRuns,
    isWicket,
    extraType,
  };
  state.recentBalls = [...state.recentBalls, tickerEntry].slice(-12);

  // Check innings / match completion
  const maxLegalBalls = state.oversLimit * 6;
  const allOut = inn.wickets >= 10;
  const oversDone = inn.legalBalls >= maxLegalBalls;
  const chaseSucceeded = inn.innings === 2 && state.target !== null && inn.runs >= state.target;

  let inningsEnded: 1 | 2 | null = null;
  let matchEnded = false;

  // Capture scoreboard snapshot of the active innings for this ball BEFORE switching to innings 2
  if (inn.innings === 1 && (allOut || oversDone)) {
    inningsEnded = 1;
    state.target = inn.runs + 1;
    const ballSnapshot = buildScoreboardSnapshot(state, inn);

    // Transition match state into Innings 2 ready for next delivery
    state.activeInnings = 2;
    state.innings2 = createInningsState(2, state.team2, state.team1);
    state.recentBalls = [];

    const commentary =
      input.commentary?.trim() ||
      formatDeterministicCommentary({
        batter: strikerName,
        bowler: bowlerName,
        runs: totalRuns,
        batterRuns,
        extraType,
        isWicket,
        wicketType,
        overLabel,
      });

    return {
      nextState: state,
      ball: {
        type: 'ball',
        id: ballId,
        matchId: state.matchId,
        cycle: state.cycle,
        seq,
        innings: 1,
        over: overNumber,
        ballInOver,
        overLabel,
        runs: totalRuns,
        batterRuns,
        extras,
        extraType,
        isLegal,
        isWicket,
        wicketType,
        batter: strikerName,
        nonStriker: nonStrikerName,
        bowler: bowlerName,
        commentary,
        scoreboard: ballSnapshot,
        completedOverInfo,
        inningsEnded,
        matchEnded: false,
        createdAt,
      },
    };
  }

  if (inn.innings === 2 && (chaseSucceeded || allOut || oversDone)) {
    inningsEnded = 2;
    matchEnded = true;
    state.status = 'completed';

    if (chaseSucceeded) {
      const wicketsRemaining = 10 - inn.wickets;
      state.resultText = `${inn.battingTeam} won by ${wicketsRemaining} wicket${wicketsRemaining === 1 ? '' : 's'}`;
    } else if (state.target !== null && inn.runs === state.target - 1) {
      state.resultText = 'Match Tied!';
    } else if (state.target !== null) {
      const margin = state.target - 1 - inn.runs;
      state.resultText = `${state.innings1.battingTeam} won by ${margin} run${margin === 1 ? '' : 's'}`;
    }
  }

  const commentary =
    input.commentary?.trim() ||
    formatDeterministicCommentary({
      batter: strikerName,
      bowler: bowlerName,
      runs: totalRuns,
      batterRuns,
      extraType,
      isWicket,
      wicketType,
      overLabel,
    });

  const ballSnapshot = buildScoreboardSnapshot(state);

  return {
    nextState: state,
    ball: {
      type: 'ball',
      id: ballId,
      matchId: state.matchId,
      cycle: state.cycle,
      seq,
      innings: inn.innings,
      over: overNumber,
      ballInOver,
      overLabel,
      runs: totalRuns,
      batterRuns,
      extras,
      extraType,
      isLegal,
      isWicket,
      wicketType,
      batter: strikerName,
      nonStriker: nonStrikerName,
      bowler: bowlerName,
      commentary,
      scoreboard: ballSnapshot,
      completedOverInfo,
      inningsEnded,
      matchEnded,
      createdAt,
    },
  };
}
