/**
 * 共用對話內搜尋列 (Ctrl+F) 元件 (in_page_find.js)
 * 供歷史紀錄視窗與展開檢閱板共用：即時高亮目前對話內容、跳轉上一筆／下一筆、ESC 關閉。
 */

const { buildSearchRegex } = require('../../utils/search_matcher');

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
  let caseBtn = null;
  let wordBtn = null;
  let regexBtn = null;

  let caseSensitive = false;
  let wholeWord = false;
  let useRegex = false;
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
      <div class="in-page-find-flags">
        <button type="button" class="in-page-find-flag" data-find-flag="case" title="區分大小寫 (Match Case)">Aa</button>
        <button type="button" class="in-page-find-flag" data-find-flag="word" title="全字拼寫須相符 (Whole Word)">␣</button>
        <button type="button" class="in-page-find-flag" data-find-flag="regex" title="使用正規表示式 (Regex)">.*</button>
      </div>
      <span class="in-page-find-count"></span>
      <button type="button" class="in-page-find-btn" data-find-action="prev" title="上一筆 (↑ / Shift+Enter)">▲</button>
      <button type="button" class="in-page-find-btn" data-find-action="next" title="下一筆 (↓ / Enter)">▼</button>
      <button type="button" class="in-page-find-btn close" data-find-action="close" title="關閉 (ESC)">✕</button>
    `;
    (hostEl || document.body).appendChild(barEl);

    inputEl = barEl.querySelector('.in-page-find-input');
    countEl = barEl.querySelector('.in-page-find-count');
    prevBtn = barEl.querySelector('[data-find-action="prev"]');
    nextBtn = barEl.querySelector('[data-find-action="next"]');
    closeBtn = barEl.querySelector('[data-find-action="close"]');
    caseBtn = barEl.querySelector('[data-find-flag="case"]');
    wordBtn = barEl.querySelector('[data-find-flag="word"]');
    regexBtn = barEl.querySelector('[data-find-flag="regex"]');

    const syncFlagUI = () => {
      if (caseBtn) caseBtn.classList.toggle('active', caseSensitive);
      if (wordBtn) wordBtn.classList.toggle('active', wholeWord);
      if (regexBtn) regexBtn.classList.toggle('active', useRegex);
    };

    caseBtn.addEventListener('click', () => {
      caseSensitive = !caseSensitive;
      syncFlagUI();
      runSearch(inputEl.value, { autoScroll: true });
      inputEl.focus();
    });
    wordBtn.addEventListener('click', () => {
      wholeWord = !wholeWord;
      syncFlagUI();
      runSearch(inputEl.value, { autoScroll: true });
      inputEl.focus();
    });
    regexBtn.addEventListener('click', () => {
      useRegex = !useRegex;
      syncFlagUI();
      runSearch(inputEl.value, { autoScroll: true });
      inputEl.focus();
    });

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
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        step(-1);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        step(1);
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

  function updateCountUI(query, regexError = null) {
    if (!countEl) return;
    const q = String(query || '').trim();
    if (regexError) {
      countEl.textContent = '語法錯誤';
      countEl.title = regexError;
      countEl.classList.add('no-result');
      if (prevBtn) prevBtn.disabled = true;
      if (nextBtn) nextBtn.disabled = true;
      return;
    }
    countEl.title = '';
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

    const { regex, error } = buildSearchRegex(query, { caseSensitive, wholeWord, useRegex });
    if (error || !regex) {
      updateCountUI(query, error);
      return 0;
    }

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
      regex.lastIndex = 0;
      let m = regex.exec(value);
      if (!m) continue;

      const frag = document.createDocumentFragment();
      let lastPos = 0;
      let hitAny = false;
      while (m) {
        if (m[0].length === 0) {
          regex.lastIndex += 1;
          if (regex.lastIndex > value.length) break;
          m = regex.exec(value);
          continue;
        }
        hitAny = true;
        const pos = m.index;
        if (pos > lastPos) {
          frag.appendChild(document.createTextNode(value.slice(lastPos, pos)));
        }
        const mark = document.createElement('mark');
        mark.className = 'in-page-find-mark';
        mark.textContent = m[0];
        frag.appendChild(mark);
        matches.push(mark);

        lastPos = pos + m[0].length;
        m = regex.exec(value);
      }
      if (!hitAny) continue;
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
