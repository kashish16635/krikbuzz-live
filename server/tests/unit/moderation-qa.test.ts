import assert from 'node:assert/strict';
import test from 'node:test';
import { createInitialMatchState, applyBall } from '../../src/cricket/engine.js';
import { createDbClient } from '../../src/db/client.js';
import { runMigrations } from '../../src/db/schema.js';
import type { LlmClient } from '../../src/services/ai.js';
import { moderateChatMessage } from '../../src/services/moderation.js';
import { askTheMatch, verifyGroundedNumbers } from '../../src/services/qa.js';

const offlineLlm: LlmClient = {
  providerName: 'fallback',
  isLiveLlmConfigured: false,
  async complete() {
    return null;
  },
};

test('moderation blocks profanity and obfuscated abuse while allowing cricket banter', async () => {
  const clean1 = await moderateChatMessage('What a cover drive by Kohli! 4 runs!', offlineLlm);
  assert.equal(clean1.allowed, true);

  const clean2 = await moderateChatMessage('Terrible bowling over, need a wicket fast', offlineLlm);
  assert.equal(clean2.allowed, true);

  const abuse1 = await moderateChatMessage('You are a fucking idiot', offlineLlm);
  assert.equal(abuse1.allowed, false);

  const abuse2 = await moderateChatMessage('f*ck this umpire b1tch', offlineLlm);
  assert.equal(abuse2.allowed, false);
});

test('verifyGroundedNumbers rejects hallucinated numbers absent from match ledger', () => {
  const allowed = ['0', '1', '2', '3', '4', '6', '10', '42', '12', '175.0'];
  assert.equal(verifyGroundedNumbers('V. Kohli scored 42 off 12 balls.', allowed), true);
  assert.equal(verifyGroundedNumbers('V. Kohli scored 89 off 12 balls.', allowed), false);
});

test('askTheMatch answers strictly from persisted balls and refuses out-of-scope questions', async () => {
  const db = createDbClient({ databaseUrl: null, sqlitePath: ':memory:' });
  await runMigrations(db);

  let state = createInitialMatchState({ matchId: 'demo', title: 'IND vs AUS', oversLimit: 10 });
  const balls = [
    applyBall(state, { batterRuns: 4 }, 'b1'),
  ];
  state = balls[0].nextState;
  const b2 = applyBall(state, { batterRuns: 6 }, 'b2');
  state = b2.nextState;

  const now = new Date().toISOString();
  await db.execute(
    `INSERT INTO matches (id, title, format, overs_limit, team1, team2, status, cycle, last_seq, state_json, innings_summaries_json, created_at, updated_at)
     VALUES ('demo', 'IND vs AUS', 'T10', 10, 'IND', 'AUS', 'live', 1, $1, $2, '[]', $3, $3)`,
    [state.lastSeq, JSON.stringify(state), now]
  );

  for (const ball of [balls[0].ball, b2.ball]) {
    await db.execute(
      `INSERT INTO balls (id, match_id, cycle, seq, innings, over_num, ball_in_over, over_label,
         runs, batter_runs, extras, extra_type, is_legal, is_wicket, wicket_type,
         batter, non_striker, bowler, commentary, scoreboard_json, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21)`,
      [
        ball.id, ball.matchId, ball.cycle, ball.seq, ball.innings, ball.over, ball.ballInOver,
        ball.overLabel, ball.runs, ball.batterRuns, ball.extras, ball.extraType, ball.isLegal,
        ball.isWicket, ball.wicketType, ball.batter, ball.nonStriker, ball.bowler,
        ball.commentary, JSON.stringify(ball.scoreboard), ball.createdAt,
      ]
    );
  }

  const topScorerRes = await askTheMatch({
    db,
    matchId: 'demo',
    question: 'Who is the top scorer?',
    llm: offlineLlm,
  });
  assert.equal(topScorerRes.refused, false);
  assert.match(topScorerRes.answer, /R\. Sharma/);
  assert.match(topScorerRes.answer, /10 runs/);

  const weatherRes = await askTheMatch({
    db,
    matchId: 'demo',
    question: 'What is the weather forecast at the stadium?',
    llm: offlineLlm,
  });
  assert.equal(weatherRes.refused, true);
  assert.match(weatherRes.answer, /cannot answer/i);

  // Even if an external LLM tries to hallucinate a fake stat (999), numeric verifier catches it!
  const hallucinatingLlm: LlmClient = {
    providerName: 'mock',
    isLiveLlmConfigured: true,
    async complete() {
      return 'M. Starc bowled at 155 kmph and took 999 wickets.';
    },
  };
  const guardedRes = await askTheMatch({
    db,
    matchId: 'demo',
    question: 'Tell me about M. Starc speed',
    llm: hallucinatingLlm,
  });
  assert.doesNotMatch(guardedRes.answer, /999/);

  await db.close();
});
