const test = require('node:test');
const assert = require('node:assert/strict');
const { computeSlingshotLaunch, stepBallPhysics } = require('../src/utils/ball_physics');

test('computeSlingshotLaunch launches in exact opposite direction of drag pull', () => {
  const ballPos = { x: 500, y: 400 };
  // Drag down-left by (-100, +100) -> launches up-right (+vx, -vy)
  const res = computeSlingshotLaunch(ballPos, { x: 400, y: 500 });
  assert.equal(res.canLaunch, true);
  assert.ok(res.vx > 0);
  assert.ok(res.vy < 0);
  assert.ok(res.powerRatio > 0.5 && res.powerRatio <= 1);
});

test('computeSlingshotLaunch ignores tiny pulls below minPull and clamps excessive pulls', () => {
  const tiny = computeSlingshotLaunch({ x: 100, y: 100 }, { x: 105, y: 103 });
  assert.equal(tiny.canLaunch, false);
  assert.equal(tiny.vx, 0);
  assert.equal(tiny.vy, 0);

  const huge = computeSlingshotLaunch({ x: 500, y: 500 }, { x: 0, y: 500 }, { maxPull: 160 });
  assert.equal(huge.canLaunch, true);
  assert.equal(huge.pullDistance, 160);
  assert.equal(huge.powerRatio, 1);
  assert.equal(Math.round(huge.clampedDragX), 340);
});

test('stepBallPhysics bounces off walls, decelerates with friction, and stops cleanly', () => {
  const bounds = { minX: 20, maxX: 300, minY: 20, maxY: 300 };
  const bounced = stepBallPhysics({ x: 295, y: 100, vx: 15, vy: 0, angle: 0 }, bounds);
  assert.equal(bounced.bounced, true);
  assert.equal(bounced.x, 300);
  assert.ok(bounced.vx < 0);

  const stopped = stepBallPhysics({ x: 100, y: 100, vx: 0.2, vy: 0.1, angle: 0 }, bounds);
  assert.equal(stopped.stopped, true);
  assert.equal(stopped.vx, 0);
  assert.equal(stopped.vy, 0);
});
