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

## 4. Data Model (`server/src/db/schema.ts`)

All entities share a unified `DbClient` adapter supporting PostgreSQL in production (`DATABASE_URL`) and zero-config SQLite in local/test runs:

- **`users`**: `id (PK)`, `email (UNIQUE)`, `name`, `password_hash`, `role` (`'fan' | 'admin'`), `created_at`
- **`matches`**: `id (PK)`, `title`, `format`, `overs_limit`, `team1`, `team2`, `status`, `cycle`, `last_seq`, `state_json`, `innings_summaries_json`, `created_at`, `updated_at`
- **`balls`**: `id (PK)`, `match_id`, `cycle`, `seq`, `innings`, `over_num`, `ball_in_over`, `over_label`, `runs`, `batter_runs`, `extras`, `extra_type`, `is_legal`, `is_wicket`, `wicket_type`, `batter`, `non_striker`, `bowler`, `commentary`, `scoreboard_json`, `created_at` — enforced with `UNIQUE(match_id, seq)` and indexed on `(match_id, seq)` and `(match_id, cycle, seq)`
- **`predictions`**: `id (PK)`, `match_id`, `cycle`, `user_id`, `user_name`, `innings`, `over_num`, `bucket` (`'0-5' | '6-10' | '11+'`), `points`, `status`, `actual_runs`, `created_at`, `scored_at` — enforced with `UNIQUE(match_id, cycle, user_id, innings, over_num)` and indexed on `(match_id, cycle, innings, over_num, status)`
- **`chat_messages`**: `id (PK)`, `match_id`, `user_id`, `user_name`, `user_role`, `text`, `created_at` — indexed on `(match_id, created_at)`
- **`push_subscriptions`**: `id (PK)`, `endpoint (UNIQUE)`, `keys_json`, `user_id`, `match_id`, `created_at`

## 5. Key Engineering Trade-offs

- **Native `ws` + `RedisPubSubBus` vs. Socket.IO:** Socket.IO adds framing overhead and sticky-session constraints on multi-instance deployments. Native `ws` keeps JSON payloads minimal, gives full control over the `replaying -> buffer drain -> live` state machine, and pairs cleanly with `ioredis` pub/sub (`G1`).
- **Dual PostgreSQL / SQLite `DbClient` vs. Postgres-only:** Using a single parameterized `$1, $2` query wrapper lets automated unit/contract tests (`npm test`) and local dev run instantaneously without Docker, while production on Render runs cleanly on managed PostgreSQL (`DATABASE_URL`).
- **Deterministic Fact Ledger + Numeric Verifier vs. Unconstrained LLM Prompts:** Asking an LLM to sum runs from raw commentary causes arithmetic hallucinations. Computing an exact JSON ledger deterministically in TypeScript and verifying every output digit guarantees 100% numeric accuracy while preserving natural language fluency when Gemini/Groq is configured.
- **Single-Container Render Deployment vs. Split Vercel Frontend + Backend:** Serverless platforms like Vercel drop long-lived WebSocket connections. Serving the built Vite PWA (`client/dist`) directly from the Express + WebSocket container ensures same-origin `wss://` streaming, zero CORS friction, and simple one-click Blueprint deployment (`render.yaml`).
