import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyBall,
  calcRunRate,
  createInitialMatchState,
  formatOvers,
} from '../../src/cricket/engine.js';

test('formatOvers and calcRunRate compute cricket figures accurately', () => {
  assert.equal(formatOvers(0), '0.0');
  assert.equal(formatOvers(5), '0.5');
  assert.equal(formatOvers(6), '1.0');
  assert.equal(formatOvers(14), '2.2');

  assert.equal(calcRunRate(0, 0), 0);
  assert.equal(calcRunRate(12, 6), 12);
  assert.equal(calcRunRate(25, 15), 10);
});

test('wides and no-balls increment seq and runs without advancing legal overs', () => {
  let state = createInitialMatchState({ matchId: 't1', title: 'Test', oversLimit: 2 });

  // Ball 1: Wide
  let res = applyBall(state, { batterRuns: 0, extras: 1, extraType: 'wd' }, 'b1');
  state = res.nextState;
  assert.equal(res.ball.seq, 1);
  assert.equal(res.ball.isLegal, false);
  assert.equal(res.ball.scoreboard.runs, 1);
  assert.equal(res.ball.scoreboard.overs, '0.0');
  assert.equal(state.innings1.startedOver, 1);

  // Ball 2: No-ball hit for 4
  res = applyBall(state, { batterRuns: 4, extras: 1, extraType: 'nb' }, 'b2');
  state = res.nextState;
  assert.equal(res.ball.seq, 2);
  assert.equal(res.ball.isLegal, false);
  assert.equal(res.ball.scoreboard.runs, 6);
  assert.equal(res.ball.scoreboard.overs, '0.0');

  // 6 legal deliveries complete Over 1
  for (let i = 0; i < 6; i++) {
    res = applyBall(state, { batterRuns: 1 }, `legal-${i}`);
    state = res.nextState;
  }
  assert.equal(res.ball.scoreboard.overs, '1.0');
  assert.equal(res.ball.scoreboard.runs, 12);
  assert.deepEqual(res.ball.completedOverInfo, {
    innings: 1,
    over: 1,
    totalRuns: 12,
  });
});

test('byes do not charge runs to bowler stats', () => {
  const state = createInitialMatchState({ matchId: 't2', title: 'Test', oversLimit: 2 });
  const res = applyBall(state, { batterRuns: 0, extras: 4, extraType: 'b' }, 'bye-1');
  assert.equal(res.ball.scoreboard.runs, 4);
  assert.equal(res.ball.scoreboard.overs, '0.1');
  assert.equal(res.ball.scoreboard.bowler.runs, 0);
});

test('innings 1 completion transitions cleanly to innings 2 with target and chase win', () => {
  let state = createInitialMatchState({ matchId: 't3', title: 'Test', oversLimit: 1 });

  // Bowl 6 balls of 2 runs each -> 12/0 in 1.0 over -> Target 13
  let lastBall;
  for (let i = 0; i < 6; i++) {
    const res = applyBall(state, { batterRuns: 2 }, `i1-${i}`);
    state = res.nextState;
    lastBall = res.ball;
  }
  assert.equal(lastBall?.inningsEnded, 1);
  assert.equal(state.activeInnings, 2);
  assert.equal(state.target, 13);

  // Innings 2: two sixes + 1 single -> 13/0 -> AUS wins by 10 wickets
  state = applyBall(state, { batterRuns: 6 }, 'i2-1').nextState;
  state = applyBall(state, { batterRuns: 6 }, 'i2-2').nextState;
  const chaseEnd = applyBall(state, { batterRuns: 1 }, 'i2-3');
  assert.equal(chaseEnd.ball.matchEnded, true);
  assert.equal(chaseEnd.nextState.status, 'completed');
  assert.equal(chaseEnd.nextState.resultText, 'AUS won by 10 wickets');
});
