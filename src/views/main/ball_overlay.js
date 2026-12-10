const { ipcRenderer } = require('electron');
const { computeSlingshotLaunch, stepBallPhysics } = require('../../utils/ball_physics');

const canvas = document.getElementById('aim-canvas');
const ctx = canvas.getContext('2d');
const ballWrap = document.getElementById('ball-wrap');
const ballBody = document.getElementById('ball-body');
const ballSvg = document.getElementById('ball-svg');
const hudScoreEl = document.getElementById('ball-hud-score');
const hudCloseBtn = document.getElementById('ball-hud-close');

const BALL_RADIUS = 22;
let displayOriginX = 0;
let displayOriginY = 0;

let mode = 'ready'; // 'ready' | 'dragging' | 'flying' | 'waiting'
let ball = { x: window.innerWidth * 0.5, y: window.innerHeight * 0.5, vx: 0, vy: 0, angle: 0 };
let dragPos = { x: ball.x, y: ball.y };
let animFrame = null;
let lastIgnoreState = null;
let ignoreMouseTimer = null;
let lastBallTrackEmitAt = 0;
let notifiedSlowing = false;

function resizeCanvas() {
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
}
resizeCanvas();
window.addEventListener('resize', resizeCanvas);

function setIgnoreMouse(ignore, { immediate = false } = {}) {
  if (!ignore) {
    if (ignoreMouseTimer) {
      clearTimeout(ignoreMouseTimer);
      ignoreMouseTimer = null;
    }
    if (lastIgnoreState !== false) {
      lastIgnoreState = false;
      ipcRenderer.send('ball-overlay-ignore-mouse', false);
    }
    return;
  }

  if (immediate) {
    if (ignoreMouseTimer) {
      clearTimeout(ignoreMouseTimer);
      ignoreMouseTimer = null;
    }
    if (lastIgnoreState !== true) {
      lastIgnoreState = true;
      ipcRenderer.send('ball-overlay-ignore-mouse', true);
    }
    return;
  }

  if (lastIgnoreState !== true && !ignoreMouseTimer) {
    ignoreMouseTimer = setTimeout(() => {
      ignoreMouseTimer = null;
      if (mode !== 'dragging' && lastIgnoreState !== true) {
        lastIgnoreState = true;
        ipcRenderer.send('ball-overlay-ignore-mouse', true);
      }
    }, 80);
  }
}

function updateBallDom() {
  ballWrap.style.left = `${Math.round(ball.x)}px`;
  ballWrap.style.top = `${Math.round(ball.y)}px`;
  ballSvg.style.transform = `rotate(${Math.round(ball.angle)}deg)`;
  ballWrap.classList.toggle('is-ready', mode === 'ready');
  ballWrap.classList.toggle('is-dragging', mode === 'dragging');
  ballWrap.classList.toggle('is-flying', mode === 'flying');
  ballWrap.classList.toggle('is-waiting', mode === 'waiting');
}

function clearAimCanvas() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function drawSlingshotAim(launch) {
  clearAimCanvas();
  if (mode !== 'dragging' || launch.pullDistance < 4) return;

  const p = launch.powerRatio;
  const strokeColor = p > 0.72 ? '#fb7185' : (p > 0.4 ? '#fbbf24' : '#84cc16');

  // 1. 拉弓橡皮筋線（球心 -> 拉曳點）
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ball.x, ball.y);
  ctx.lineTo(launch.clampedDragX, launch.clampedDragY);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.stroke();

  // 拉曳尾端圓點
  ctx.beginPath();
  ctx.arc(launch.clampedDragX, launch.clampedDragY, 7, 0, Math.PI * 2);
  ctx.fillStyle = strokeColor;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();

  // 2. 反方向發射預測虛線點（往球要飛出去的方向延伸）
  if (launch.canLaunch) {
    let simX = ball.x;
    let simY = ball.y;
    let simVx = launch.vx;
    let simVy = launch.vy;
    for (let i = 1; i <= 8; i++) {
      simX += simVx * 2.2;
      simY += simVy * 2.2;
      simVx *= 0.94;
      simVy *= 0.94;
      const radius = Math.max(2.2, 6 - i * 0.45);
      ctx.beginPath();
      ctx.arc(simX, simY, radius, 0, Math.PI * 2);
      ctx.fillStyle = strokeColor;
      ctx.globalAlpha = Math.max(0.18, 0.9 - i * 0.09);
      ctx.fill();
    }
  }
  ctx.restore();
}

function spawnBurst(x, y, text = '✨ +12 MP') {
  const el = document.createElement('div');
  el.className = 'ball-burst';
  el.style.left = `${Math.round(x)}px`;
  el.style.top = `${Math.round(y)}px`;
  el.style.color = '#fef08a';
  el.textContent = text;
  document.body.appendChild(el);
  setTimeout(() => { el.remove(); }, 900);
}

function runPhysicsLoop() {
  if (mode !== 'flying') return;

  const bounds = {
    minX: BALL_RADIUS + 8,
    maxX: window.innerWidth - BALL_RADIUS - 8,
    minY: BALL_RADIUS + 64,
    maxY: window.innerHeight - BALL_RADIUS - 16
  };

  const next = stepBallPhysics(ball, bounds);
  ball.x = next.x;
  ball.y = next.y;
  ball.vx = next.vx;
  ball.vy = next.vy;
  ball.angle = next.angle;

  if (next.bounced) {
    ballBody.style.transform = 'scale(1.16, 0.86)';
    setTimeout(() => { ballBody.style.transform = ''; }, 90);
  }

  updateBallDom();

  const now = Date.now();
  if (now - lastBallTrackEmitAt >= 180) {
    lastBallTrackEmitAt = now;
    ipcRenderer.send('ball-game-event', {
      type: 'ball-moved',
      screenX: Math.round(displayOriginX + ball.x),
      screenY: Math.round(displayOriginY + ball.y)
    });
  }

  // 球即將停下前一刻通知 Wiki Wiki 進入興奮準備衝刺
  if (!notifiedSlowing && !next.stopped && next.speed < 3.2) {
    notifiedSlowing = true;
    ipcRenderer.send('ball-game-event', {
      type: 'ball-slowing',
      screenX: Math.round(displayOriginX + ball.x),
      screenY: Math.round(displayOriginY + ball.y)
    });
  }

  if (next.stopped) {
    mode = 'waiting';
    updateBallDom();
    setIgnoreMouse(true, { immediate: true });
    ipcRenderer.send('ball-game-event', {
      type: 'ball-stopped',
      screenX: Math.round(displayOriginX + ball.x),
      screenY: Math.round(displayOriginY + ball.y)
    });
    return;
  }

  animFrame = requestAnimationFrame(runPhysicsLoop);
}

function clampLocalPos(localX, localY) {
  return {
    x: Math.max(BALL_RADIUS + 20, Math.min(window.innerWidth - BALL_RADIUS - 20, localX)),
    y: Math.max(BALL_RADIUS + 80, Math.min(window.innerHeight - BALL_RADIUS - 24, localY))
  };
}

// 滑鼠互動穿透判定（離開加入 80ms 防抖，避免邊緣游標閃爍）
window.addEventListener('mousemove', (e) => {
  if (mode === 'dragging') {
    setIgnoreMouse(false);
    dragPos = { x: e.clientX, y: e.clientY };
    const launch = computeSlingshotLaunch(ball, dragPos);
    drawSlingshotAim(launch);
    return;
  }

  const target = e.target && typeof e.target.closest === 'function'
    ? e.target
    : e.target?.parentElement;
  const selector = mode === 'ready' ? '#ball-hud-pill, #ball-wrap' : '#ball-hud-pill';
  const overInteractive = Boolean(target && target.closest(selector));
  setIgnoreMouse(!overInteractive);
});

ballWrap.addEventListener('mousedown', (e) => {
  if (e.button !== 0 || mode !== 'ready') return;
  e.preventDefault();
  mode = 'dragging';
  dragPos = { x: e.clientX, y: e.clientY };
  setIgnoreMouse(false);
  updateBallDom();
});

window.addEventListener('mouseup', () => {
  if (mode !== 'dragging') return;
  const launch = computeSlingshotLaunch(ball, dragPos);
  clearAimCanvas();

  if (!launch.canLaunch) {
    mode = 'ready';
    updateBallDom();
    return;
  }

  ball.vx = launch.vx;
  ball.vy = launch.vy;
  mode = 'flying';
  lastBallTrackEmitAt = 0;
  notifiedSlowing = false;
  updateBallDom();
  setIgnoreMouse(true, { immediate: true });
  ipcRenderer.send('ball-game-event', {
    type: 'ball-launched',
    screenX: Math.round(displayOriginX + ball.x),
    screenY: Math.round(displayOriginY + ball.y),
    vx: launch.vx
  });

  if (animFrame) cancelAnimationFrame(animFrame);
  animFrame = requestAnimationFrame(runPhysicsLoop);
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    ipcRenderer.send('ball-game-event', { type: 'exit-requested' });
  }
});

if (hudCloseBtn) {
  hudCloseBtn.addEventListener('click', () => {
    ipcRenderer.send('ball-game-event', { type: 'exit-requested' });
  });
}

ipcRenderer.on('ball-overlay-init', (_event, payload = {}) => {
  displayOriginX = Number(payload.displayX) || 0;
  displayOriginY = Number(payload.displayY) || 0;
  const local = clampLocalPos(
    (Number(payload.screenX) || (displayOriginX + window.innerWidth * 0.5)) - displayOriginX,
    (Number(payload.screenY) || (displayOriginY + window.innerHeight * 0.5)) - displayOriginY
  );
  ball = { x: local.x, y: local.y, vx: 0, vy: 0, angle: 0 };
  mode = 'ready';
  clearAimCanvas();
  updateBallDom();
  setIgnoreMouse(true);
});

ipcRenderer.on('ball-overlay-command', (_event, cmd = {}) => {
  if (cmd.type === 'ball-picked-up') {
    spawnBurst(ball.x, ball.y, cmd.burstText || '✨ +12 MP');
    if (hudScoreEl && typeof cmd.score === 'number') {
      hudScoreEl.textContent = `已撿 ${cmd.score} 次`;
    }
    ballWrap.style.opacity = '0';
  } else if (cmd.type === 'respawn-ball') {
    const local = clampLocalPos(
      (Number(cmd.screenX) || (displayOriginX + window.innerWidth * 0.5)) - displayOriginX,
      (Number(cmd.screenY) || (displayOriginY + window.innerHeight * 0.5)) - displayOriginY
    );
    ball = { x: local.x, y: local.y, vx: 0, vy: 0, angle: 0 };
    mode = 'ready';
    ballWrap.style.opacity = '1';
    clearAimCanvas();
    updateBallDom();
  }
});

updateBallDom();
