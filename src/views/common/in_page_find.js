/**
 * 共用對話內搜尋列 (Ctrl+F) 元件 (in_page_find.js)
 * 供歷史紀錄視窗與展開檢閱板共用：即時高亮目前對話內容、跳轉上一筆／下一筆、ESC 關閉。
 */

function createInPageFind({
  containerEl,
  hostEl = document.body,
  placeholder = '在目前對話中搜尋...'
} = {}) {
  let barEl = null;
  let inputEl = null;
  let countEl = null;
  let prevBtn = null;
  let nextBtn = null;
  let closeBtn = null;

  let matches = [];
  let activeIndex = -1;
  let openState = false;

  function ensureBar() {
    if (barEl) return;
    barEl = document.createElement('div');
    barEl.className = 'in-page-find-bar';
    barEl.style.display = 'none';
    barEl.setAttribute('role', 'search');
    barEl.innerHTML = `
      <input type="text" class="in-page-find-input" placeholder="${placeholder}" autocomplete="off" />
      <span class="in-page-find-count"></span>
      <button type="button" class="in-page-find-btn" data-find-action="prev" title="上一筆 (Shift+Enter)">▲</button>
      <button type="button" class="in-page-find-btn" data-find-action="next" title="下一筆 (Enter)">▼</button>
      <button type="button" class="in-page-find-btn close" data-find-action="close" title="關閉 (ESC)">✕</button>
    `;
    (hostEl || document.body).appendChild(barEl);

    inputEl = barEl.querySelector('.in-page-find-input');
    countEl = barEl.querySelector('.in-page-find-count');
    prevBtn = barEl.querySelector('[data-find-action="prev"]');
    nextBtn = barEl.querySelector('[data-find-action="next"]');
    closeBtn = barEl.querySelector('[data-find-action="close"]');

    inputEl.addEventListener('input', () => {
      runSearch(inputEl.value, { autoScroll: true });
    });

    inputEl.addEventListener('keydown', (e) => {
      if (e.isComposing) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        step(e.shiftKey ? -1 : 1);
      }
    });

    prevBtn.addEventListener('click', () => step(-1));
    nextBtn.addEventListener('click', () => step(1));
    closeBtn.addEventListener('click', () => close());
  }

  function clearHighlights() {
    if (!containerEl) return;
    const marks = Array.from(containerEl.querySelectorAll('mark.in-page-find-mark'));
    for (const mark of marks) {
      const parent = mark.parentNode;
      if (!parent) continue;
      parent.replaceChild(document.createTextNode(mark.textContent || ''), mark);
      parent.normalize();
    }
    matches = [];
    activeIndex = -1;
  }

  function updateCountUI(query) {
    if (!countEl) return;
    const q = String(query || '').trim();
    if (!q) {
      countEl.textContent = '';
      countEl.classList.remove('no-result');
      if (prevBtn) prevBtn.disabled = true;
      if (nextBtn) nextBtn.disabled = true;
      return;
    }
    if (matches.length === 0) {
      countEl.textContent = '0 / 0';
      countEl.classList.add('no-result');
      if (prevBtn) prevBtn.disabled = true;
      if (nextBtn) nextBtn.disabled = true;
    } else {
      countEl.textContent = `${activeIndex + 1} / ${matches.length}`;
      countEl.classList.remove('no-result');
      if (prevBtn) prevBtn.disabled = false;
      if (nextBtn) nextBtn.disabled = false;
    }
  }

  function activateMatch(index, { scroll = true } = {}) {
    if (matches.length === 0) {
      activeIndex = -1;
      return;
    }
    matches.forEach((m) => m.classList.remove('is-active'));
    activeIndex = ((index % matches.length) + matches.length) % matches.length;
    const activeMark = matches[activeIndex];
    if (activeMark) {
      activeMark.classList.add('is-active');
      if (scroll && typeof activeMark.scrollIntoView === 'function') {
        activeMark.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
    }
  }

  function runSearch(rawQuery, { autoScroll = true } = {}) {
    clearHighlights();
    const query = String(rawQuery || '').trim();
    if (!query || !containerEl) {
      updateCountUI(query);
      return 0;
    }

    const queryLower = query.toLowerCase();
    const walker = document.createTreeWalker(containerEl, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node || !node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest('script, style, button, input, textarea, select, .in-page-find-bar')) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    const textNodes = [];
    let current;
    while ((current = walker.nextNode())) {
      textNodes.push(current);
    }

    for (const textNode of textNodes) {
      const value = textNode.nodeValue || '';
      const lower = value.toLowerCase();
      let pos = lower.indexOf(queryLower);
      if (pos === -1) continue;

      const frag = document.createDocumentFragment();
      let lastPos = 0;
      while (pos !== -1) {
        if (pos > lastPos) {
          frag.appendChild(document.createTextNode(value.slice(lastPos, pos)));
        }
        const mark = document.createElement('mark');
        mark.className = 'in-page-find-mark';
        mark.textContent = value.slice(pos, pos + query.length);
        frag.appendChild(mark);
        matches.push(mark);

        lastPos = pos + query.length;
        pos = lower.indexOf(queryLower, lastPos);
      }
      if (lastPos < value.length) {
        frag.appendChild(document.createTextNode(value.slice(lastPos)));
      }
      if (textNode.parentNode) {
        textNode.parentNode.replaceChild(frag, textNode);
      }
    }

    if (matches.length > 0) {
      activateMatch(0, { scroll: autoScroll });
    }
    updateCountUI(query);
    return matches.length;
  }

  function step(delta) {
    if (matches.length === 0) return;
    activateMatch(activeIndex + delta, { scroll: true });
    updateCountUI(inputEl ? inputEl.value : '');
  }

  function open() {
    ensureBar();
    openState = true;
    barEl.style.display = 'flex';
    if (inputEl) {
      inputEl.focus();
      inputEl.select();
      if (inputEl.value.trim()) {
        runSearch(inputEl.value, { autoScroll: true });
      } else {
        updateCountUI('');
      }
    }
  }

  function close() {
    openState = false;
    clearHighlights();
    if (barEl) barEl.style.display = 'none';
  }

  function isOpen() {
    return openState;
  }

  function refresh() {
    if (!openState || !inputEl) return;
    const q = inputEl.value.trim();
    if (q) {
      runSearch(q, { autoScroll: false });
    } else {
      clearHighlights();
      updateCountUI('');
    }
  }

  return {
    open,
    close,
    isOpen,
    refresh,
    step
  };
}

module.exports = {
  createInPageFind
};
