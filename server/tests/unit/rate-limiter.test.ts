import assert from 'node:assert/strict';
import test from 'node:test';
import { MemorySlidingWindowLimiter } from '../../src/middleware/rateLimit.js';

test('sliding window limiter enforces max 5 messages per 10 seconds', async () => {
  let fakeNow = 100_000;
  const limiter = new MemorySlidingWindowLimiter(5, 10_000, () => fakeNow);

  for (let i = 0; i < 5; i++) {
    const res = await limiter.check('chat:demo:user1');
    assert.equal(res.allowed, true);
    assert.equal(res.remaining, 4 - i);
  }

  const blocked = await limiter.check('chat:demo:user1');
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.ok(blocked.resetAfterMs > 0);

  // Advance clock by 10.001s -> window clears
  fakeNow += 10_001;
  const recovered = await limiter.check('chat:demo:user1');
  assert.equal(recovered.allowed, true);

  await limiter.close();
});
