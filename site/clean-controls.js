// clean-controls: overlay page scrollbar (the page still scrolls natively) and a custom select
// that wraps every <select>, keeping the native one as the hidden source of truth.
// Opt out per element with data-native. Re-run window.CleanControls.enhance(root) after rendering new selects.
(() => {
  if (window.CleanControls) return;
  const MIN_THUMB = 42, IDLE_MS = 1000;
  const clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  function initScrollbar() {
    if (!matchMedia('(hover: hover) and (pointer: fine)').matches) return;
    const root = document.documentElement;
    const bar = document.createElement('div'); bar.className = 'cc-sb'; bar.setAttribute('aria-hidden', 'true');
    const thumb = document.createElement('div'); thumb.className = 'cc-sb-thumb';
    bar.append(thumb); document.body.append(bar); root.classList.add('cc-ready');
    let timer = 0, dragging = false, frame = 0;
    const metrics = () => {
      const max = root.scrollHeight - innerHeight, track = bar.clientHeight - 6;
      if (max <= 1) return { hidden: true };
      const h = Math.max(MIN_THUMB, Math.round(innerHeight / root.scrollHeight * track));
      return { hidden: false, h, travel: track - h, max, off: Math.round(clamp(scrollY / max, 0, 1) * (track - h)) };
    };
    const render = () => {
      if (dragging) return;
      const m = metrics(); bar.dataset.hidden = String(m.hidden);
      if (m.hidden) return;
      thumb.style.height = m.h + 'px'; thumb.style.transform = `translate3d(0,${m.off}px,0)`;
    };
    const wake = () => {
      bar.dataset.active = 'true'; clearTimeout(timer);
      if (!dragging) timer = setTimeout(() => { bar.dataset.active = 'false'; }, IDLE_MS);
    };
    const onScroll = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(render); wake(); };
    thumb.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation(); dragging = true; bar.dataset.dragging = 'true';
      thumb.setPointerCapture(e.pointerId);
      const grab = e.clientY - thumb.getBoundingClientRect().top;
      const move = ev => {
        const m = metrics(); if (m.hidden) return;
        const off = clamp(ev.clientY - bar.getBoundingClientRect().top - 3 - grab, 0, m.travel);
        thumb.style.transform = `translate3d(0,${off}px,0)`;
        scrollTo({ top: Math.round(off / m.travel * m.max), behavior: 'instant' });
      };
      const up = () => { dragging = false; bar.dataset.dragging = 'false'; thumb.removeEventListener('pointermove', move); render(); wake(); };
      thumb.addEventListener('pointermove', move);
      thumb.addEventListener('pointerup', up, { once: true });
      thumb.addEventListener('pointercancel', up, { once: true });
    });
    bar.addEventListener('pointerdown', e => {
      if (e.target === thumb) return;
      scrollBy({ top: e.clientY < thumb.getBoundingClientRect().top ? -innerHeight : innerHeight, behavior: 'smooth' });
    });
    bar.addEventListener('pointerenter', wake);
    addEventListener('scroll', onScroll, { passive: true });
    addEventListener('resize', onScroll, { passive: true });
    new ResizeObserver(onScroll).observe(document.body);
    render();
  }

  let uid = 0, openSel = null;

  function enhanceSelect(sel) {
    if (sel.dataset.cc || sel.multiple || sel.size > 1 || sel.hasAttribute('data-native')) return;
    sel.dataset.cc = '1';
    const id = 'cc' + (++uid);
    const wrap = document.createElement('span'); wrap.className = 'cc-select';
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'cc-trigger';
    btn.setAttribute('aria-haspopup', 'listbox'); btn.setAttribute('aria-expanded', 'false'); btn.setAttribute('aria-controls', id);
    const label = sel.labels && sel.labels[0] ? sel.labels[0].textContent.trim() : sel.getAttribute('aria-label');
    if (label) btn.setAttribute('aria-label', label);
    btn.innerHTML = '<span class="cc-value"></span><i class="cc-chev" aria-hidden="true"></i>';
    const val = btn.firstChild;
    const list = document.createElement('ul'); list.className = 'cc-list'; list.id = id; list.setAttribute('role', 'listbox'); list.tabIndex = -1;
    sel.parentNode.insertBefore(wrap, sel); wrap.append(sel, btn); document.body.append(list);
    sel.tabIndex = -1; sel.setAttribute('aria-hidden', 'true');
    let active = -1, items = [], typed = '', typedAt = 0;

    const build = () => {
      list.textContent = ''; items = [];
      [...sel.children].forEach(node => {
        const opts = node.tagName === 'OPTGROUP' ? [...node.children] : [node];
        if (node.tagName === 'OPTGROUP') { const g = document.createElement('li'); g.className = 'cc-group'; g.setAttribute('role', 'presentation'); g.textContent = node.label; list.append(g); }
        opts.forEach(o => {
          if (o.hidden) return;
          const li = document.createElement('li'); li.className = 'cc-opt'; li.setAttribute('role', 'option');
          li.id = id + '-' + items.length; li.textContent = o.textContent;
          if (o.disabled || (node.tagName === 'OPTGROUP' && node.disabled)) li.setAttribute('aria-disabled', 'true');
          const k = items.length;
          li.addEventListener('pointerenter', () => setActive(k, false));
          li.addEventListener('click', () => choose(k));
          items.push({ o, li }); list.append(li);
        });
      });
      sync();
    };
    const sync = () => {
      const o = sel.options[sel.selectedIndex];
      val.textContent = o ? o.textContent : (sel.getAttribute('placeholder') || '');
      val.dataset.placeholder = String(!o || o.value === '' && o.disabled);
      items.forEach(it => it.li.setAttribute('aria-selected', String(it.o.selected)));
      btn.setAttribute('aria-disabled', String(sel.disabled));
    };
    const setActive = (k, scroll = true) => {
      if (k < 0 || k >= items.length) return;
      items.forEach((it, i) => { it.li.dataset.active = String(i === k); });
      active = k; btn.setAttribute('aria-activedescendant', items[k].li.id);
      if (scroll) items[k].li.scrollIntoView({ block: 'nearest' });
    };
    const step = (from, dir) => {
      for (let k = from + dir; k >= 0 && k < items.length; k += dir) if (!items[k].li.hasAttribute('aria-disabled')) return k;
      return from;
    };
    const place = () => {
      const r = btn.getBoundingClientRect(), gap = 6;
      list.style.minWidth = r.width + 'px'; list.style.left = clamp(r.left, 8, innerWidth - Math.max(r.width, list.offsetWidth) - 8) + 'px';
      const below = innerHeight - r.bottom - gap - 8, above = r.top - gap - 8, h = Math.min(list.scrollHeight, 300);
      const up = below < h && above > below;
      list.dataset.up = String(up); list.style.maxHeight = Math.max(120, Math.min(300, up ? above : below)) + 'px';
      list.style.top = up ? '' : (r.bottom + gap) + 'px'; list.style.bottom = up ? (innerHeight - r.top + gap) + 'px' : '';
    };
    const open = () => {
      if (sel.disabled || wrap.dataset.open === 'true') return;
      if (openSel) openSel.close(false);
      build(); place(); wrap.dataset.open = 'true'; list.dataset.open = 'true'; btn.setAttribute('aria-expanded', 'true');
      setActive(Math.max(0, items.findIndex(it => it.o.selected)));
      openSel = api;
    };
    const close = (focus = true) => {
      wrap.dataset.open = 'false'; list.dataset.open = 'false'; btn.setAttribute('aria-expanded', 'false');
      btn.removeAttribute('aria-activedescendant'); if (openSel === api) openSel = null;
      if (focus) btn.focus({ preventScroll: true });
    };
    const choose = k => {
      const it = items[k]; if (!it || it.li.hasAttribute('aria-disabled')) return;
      if (!it.o.selected) {
        sel.value = it.o.value; it.o.selected = true;
        sel.dispatchEvent(new Event('input', { bubbles: true })); sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
      sync(); close();
    };
    const api = { close, place, sel };

    btn.addEventListener('click', () => (wrap.dataset.open === 'true' ? close() : open()));
    btn.addEventListener('keydown', e => {
      const isOpen = wrap.dataset.open === 'true';
      if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
        e.preventDefault(); if (!isOpen) return open();
        setActive(step(active, e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Home' || e.key === 'End') {
        if (!isOpen) return; e.preventDefault(); setActive(e.key === 'Home' ? step(-1, 1) : step(items.length, -1));
      } else if (e.key === 'Enter' || (e.key === ' ' && !(typed && performance.now() - typedAt < 600))) {
        e.preventDefault(); isOpen ? choose(active) : open();
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        if (isOpen) { if (e.key === 'Escape') e.preventDefault(); close(e.key === 'Escape'); }
      } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const now = performance.now(); typed = now - typedAt > 600 ? e.key.toLowerCase() : typed + e.key.toLowerCase(); typedAt = now;
        if (!isOpen) build();
        const k = items.findIndex(it => !it.li.hasAttribute('aria-disabled') && it.o.textContent.trim().toLowerCase().startsWith(typed));
        if (k < 0) return;
        if (isOpen) setActive(k); else choose(k);
      }
    });
    sel.addEventListener('change', sync);
    new MutationObserver(() => (wrap.dataset.open === 'true' ? build() : sync())).observe(sel, { childList: true, subtree: true, attributes: true, characterData: true });
    const form = sel.form; if (form) form.addEventListener('reset', () => setTimeout(sync));
    build();
  }

  function enhance(root = document) {
    root.querySelectorAll('select').forEach(enhanceSelect);
  }

  document.addEventListener('pointerdown', e => {
    if (openSel && !e.target.closest('.cc-list') && !openSel.sel.parentNode.contains(e.target)) openSel.close(false);
  }, true);
  addEventListener('resize', () => openSel && openSel.place());
  addEventListener('scroll', e => { if (openSel && !(e.target.closest && e.target.closest('.cc-list'))) openSel.place(); }, { passive: true, capture: true });

  const start = () => {
    initScrollbar(); enhance();
    new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => {
      if (n.nodeType !== 1) return;
      if (n.tagName === 'SELECT') enhanceSelect(n); else if (n.querySelectorAll) enhance(n);
    }))).observe(document.body, { childList: true, subtree: true });
  };
  window.CleanControls = { enhance };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
