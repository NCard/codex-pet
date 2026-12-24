/**
 * 60fps 自適應平滑串流追趕引擎 (smooth_stream.js)
 * 仿 ChatGPT / Gemini 網頁版前端緩衝：短字溫和逐字流暢呈現、長文大塊湧入時自動按比例加速追趕。
 */

function createSmoothStream({ onRender } = {}) {
  let targetText = '';
  let shownLen = 0;
  let rafId = null;
  let isFinishing = false;
  let finishResolvers = [];

  const raf = (cb) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(cb) : setTimeout(cb, 16));
  const caf = (id) => (typeof cancelAnimationFrame === 'function' ? cancelAnimationFrame(id) : clearTimeout(id));

  function resolveFinishers() {
    const list = finishResolvers.slice();
    finishResolvers = [];
    list.forEach((fn) => {
      try { fn(); } catch (_) {}
    });
  }

  function advanceSafeIndex(text, nextIdx) {
    if (nextIdx >= text.length) return text.length;
    // 避免切在 UTF-16 Surrogate Pair（例如顏文字／Emoji）中間造成亂碼
    const code = text.charCodeAt(nextIdx - 1);
    if (code >= 0xd800 && code <= 0xdbff && nextIdx < text.length) {
      return nextIdx + 1;
    }
    return nextIdx;
  }

  function tick() {
    rafId = null;
    const remaining = targetText.length - shownLen;
    if (remaining <= 0) {
      if (isFinishing) {
        isFinishing = false;
        resolveFinishers();
      }
      return;
    }

    let step;
    if (isFinishing) {
      step = Math.max(3, Math.ceil(remaining * 0.24));
    } else if (remaining <= 18) {
      step = Math.max(1, Math.min(2, remaining));
    } else if (remaining <= 60) {
      step = Math.max(2, Math.ceil(remaining * 0.12));
    } else {
      step = Math.max(4, Math.ceil(remaining * 0.16));
    }

    shownLen = advanceSafeIndex(targetText, Math.min(targetText.length, shownLen + step));
    if (typeof onRender === 'function') {
      onRender(targetText.slice(0, shownLen), shownLen >= targetText.length && isFinishing);
    }

    if (shownLen < targetText.length) {
      rafId = raf(tick);
    } else if (isFinishing) {
      isFinishing = false;
      resolveFinishers();
    }
  }

  function ensureRunning() {
    if (!rafId && shownLen < targetText.length) {
      rafId = raf(tick);
    }
  }

  function push(fullText) {
    const next = String(fullText || '');
    if (next.length < shownLen) {
      shownLen = 0;
    }
    targetText = next;
    isFinishing = false;
    ensureRunning();
  }

  function finish(finalText, maxWaitMs = 420) {
    const next = String(finalText || '');
    if (next.length < shownLen) {
      shownLen = next.length;
    }
    targetText = next;
    if (shownLen >= targetText.length) {
      if (typeof onRender === 'function' && targetText) {
        onRender(targetText, true);
      }
      return Promise.resolve();
    }
    isFinishing = true;
    ensureRunning();
    return new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(guardTimer);
        resolve();
      };
      const guardTimer = setTimeout(() => {
        if (rafId) {
          caf(rafId);
          rafId = null;
        }
        shownLen = targetText.length;
        isFinishing = false;
        if (typeof onRender === 'function' && targetText) {
          onRender(targetText, true);
        }
        done();
      }, maxWaitMs);
      finishResolvers.push(done);
    });
  }

  function cancel() {
    if (rafId) {
      caf(rafId);
      rafId = null;
    }
    targetText = '';
    shownLen = 0;
    isFinishing = false;
    resolveFinishers();
  }

  return {
    push,
    finish,
    cancel,
    getShownText: () => targetText.slice(0, shownLen)
  };
}

module.exports = {
  createSmoothStream
};
