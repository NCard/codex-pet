/**
 * 陪伴等級提升慶祝動作與特效控制器 (levelup_fx.js)
 * 升級時觸發雙連跳躍、開心舉翅動作、暖金光環、星芒粒子與往上飄升的「LEVEL UP!」文字。
 */

const SPARKLE_SPECS = Object.freeze([
  { left: '16%', top: '62%', delay: '0.00s', size: '13px', char: '✦' },
  { left: '84%', top: '58%', delay: '0.08s', size: '14px', char: '★' },
  { left: '24%', top: '28%', delay: '0.16s', size: '11px', char: '✧' },
  { left: '78%', top: '24%', delay: '0.22s', size: '12px', char: '✦' },
  { left: '46%', top: '16%', delay: '0.12s', size: '10px', char: '★' },
  { left: '58%', top: '70%', delay: '0.28s', size: '12px', char: '✧' }
]);

function createLevelUpFxController({ fxEl, kiwi, getSpriteAnimator } = {}) {
  let cleanupTimer = null;

  function play({ level = null, durationMs = 2100 } = {}) {
    if (cleanupTimer) {
      clearTimeout(cleanupTimer);
      cleanupTimer = null;
    }

    if (kiwi && kiwi.classList) {
      kiwi.classList.remove('jumping', 'levelup-bounce');
      void kiwi.offsetWidth;
      kiwi.classList.add('levelup-bounce');
    }

    const animator = typeof getSpriteAnimator === 'function' ? getSpriteAnimator() : null;
    if (animator && typeof animator.triggerPosePreview === 'function') {
      try {
        animator.triggerPosePreview('happy', Math.min(1800, durationMs));
      } catch (_) {}
    }

    if (fxEl) {
      const lvBadge = Number.isFinite(Number(level)) && Number(level) > 0
        ? `<span class="levelup-lv-sub">Lv.${Math.round(Number(level))}</span>`
        : '';
      const sparklesHtml = SPARKLE_SPECS.map((s) => (
        `<span class="levelup-sparkle" style="left:${s.left}; top:${s.top}; animation-delay:${s.delay}; font-size:${s.size};">${s.char}</span>`
      )).join('');

      fxEl.innerHTML = `
        <div class="levelup-aura"></div>
        ${sparklesHtml}
        <div class="levelup-float-text">
          <span class="levelup-main-word">LEVEL UP!</span>
          ${lvBadge}
        </div>
      `;
      fxEl.style.display = 'block';
      fxEl.classList.remove('is-playing');
      void fxEl.offsetWidth;
      fxEl.classList.add('is-playing');
    }

    cleanupTimer = setTimeout(() => {
      if (kiwi && kiwi.classList) {
        kiwi.classList.remove('levelup-bounce');
      }
      if (fxEl) {
        fxEl.classList.remove('is-playing');
        fxEl.style.display = 'none';
        fxEl.innerHTML = '';
      }
      cleanupTimer = null;
    }, durationMs);
  }

  function destroy() {
    if (cleanupTimer) {
      clearTimeout(cleanupTimer);
      cleanupTimer = null;
    }
  }

  return { play, destroy };
}

module.exports = {
  createLevelUpFxController
};
