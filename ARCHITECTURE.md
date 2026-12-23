# System Architecture — Krikbuzz Live

```
                         ┌────────────────────────┐
                         │  Mobile / Desktop PWA  │
                         │  React + SW + WebPush  │
                         └───────────┬────────────┘
                                     │ HTTPS + WSS (/ws?matchId=demo&since=N)
                                     ▼
                         ┌────────────────────────┐
                         │   Nginx / Edge LB      │
                         └─────┬────────────┬─────┘
                               │            │
                 ┌─────────────▼──┐      ┌──▼─────────────┐
                 │  API + WS #1   │      │  API + WS #2   │
                 │ (Simulator On) │      │(Simulator Off) │
                 └──────┬────┬────┘      └────┬────┬──────┘
                        │    │                │    │
            ┌───────────▼──┐ └───────┬────────┘ ┌──▼───────────┐
            │ PostgreSQL / │         │          │  Redis       │
            │ SQLite (dev) │         └─────────►│  Pub/Sub +   │
            └──────────────┘                    │  Rate Limit  │
                                                └──────────────┘
```

## 1. Zero-Gap, Zero-Duplicate Reconnect Replay (`server/src/realtime/wsHub.ts`)

When a client reconnects to `/ws?matchId=demo&since=15`, a naive implementation (`SELECT * WHERE seq > 15` first, then `subscribe`) loses balls emitted *between* the DB query and subscribing to live broadcasts. Subscribing first and querying second risks out-of-order or duplicate delivery.

**Our 4-step protocol eliminates both races:**
1. **Register immediately with `replaying = true` and `lastSentSeq = since`:** Any live `ball` arriving on Pub/Sub while DB replay is running is pushed into `client.buffer`.
2. **Replay persisted missed balls:** Query `SELECT ... FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq ASC` and send each row while advancing `client.lastSentSeq = row.seq`.
3. **Drain & deduplicate buffer:** Sort `client.buffer` by `seq ASC`, send only balls with `ball.seq > client.lastSentSeq`, and advance `lastSentSeq`.
4. **Flip `replaying = false`:** Future live events stream directly in O(1) while guarding `ball.seq > client.lastSentSeq`.

## 2. Anti-Hallucination AI Grounding (`server/src/cricket/ledger.ts` & `server/src/services/qa.ts`)

- **Step 1 — Deterministic Fact Ledger:** `buildMatchFactLedger` aggregates exact runs, wickets, overs, run rate, batter cards, bowler spells, top scorer, top wicket-taker, and boundaries directly from persisted DB rows—the LLM never counts deliveries or does mental math.
- **Step 2 — Scope Refusal Guardrail:** Out-of-scope topics (weather, pitch report, career averages, future predictions) are refused explicitly without calling the LLM.
- **Step 3 — Post-Generation Numeric Verifier:** `verifyGroundedNumbers(answer, ledger.allowedNumbers)` regex-extracts every numeric value in the LLM response and checks that every single number exists in the verified ledger set; any unverified number triggers deterministic fallback.
- **Step 4 — Non-blocking Commentary:** `applyBall` commits and publishes `type: "ball"` first (<20ms); AI 1-line commentary runs asynchronously and emits a `type: "commentary"` patch afterward.

## 3. Scaling Analysis: What Breaks First at 100,000 Concurrent Fans?

1. **First bottleneck — Single Node WebSocket Fan-out & `JSON.stringify` CPU:**
   - At 100k sockets on one instance, iterating 100k connections and running `JSON.stringify` per client saturates the single JS event loop thread and hits OS file-descriptor / socket buffer limits.
   - **Mitigation:** Pre-serialize `JSON.stringify(ball)` **once** per broadcast (already implemented in `wsHub.ts`) + shard connections horizontally across N stateless WS gateway nodes fed by Redis Pub/Sub (`G1`).
2. **Second bottleneck — Reconnect Thundering Herd on Database:**
   - If a match drops connectivity and 50,000 mobile fans reconnect simultaneously hitting `/ws?since=...` and `/api/matches/demo/balls`, DB `SELECT` queries spike and exhaust connection pools (`pg` max=20).
   - **Mitigation:** Cache the latest 250 balls per match in a **Redis List / Sorted Set** (`ZRANGEBYSCORE match:demo:balls (since +inf`) so 99% of reconnect replays never touch PostgreSQL!
3. **Third bottleneck — Fan Chat Write Amplification & Fan-out:**
   - 100k fans chatting in one room produces O(N) fan-out spikes (`N * msg_rate`).
   - **Mitigation:** Batch/throttle chat broadcasts into 250ms micro-batches, apply strict sliding-window rate limits in Redis (`RedisSlidingWindowLimiter`), and partition chat rooms by shard/region if needed.
