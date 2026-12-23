export type UserRole = 'fan' | 'admin';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
}

export interface BatterStats {
  name: string;
  runs: number;
  balls: number;
  fours: number;
  sixes: number;
  strikeRate: number;
  out: boolean;
  dismissal: string | null;
  onStrike?: boolean;
}

export interface BowlerStats {
  name: string;
  legalBalls: number;
  overs: string;
  runs: number;
  wickets: number;
  economy: number;
}

export interface RecentBallChip {
  seq: number;
  overLabel: string;
  label: string;
  runs: number;
  isWicket: boolean;
  extraType: string | null;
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
  batters: BatterStats[];
  bowler: BowlerStats;
  partnership: { runs: number; balls: number };
  recentBalls: RecentBallChip[];
  innings1Summary?: {
    battingTeam: string;
    runs: number;
    wickets: number;
    overs: string;
    runRate: number;
  };
}

export interface InningsCard {
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  extras: {
    wides: number;
    noBalls: number;
    byes: number;
    legByes: number;
    total: number;
  };
  batters: BatterStats[];
  bowlers: BowlerStats[];
}

export interface InningsSummaryItem {
  innings: 1 | 2;
  battingTeam: string;
  score: string;
  highlights: [string, string, string];
  generatedBy: 'llm' | 'deterministic';
  createdAt: string;
}

export interface MatchSummary {
  id: string;
  title: string;
  format: string;
  oversLimit: number;
  team1: string;
  team2: string;
  status: 'live' | 'completed';
  cycle: number;
  lastSeq: number;
  innings: 1 | 2;
  battingTeam: string;
  bowlingTeam: string;
  runs: number;
  wickets: number;
  overs: string;
  legalBalls: number;
  runRate: number;
  target: number | null;
  currentOver: number;
  completedOvers: number;
  nextPredictableOver: number | null;
  resultText: string | null;
  scoreboard: ScoreboardSnapshot;
  inningsSummaries: InningsSummaryItem[];
  fullCard: {
    innings1: InningsCard;
    innings2: InningsCard | null;
  };
}

export interface BallEvent {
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
  extraType: 'wd' | 'nb' | 'b' | 'lb' | null;
  isLegal: boolean;
  isWicket: boolean;
  wicketType: string | null;
  batter: string;
  nonStriker: string;
  bowler: string;
  commentary: string;
  scoreboard: ScoreboardSnapshot;
  createdAt: string;
}

export interface ChatMessage {
  type: 'chat';
  id: string;
  matchId: string;
  userId: string;
  userName: string;
  userRole: string;
  text: string;
  createdAt: string;
}

export type PredictionBucket = '0-5' | '6-10' | '11+';

export interface PredictionRecord {
  id: string;
  innings: number;
  over: number;
  bucket: PredictionBucket;
  points: number | null;
  status: 'pending' | 'scored';
  actualRuns: number | null;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  userId: string;
  userName: string;
  points: number;
  predictionsCount: number;
  exactHits: number;
  closeHits: number;
}
