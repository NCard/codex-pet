/**
 * Wiki Wiki 追球小遊戲物理與反方向彈射運算模組 (ball_physics.js)
 * 純邏輯模組（無 DOM 依賴），供 ball_overlay.js 與單元測試共用。
 */

function computeSlingshotLaunch(ballPos, dragPos, {
  maxPull = 160,
  minPull = 14,
  powerScale = 0.24,
  maxSpeed = 34
} = {}) {
  // 反方向彈射向量：從拉曳點指向球心
  const rawDx = (ballPos.x || 0) - (dragPos.x || 0);
  const rawDy = (ballPos.y || 0) - (dragPos.y || 0);
  const rawDist = Math.hypot(rawDx, rawDy);

  if (rawDist < 0.001) {
    return {
      canLaunch: false,
      vx: 0,
      vy: 0,
      powerRatio: 0,
      pullDistance: 0,
      clampedDragX: ballPos.x,
      clampedDragY: ballPos.y
    };
  }

  const clampedDist = Math.min(rawDist, maxPull);
  const ux = rawDx / rawDist;
  const uy = rawDy / rawDist;
  const powerRatio = Math.min(1, clampedDist / maxPull);
  const canLaunch = clampedDist >= minPull;
  const speed = canLaunch ? Math.min(maxSpeed, clampedDist * powerScale) : 0;

  return {
    canLaunch,
    vx: canLaunch ? ux * speed : 0,
    vy: canLaunch ? uy * speed : 0,
    powerRatio,
    pullDistance: clampedDist,
    clampedDragX: ballPos.x - ux * clampedDist,
    clampedDragY: ballPos.y - uy * clampedDist
  };
}

function stepBallPhysics(state, bounds, {
  friction = 0.972,
  bounce = 0.76,
  stopSpeed = 0.55
} = {}) {
  let x = state.x + state.vx;
  let y = state.y + state.vy;
  let vx = state.vx;
  let vy = state.vy;
  let angle = state.angle || 0;
  let bounced = false;

  const minX = bounds.minX ?? 0;
  const maxX = bounds.maxX ?? 1920;
  const minY = bounds.minY ?? 0;
  const maxY = bounds.maxY ?? 1080;

  if (x < minX) {
    x = minX;
    vx = Math.abs(vx) * bounce;
    bounced = true;
  } else if (x > maxX) {
    x = maxX;
    vx = -Math.abs(vx) * bounce;
    bounced = true;
  }

  if (y < minY) {
    y = minY;
    vy = Math.abs(vy) * bounce;
    bounced = true;
  } else if (y > maxY) {
    y = maxY;
    vy = -Math.abs(vy) * bounce;
    bounced = true;
  }

  vx *= friction;
  vy *= friction;

  const speed = Math.hypot(vx, vy);
  const spinDir = vx >= 0 ? 1 : -1;
  angle = (angle + speed * 4.2 * spinDir) % 360;

  const stopped = speed < stopSpeed;
  if (stopped) {
    vx = 0;
    vy = 0;
  }

  return {
    x,
    y,
    vx,
    vy,
    angle,
    speed: stopped ? 0 : speed,
    bounced,
    stopped
  };
}

module.exports = {
  computeSlingshotLaunch,
  stepBallPhysics
};
