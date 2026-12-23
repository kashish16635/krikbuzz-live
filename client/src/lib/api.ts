import type {
  AuthUser,
  BallEvent,
  ChatMessage,
  LeaderboardEntry,
  MatchSummary,
  PredictionBucket,
  PredictionRecord,
} from '../types/match';

const TOKEN_KEY = 'krikbuzz_token';
const USER_KEY = 'krikbuzz_user';
const CACHE_MATCHES_KEY = 'krikbuzz_offline_matches';
const CACHE_BALLS_PREFIX = 'krikbuzz_offline_balls_';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly data?: Record<string, unknown>
  ) {
    super(message);
  }
}

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser(): AuthUser | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as AuthUser) : null;
  } catch {
    return null;
  }
}

export function saveAuthSession(token: string, user: AuthUser): void {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearAuthSession(): void {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function saveOfflineSnapshot(matchId: string, matches: MatchSummary[], balls: BallEvent[]): void {
  try {
    localStorage.setItem(CACHE_MATCHES_KEY, JSON.stringify(matches));
    localStorage.setItem(`${CACHE_BALLS_PREFIX}${matchId}`, JSON.stringify(balls.slice(-80)));
  } catch {
    // Ignore storage quota issues
  }
}

export function loadOfflineSnapshot(matchId: string): {
  matches: MatchSummary[];
  balls: BallEvent[];
} {
  try {
    const matchesRaw = localStorage.getItem(CACHE_MATCHES_KEY);
    const ballsRaw = localStorage.getItem(`${CACHE_BALLS_PREFIX}${matchId}`);
    return {
      matches: matchesRaw ? (JSON.parse(matchesRaw) as MatchSummary[]) : [],
      balls: ballsRaw ? (JSON.parse(ballsRaw) as BallEvent[]) : [],
    };
  } catch {
    return { matches: [], balls: [] };
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init.headers);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const res = await fetch(path, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok) {
    throw new ApiError(res.status, String(body.error || `Request failed (${res.status})`), body);
  }
  return body as T;
}

export const api = {
  signup(payload: { email: string; password: string; name: string }) {
    return request<{ token: string; user: AuthUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  login(payload: { email: string; password: string }) {
    return request<{ token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },
  me() {
    return request<{ user: AuthUser }>('/api/auth/me');
  },
  getMatches() {
    return request<{ matches: MatchSummary[] }>('/api/matches');
  },
  getMatch(matchId: string) {
    return request<{ match: MatchSummary }>(`/api/matches/${encodeURIComponent(matchId)}`);
  },
  getBalls(matchId: string, since = 0) {
    return request<{ balls: BallEvent[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/balls?since=${since}`
    );
  },
  submitPrediction(matchId: string, payload: { innings: number; over: number; bucket: PredictionBucket }) {
    return request<{ prediction: PredictionRecord }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },
  getMyPredictions(matchId: string) {
    return request<{ predictions: PredictionRecord[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/predictions/me`
    );
  },
  getLeaderboard(matchId: string) {
    return request<{ leaderboard: LeaderboardEntry[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/leaderboard`
    );
  },
  getChat(matchId: string) {
    return request<{ messages: ChatMessage[] }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`
    );
  },
  postChat(matchId: string, text: string) {
    return request<{ message: ChatMessage }>(
      `/api/matches/${encodeURIComponent(matchId)}/chat`,
      { method: 'POST', body: JSON.stringify({ text }) }
    );
  },
  askMatch(matchId: string, question: string) {
    return request<{ answer: string; grounded: boolean; refused: boolean; source: string }>(
      `/api/matches/${encodeURIComponent(matchId)}/ask`,
      { method: 'POST', body: JSON.stringify({ question }) }
    );
  },
  simulate(matchId: string, payload: Record<string, unknown>) {
    return request<{ ball?: BallEvent; reset?: boolean }>(
      `/api/matches/${encodeURIComponent(matchId)}/simulate`,
      { method: 'POST', body: JSON.stringify(payload) }
    );
  },
  getVapidKey() {
    return request<{ publicKey: string }>('/api/push/vapid-key');
  },
  subscribePush(matchId: string, subscription: PushSubscriptionJSON) {
    return request<{ subscribed: boolean }>('/api/push/subscribe', {
      method: 'POST',
      body: JSON.stringify({ matchId, subscription }),
    });
  },
};
