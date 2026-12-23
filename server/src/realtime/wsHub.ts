import type { IncomingMessage, Server as HttpServer } from 'node:http';
import { WebSocket, WebSocketServer } from 'ws';
import type { EmittedBall } from '../cricket/engine.js';
import type { DbClient } from '../db/client.js';
import type { PubSubBus, RealtimeEvent } from './pubsub.js';

interface ClientState {
  ws: WebSocket;
  matchId: string;
  replaying: boolean;
  lastSentSeq: number;
  buffer: EmittedBall[];
  alive: boolean;
}

export class WsHub {
  private readonly wss: WebSocketServer;
  private readonly rooms = new Map<string, Set<ClientState>>();
  private unsubscribeBus: (() => void) | null = null;
  private readonly heartbeatTimer: NodeJS.Timeout;

  constructor(
    httpServer: HttpServer,
    private readonly db: DbClient,
    private readonly pubsub: PubSubBus
  ) {
    this.wss = new WebSocketServer({ noServer: true });

    httpServer.on('upgrade', (request, socket, head) => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (url.pathname !== '/ws') {
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(request, socket, head, (ws) => {
        this.handleConnection(ws, request, url).catch(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.close(1011, 'Internal error during replay');
          }
        });
      });
    });

    this.heartbeatTimer = setInterval(() => {
      for (const clients of this.rooms.values()) {
        for (const client of clients) {
          if (!client.alive) {
            client.ws.terminate();
            this.removeClient(client);
            continue;
          }
          client.alive = false;
          if (client.ws.readyState === WebSocket.OPEN) {
            client.ws.ping();
          }
        }
      }
    }, 30_000);
    this.heartbeatTimer.unref();
  }

  async init(): Promise<void> {
    this.unsubscribeBus = await this.pubsub.subscribe((event) => {
      this.handlePubSubEvent(event);
    });
  }

  getConnectedCount(matchId?: string): number {
    if (matchId) {
      return this.rooms.get(matchId)?.size ?? 0;
    }
    let total = 0;
    for (const set of this.rooms.values()) {
      total += set.size;
    }
    return total;
  }

  private async handleConnection(ws: WebSocket, _req: IncomingMessage, url: URL): Promise<void> {
    const matchId = url.searchParams.get('matchId')?.trim() || 'demo';
    const sinceParam = url.searchParams.get('since');
    const parsedSince = sinceParam !== null ? Number(sinceParam) : 0;
    const sinceSeq = Number.isFinite(parsedSince) && parsedSince >= 0 ? Math.floor(parsedSince) : 0;

    // Register client IMMEDIATELY in `replaying = true` mode so any live ball arriving
    // during the DB query is buffered instead of lost or sent out of order!
    const client: ClientState = {
      ws,
      matchId,
      replaying: true,
      lastSentSeq: sinceSeq,
      buffer: [],
      alive: true,
    };

    if (!this.rooms.has(matchId)) {
      this.rooms.set(matchId, new Set());
    }
    this.rooms.get(matchId)!.add(client);

    ws.on('pong', () => {
      client.alive = true;
    });
    ws.on('close', () => {
      this.removeClient(client);
    });
    ws.on('error', () => {
      this.removeClient(client);
    });

    // Fetch missed balls from persistent storage strictly after `sinceSeq`
    const missedRows = await this.db.query<{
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
      extra_type: EmittedBall['extraType'];
      is_legal: number | boolean;
      is_wicket: number | boolean;
      wicket_type: EmittedBall['wicketType'];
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
      [matchId, sinceSeq]
    );

    if (ws.readyState !== WebSocket.OPEN) {
      this.removeClient(client);
      return;
    }

    for (const row of missedRows) {
      const seq = Number(row.seq);
      if (seq <= client.lastSentSeq) continue;
      const ballMsg: EmittedBall = {
        type: 'ball',
        id: row.id,
        matchId: row.match_id,
        cycle: Number(row.cycle),
        seq,
        innings: Number(row.innings) as 1 | 2,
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
        completedOverInfo: null,
        inningsEnded: null,
        matchEnded: false,
        createdAt: row.created_at,
      };
      this.sendJson(client.ws, ballMsg);
      client.lastSentSeq = seq;
    }

    // Drain any live balls that arrived while we were querying DB, deduplicated and ordered
    if (client.buffer.length > 0) {
      client.buffer.sort((a, b) => a.seq - b.seq);
      for (const bufferedBall of client.buffer) {
        if (bufferedBall.seq > client.lastSentSeq) {
          this.sendJson(client.ws, bufferedBall);
          client.lastSentSeq = bufferedBall.seq;
        }
      }
      client.buffer = [];
    }

    client.replaying = false;
  }

  private handlePubSubEvent(event: RealtimeEvent): void {
    const clients = this.rooms.get(event.matchId);
    if (!clients || clients.size === 0) return;

    if (event.type === 'ball') {
      const ball = event.payload as EmittedBall;
      const serialized = JSON.stringify(ball);
      for (const client of clients) {
        if (client.ws.readyState !== WebSocket.OPEN) continue;
        if (client.replaying) {
          client.buffer.push(ball);
          continue;
        }
        if (ball.seq <= client.lastSentSeq) {
          continue;
        }
        client.lastSentSeq = ball.seq;
        client.ws.send(serialized);
      }
      return;
    }

    const serialized = JSON.stringify(event.payload);
    for (const client of clients) {
      if (client.ws.readyState === WebSocket.OPEN) {
        client.ws.send(serialized);
      }
    }
  }

  private sendJson(ws: WebSocket, data: unknown): void {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(data));
    }
  }

  private removeClient(client: ClientState): void {
    const room = this.rooms.get(client.matchId);
    if (!room) return;
    room.delete(client);
    if (room.size === 0) {
      this.rooms.delete(client.matchId);
    }
  }

  async close(): Promise<void> {
    clearInterval(this.heartbeatTimer);
    if (this.unsubscribeBus) {
      this.unsubscribeBus();
      this.unsubscribeBus = null;
    }
    for (const room of this.rooms.values()) {
      for (const client of room) {
        client.ws.close(1001, 'Server shutting down');
      }
    }
    this.rooms.clear();
    await new Promise<void>((resolve) => {
      this.wss.close(() => resolve());
    });
  }
}
