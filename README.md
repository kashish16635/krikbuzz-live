# Krikbuzz Live — Real-Time Cricket Match Centre with AI

A mobile-first, real-time cricket match centre featuring an always-live `demo` ball simulator, WebSocket fan-out with zero-gap reconnect replay, over-by-over predictions with live leaderboard, rate-limited & AI-moderated fan chat, grounded AI commentary and Q&A, Redis pub/sub horizontal scaling, and offline PWA + Web Push + Voice bonus features.

---

## Features Implemented

### Mandatory (M1–M7)
- **M1 Auth & Roles:** JWT Bearer auth (`POST /api/auth/signup`, `POST /api/auth/login`), bcrypt password hashing, server-enforced `fan` and `admin` roles (public signup always enforces `fan`; `POST /api/matches/:id/simulate` strictly requires `admin`).
- **M2 Live Feed & Scorecard:** Every delivery stored with strictly increasing `seq` (`UNIQUE(match_id, seq)`). Accurate cricket state engine computing runs, wickets, legal-ball overs (`0.1`..`0.6` -> `1.0`), run rate, extras (wides/no-balls/byes/leg-byes), batter & bowler cards, target, and required run rate. Always-live `demo` match loops continuously at 1 ball every 2.5s.
- **M3 Realtime & Reconnect Replay:** Native WebSocket hub at `/ws?matchId=<id>&since=<seq>` delivering balls in <1s. Reconnecting clients receive missed balls (`seq > since`) in order, buffered against concurrent live arrivals to prevent gaps or duplicates.
- **M4 Predictions & Leaderboard:** Over run-bucket predictions (`0-5`, `6-10`, `11+`), locked when the over starts, max 1 prediction per fan per over, auto-scored on over completion (`10` exact, `3` adjacent, `0` otherwise), with live WebSocket leaderboard updates.
- **M5 Fan Chat:** Realtime per-match chat, sliding-window rate limit (**5 messages / 10 seconds**, `HTTP 429`), and 2-layer AI moderation (**HTTP 422** for abusive content).
- **M6 Grounded AI:**
  - *(a)* Non-blocking async 1-line commentary generated strictly from ball JSON (never delays the live ball feed).
  - *(b)* **Ask the Match** (`POST /api/matches/:id/ask`) computes a deterministic Ground Truth Fact Ledger from persisted balls, prompts the LLM strictly over that ledger, validates every number in the output against `allowedNumbers`, and refuses unstored questions (e.g. weather, career stats, future predictions).
- **M7 Product Quality:** Mobile-first responsive dark broadcast UI, loading skeletons, empty/error states with retry, semantic landmarks, `aria-live` announcements, and keyboard tab navigation.

### Good to Have (G1–G2)
- **G1 Multi-Instance WebSocket Scaling:** `PubSubBus` abstraction with `RedisPubSubBus` (`ioredis`) + `docker-compose.yml` running `api-1` and `api-2` behind `nginx` WebSocket load balancer.
- **G2 AI Innings Summary:** Generates 3 grounded highlights automatically when an innings concludes and pushes them live over WebSocket.

### Bonus Features (+30)
- **Offline PWA Scorecard:** `manifest.webmanifest` + Service Worker (`client/public/sw.js`) + `localStorage` fallback snapshot showing last synced live scorecard when offline.
- **Web Push Wicket Notifications:** VAPID Web Push subscription (`GET /api/push/vapid-key`, `POST /api/push/subscribe`) + Service Worker `push` listener firing OS notifications when a wicket falls.
- **Voice "Ask the Match":** Web Speech API microphone input + optional `SpeechSynthesis` voice read-aloud.

---

## API Contract Summary

| Method / Protocol | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Returns `{ "status": "ok" }` |
| `POST` | `/api/auth/signup` | `{ email, password, name }` → `{ token, user }` |
| `POST` | `/api/auth/login` | `{ email, password }` → `{ token, user }` |
| `GET` | `/api/matches` | Lists matches (`demo` always live) |
| `GET` | `/api/matches/:id/balls?since=<seq>` | Returns `{ balls: [...] }` strictly after `seq` |
| `WS` | `/ws?matchId=<id>&since=<seq>` | Replays missed balls then streams `"type": "ball"` JSON with increasing integer `"seq"` |
| `POST` | `/api/matches/:id/predictions` | Auth required: `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`) |
| `GET` | `/api/matches/:id/leaderboard` | Ranked fan leaderboard |
| `POST` | `/api/matches/:id/chat` | Auth required: `{ text }` (5 msgs / 10s limit, `422` on abuse) |
| `POST` | `/api/matches/:id/ask` | `{ question }` → `{ answer, grounded, refused, source }` |
| `POST` | `/api/matches/:id/simulate` | **Admin only** (`403` for fans): simulate custom ball / over / reset |

---

## Quick Start (Local)

```bash
# 1. Install dependencies
npm run install:all

# 2. (Optional) Configure .env from .env.example (works out-of-the-box with built-in SQLite + fallback AI!)
cp .env.example .env

# 3. Start both backend (port 4000) and frontend (port 5173)
npm run dev
```

Open `http://localhost:5173`.

### Run Tests

```bash
# Run all unit, API contract, multi-instance pub/sub, and 50-WS client benchmark tests
npm test

# Individual suites
npm run test:unit
npm run test:contract
npm run test:load
```

### Multi-Instance Production Stack (Docker Compose — G1)

```bash
docker compose up --build
```

Runs PostgreSQL + Redis + 2 Node API/WS instances (`api-1` with simulator enabled, `api-2` with `RUN_SIMULATOR=false`) behind Nginx on `http://localhost:8080`.

### Single-Container Deployment (Render / Railway / Fly.io)

1. Push repo to GitHub.
2. Connect on Render using `render.yaml` (or deploy `Dockerfile` on Railway/Fly.io).
3. Set `JWT_SECRET`, `DATABASE_URL` (PostgreSQL), `ADMIN_EMAIL` + `ADMIN_PASSWORD`, and optional `GEMINI_API_KEY` / `GROQ_API_KEY`.

**Live Deployment:** https://krikbuzz-live-gmw2.onrender.com

---

## Test Logins & Auth Verification

- **Fan Account (Self-Service):** Click **Sign In → Sign Up** on the live app to create a Fan account (public signup strictly enforces `role: "fan"`). Re-registering with an existing email returns `HTTP 409` with a one-click **Switch to Log In** prompt.
- **Demo Fan Account (for quick testing):** Sign up any fresh email or test duplicate-email protection directly in the modal.
- **Admin Account (RBAC Testing):** Public registration cannot elevate privileges (`403` on `/api/matches/:id/simulate` for fans). In deployments, an admin account is seeded strictly from server-side environment variables (`ADMIN_EMAIL` and `ADMIN_PASSWORD` — never committed to source control).

---

## Feature Status Matrix

| Requirement | Status | Verification |
|---|---|---|
| **M1** Auth & Role-Based Access (`fan` / `admin`) | ✅ Implemented & Live | JWT + bcrypt, `409` duplicate guard, `403` fan guard on `/simulate`, tested in `contract.test.ts` |
| **M2** Live Feed, Scorecard & `demo` Simulator | ✅ Implemented & Live | 2.5s simulator, `UNIQUE(match_id, seq)`, extras & legal overs verified in `cricket-engine.test.ts` |
| **M3** WebSocket Streaming & Reconnect Replay | ✅ Implemented & Live | Native `ws` `/ws?since=<seq>` with race-safe buffer replay, benchmarked at 50 concurrent clients |
| **M4** Over Predictions & Live Leaderboard | ✅ Implemented & Live | Over-start lock, `10/3/0` scoring, `409` duplicate prevention verified in `predictions.test.ts` |
| **M5** Rate-Limited & AI-Moderated Fan Chat | ✅ Implemented & Live | Sliding-window `5 msgs / 10s` (`429`) + 2-layer abuse filter (`422`) verified in unit & contract tests |
| **M6** Grounded AI Commentary & Ask the Match | ✅ Implemented & Live | Async non-blocking commentary + Fact Ledger + numeric verifier + out-of-scope refusals |
| **M7** Editorial Responsive UI & Accessibility | ✅ Implemented & Live | Full-width Broadcast Hero + 2-column editorial workspace, light/dark toggle, `aria-live`, keyboard tabs |
| **G1** Multi-Instance WS Scaling (`RedisPubSubBus`) | ✅ Implemented & Tested | `redis-pubsub.test.ts` + `docker-compose.yml` (`api-1`, `api-2` behind Nginx) |
| **G2** AI Innings Highlights Summary | ✅ Implemented & Live | Auto-generated on innings completion and broadcast over WebSocket |
| **Bonus** Offline PWA, Web Push & Voice Q&A | ✅ Implemented & Live | `manifest.webmanifest`, `sw.js`, VAPID Web Push, Web Speech API mic + speech synthesis |

---

## AI Usage Log

- **Tools Used:** AI coding assistants were used as pair-programming tools to accelerate TypeScript scaffolding, CSS layout refinement, and test authoring, with every line reviewed and verified locally and on Render.
- **What AI Helped Generate:** Initial React components (`Scoreboard`, `ScorecardView`, `PredictionsPanel`, `FanChat`, `AskMatch`), Express routers, SQL schema migrations, and unit/integration test suites.
- **Manual Reviews, Bug Fixes & Customizations:**
  - Fixed a live state snapshot bug in `server/src/cricket/engine.ts` where passing `inningsOverride` on regular deliveries cleared `nextPredictableOver` (`"Innings break"` appearing mid-innings).
  - Replaced generic stacked dark boxes with a custom full-bleed Broadcast Hero, end-of-over commentary summary dividers, two-tone live win predictor bar, and an SVG over-by-over Manhattan chart.
  - Added varied deterministic commentary templates to avoid repetitive consecutive dot-ball text when running without external LLM keys.
  - Upgraded `AuthModal` and `Header` so `Sign In` defaults to `Log In`, duplicate `409` signups offer a one-click `Switch to Log In` button, and logging out requires explicit confirmation (`AccountModal`).
  - Verified all 13 unit/integration/load tests (`npm test`) and tested live production endpoints on Render (`https://krikbuzz-live-gmw2.onrender.com`).
