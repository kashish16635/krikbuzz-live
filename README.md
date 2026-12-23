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
