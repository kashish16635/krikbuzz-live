# Krikbuzz Live — 20-Minute Walkthrough Prep Guide (Hinglish + English)

Yeh file tumhare **20-minute AI walkthrough (50% weightage!)** ke liye banayi gayi hai. Isse ek baar dhyan se padh loge toh evaluator ke har sawaal ka exact aur confident jawab de paoge!

---

## 1. Project Overview (30-Second Intro)
> "Maine **Krikbuzz Live** banaya hai React + TypeScript PWA frontend aur Node.js + Express + native WebSocket (`ws`) backend par. Production mein PostgreSQL aur Redis Pub/Sub use hota hai, aur local/testing ke liye zero-config SQLite + in-memory bus fallback hai. `demo` match har 2.5 seconds mein ek realistic delivery simulate karta hai, saari predictions/chat/AI Q&A real database par backed hain."

---

## 2. Walkthrough Question 1: "How does a reconnecting fan get missed balls?"
**File to show:** `server/src/realtime/wsHub.ts` (`handleConnection` & `handlePubSubEvent`)

**Simple Hinglish Explanation:**
- Har ball ko DB mein ek unique increasing integer **`seq`** (`UNIQUE(match_id, seq)`) milta hai.
- Client apne last dekhe hue `seq` ko track karta hai (`client/src/lib/wsClient.ts`). Net kat ke wapas aane par woh automatically connect karta hai: `/ws?matchId=demo&since=<lastSeq>`.
- **Sabse important race-condition fix (jo evaluators impress karega):**
  - Jab client connect hota hai, hum pehle usko `replaying: true` state mein room mein add karte hain, phir DB se `SELECT ... WHERE seq > since ORDER BY seq ASC` chalate hain.
  - Agar DB query ke dauran koi nayi live ball aati hai, woh skip nahi hoti — `client.buffer` mein store hoti hai!
  - DB wali purani balls bhejne ke baad hum `client.buffer` ko `seq` order mein sort karke drain karte hain, aur `seq <= lastSentSeq` ko deduplicate karke drop kar dete hain, phir `replaying = false` karte hain.
  - **Result:** Zero missed balls, zero duplicates, exact chronological order!

---

## 3. Walkthrough Question 2: "How do you stop the AI from inventing stats?"
**Files to show:** `server/src/cricket/ledger.ts` & `server/src/services/qa.ts`

**Simple Hinglish Explanation (3-Layer Defense):**
1. **Layer 1 — Ground Truth Fact Ledger (`buildMatchFactLedger`):** Hum kabhi raw chat/text dump LLM ko nahi dete aur LLM se math nahi karwate. Pehle SQL + TypeScript se exact score, batters, bowlers, top scorer, wickets, overs, aur boundaries ka ek clean JSON ledger calculate karte hain.
2. **Layer 2 — Out-of-Scope Refusal + Strict Prompt:** Weather, pitch report, player career stats, ya match prediction jaise sawaalon ko pattern + strict system instruction se turant refuse karte hain (`"I cannot answer that from the stored match data"`).
3. **Layer 3 — Post-Generation Numeric Verifier (`verifyGroundedNumbers`):** LLM ka answer aane ke baad hum regex (`\b\d+(?:\.\d+)?\b`) se answer mein maujood **har ek number** nikalte hain aur check karte hain ki woh number ledger ke `allowedNumbers` set mein hai ya nahi! Agar LLM ne ek bhi fake number invent kiya toh output discard karke deterministic verified answer return karte hain!
4. **Non-blocking Commentary (`commentary.ts`):** Ball pehle DB commit hoke WebSocket se broadcast hoti hai (<20ms), uske baad background mein async LLM commentary generate hoke DB update + `"type": "commentary"` patch bhejti hai. Live feed kabhi block nahi hota!

---

## 4. Walkthrough Question 3: "What breaks first at 100,000 fans?"
**Files to show:** `server/src/realtime/wsHub.ts`, `server/src/realtime/pubsub.ts`, `docker-compose.yml`

**Simple Hinglish Explanation (Ordered Bottlenecks):**
1. **Sabse pehle — Single Node Event Loop & WebSocket Fan-out:**
   - Ek Node process par 100,000 open WebSockets par loop chalana aur har ball par `JSON.stringify` karna CPU aur OS file descriptors (ulimit) saturate kar dega.
   - **Solution:** Humne `JSON.stringify(ball)` loop ke bahar sirf **1 baar** kiya hai (`wsHub.ts`), aur **G1 Redis Pub/Sub (`RedisPubSubBus`)** use kiya hai taaki multiple WS instances (`api-1`, `api-2`, ... `api-N`) Nginx ke peeche scale ho sakein. Note: `RUN_SIMULATOR=false` rakhte hain extra instances par taaki double bowling na ho (ya Redis distributed lock use karein).
2. **Doosra — Reconnect Thundering Herd on Database:**
   - Agar match ke beech network jhatka aaye aur 50,000 fans ek saath `/ws?since=...` par reconnect karein, toh Postgres par 50,000 `SELECT * FROM balls` queries ek saath aa jayengi aur connection pool (`max: 20`) full ho jaayega.
   - **Solution:** Hot match balls ko **Redis Sorted Set** (`ZADD match:demo:balls <seq> <json>`) mein cache karna chahiye taaki reconnect replay memory se sub-millisecond mein serve ho, Postgres par hit na pade!
3. **Teesra — Fan Chat Write Storm:**
   - 100k fans chat karein toh DB inserts aur O(N) chat fan-out spike hota hai. Humne Redis ZSET sliding-window rate limiter (`5 msgs / 10s`) lagaya hai aur high scale par chat messages ko micro-batch (e.g. every 250ms) ya separate chat shard par offload kiya ja sakta hai.

---

## 5. Quick File Map (Code Dikhaane Ke Liye)
- **Cricket Rules (Legal balls, wides, no-balls, strike rotation, overs):** `server/src/cricket/engine.ts`
- **Always-Live `demo` Simulator (2.5s loop + infinite cycle):** `server/src/cricket/simulator.ts`
- **Auth + Server-side RBAC (`fan` vs `admin`):** `server/src/middleware/auth.ts`, `server/src/routes/auth.ts`
- **Predictions Locking + Scoring (`10 / 3 / 0`):** `server/src/services/predictions.ts`
- **Chat Moderation (`HTTP 422`) & Rate Limit (`5 / 10s -> HTTP 429`):** `server/src/services/moderation.ts`, `server/src/middleware/rateLimit.ts`, `server/src/routes/chat.ts`
- **Mobile-first PWA, Offline Cache, Push & Voice:** `client/src/App.tsx`, `client/public/sw.js`, `client/src/components/AskMatch.tsx`
