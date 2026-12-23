import type { BallEvent, ChatMessage, InningsSummaryItem, LeaderboardEntry } from '../types/match';

export type WsConnectionStatus = 'connecting' | 'connected' | 'reconnecting' | 'offline';

export interface WsClientCallbacks {
  onStatus(status: WsConnectionStatus): void;
  onBall(ball: BallEvent): void;
  onCommentary(patch: { seq: number; commentary: string }): void;
  onChat(message: ChatMessage): void;
  onLeaderboard(leaderboard: LeaderboardEntry[]): void;
  onInningsSummary(summary: InningsSummaryItem): void;
  onMatchReset(cycle: number): void;
}

export class MatchWsClient {
  private ws: WebSocket | null = null;
  private closedByUser = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private lastSeq = 0;

  constructor(
    private readonly matchId: string,
    initialSeq: number,
    private readonly callbacks: WsClientCallbacks
  ) {
    this.lastSeq = initialSeq;
  }

  updateLastSeq(seq: number): void {
    if (seq > this.lastSeq) {
      this.lastSeq = seq;
    }
  }

  connect(): void {
    this.closedByUser = false;
    this.openSocket();
  }

  disconnect(): void {
    this.closedByUser = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  private openSocket(): void {
    if (this.closedByUser) return;
    if (!navigator.onLine) {
      this.callbacks.onStatus('offline');
      this.scheduleReconnect();
      return;
    }

    this.callbacks.onStatus(this.reconnectAttempts === 0 ? 'connecting' : 'reconnecting');

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws?matchId=${encodeURIComponent(this.matchId)}&since=${this.lastSeq}`;

    const ws = new WebSocket(url);
    this.ws = ws;

    ws.onopen = () => {
      this.reconnectAttempts = 0;
      this.callbacks.onStatus('connected');
    };

    ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as Record<string, unknown>;
        if (msg.type === 'ball') {
          const ball = msg as unknown as BallEvent;
          if (ball.seq > this.lastSeq) {
            this.lastSeq = ball.seq;
          }
          this.callbacks.onBall(ball);
        } else if (msg.type === 'commentary') {
          this.callbacks.onCommentary({
            seq: Number(msg.seq),
            commentary: String(msg.commentary),
          });
        } else if (msg.type === 'chat') {
          this.callbacks.onChat(msg as unknown as ChatMessage);
        } else if (msg.type === 'leaderboard') {
          this.callbacks.onLeaderboard((msg.leaderboard as LeaderboardEntry[]) || []);
        } else if (msg.type === 'innings_summary' && msg.summary) {
          this.callbacks.onInningsSummary(msg.summary as InningsSummaryItem);
        } else if (msg.type === 'match_reset') {
          this.callbacks.onMatchReset(Number(msg.cycle));
        }
      } catch {
        // Ignore malformed WS message
      }
    };

    ws.onclose = () => {
      this.ws = null;
      if (!this.closedByUser) {
        this.callbacks.onStatus(navigator.onLine ? 'reconnecting' : 'offline');
        this.scheduleReconnect();
      }
    };

    ws.onerror = () => {
      ws.close();
    };
  }

  private scheduleReconnect(): void {
    if (this.closedByUser || this.reconnectTimer !== null) return;
    const delayMs = Math.min(1000 * Math.pow(1.6, this.reconnectAttempts), 8000);
    this.reconnectAttempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delayMs);
  }
}
