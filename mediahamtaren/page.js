// Körs i sidan först när användaren aktiverar tillägget.
(() => {
  const C = globalThis.__mhCandidates;
  const MAX_CANDIDATES = 10;
  // Attribut som oftast pekar på en annan bild eller en suddig förhandsvisning
  const OTHER_IMAGE = /hover|placeholder|blur|lqip|poster|second|alternate|preview|icon|avatar/i;

  const rootOf = (el) => {
    try { return chrome.dom.openOrClosedShadowRoot(el); } catch { return el.shadowRoot; }
  };

  function* walk(root) {
    for (const el of root.querySelectorAll('*')) {
      yield el;
      const shadow = rootOf(el);
      if (shadow) yield* walk(shadow);
    }
  }

  const absolute = (v) => {
    const u = v && C.parse(v.trim(), document.baseURI);
    return u && /^(https?|data|blob|file):$/.test(u.protocol) ? u.href : null;
  };

  function candidates(raw) {
    const out = [];
    for (const v of raw) {
      const href = absolute(v);
      if (href) for (const c of C.upgrade(href)) if (!out.includes(c)) out.push(c);
    }
    return out;
  }

  // Begränsar antalet provladdningar men behåller alltid adressen som visas nu.
  function limit(urls, shown) {
    const out = urls.slice(0, MAX_CANDIDATES);
    if (shown && !out.includes(shown)) out.push(shown);
    return out;
  }

  // Hur många skärmpixlar av elementet användaren ser just nu. 0 om det ligger utanför eller bakom något.
  function viewArea(el, r) {
    const left = Math.max(r.left, 0);
    const top = Math.max(r.top, 0);
    const w = Math.min(r.right, innerWidth) - left;
    const h = Math.min(r.bottom, innerHeight) - top;
    if (w <= 0 || h <= 0 || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return 0;
    const stack = el.getRootNode().elementsFromPoint?.(left + w / 2, top + h / 2) || [];
    const at = stack.indexOf(el);
    for (const above of stack.slice(0, Math.max(at, 0))) {
      if (el.contains(above)) continue;
      // En annan bild eller en mörk bakgrund ovanpå betyder oftast att en bild är uppklickad
      if (/^(img|video)$/.test(above.localName)) return 0;
      const color = getComputedStyle(above).backgroundColor;
      const alpha = color === 'transparent' ? 0 : parseFloat(color.match(/[,/]\s*([\d.]+)\)$/)?.[1] ?? 1);
      if (color.startsWith('rgb(') || alpha >= 0.4) return 0;
    }
    return w * h;
  }

  function item(kind, urls, el, extra) {
    const r = el ? el.getBoundingClientRect() : { width: 0, height: 0 };
    return { kind, urls, key: C.key(urls[0]), w: 0, h: 0, shownW: r.width, shownH: r.height, view: el ? viewArea(el, r) : 0, background: false, thumb: urls[urls.length - 1], ...extra };
  }

  function fromImage(img) {
    const raw = [];
    const link = img.closest('a[href]');
    if (link && C.IMAGE_EXT.test(link.href)) raw.push(link.href);
    const sets = [img.getAttribute('srcset')];
    if (img.parentElement?.localName === 'picture') {
      for (const s of img.parentElement.querySelectorAll('source')) sets.push(s.getAttribute('srcset'), s.dataset.srcset);
    }
    for (const { name, value } of img.attributes) {
      if (!name.startsWith('data-') || !value || OTHER_IMAGE.test(name)) continue;
      if (name.endsWith('srcset')) sets.push(value);
      else if (!/[\s{]/.test(value.trim()) && (C.IMAGE_EXT.test(value) || /^data-(lazy-?)?(src|original)$/.test(name))) raw.push(value);
    }
    for (const s of sets) raw.push(...C.parseSrcset(s).slice(0, 2));
    const shown = absolute(img.currentSrc || img.src);
    if (shown) raw.push(shown);
    const urls = limit(candidates(raw), shown);
    if (!urls.length) return null;
    return item('image', urls, img, { w: img.naturalWidth, h: img.naturalHeight, thumb: shown || urls[0] });
  }

  function fromVideo(video) {
    const raw = [video.currentSrc, video.getAttribute('src'), video.dataset.src,
      ...[...video.querySelectorAll('source')].map((s) => s.getAttribute('src') || s.dataset.src)];
    const urls = [...new Set(raw.map(absolute))].filter((u) => u && !u.startsWith('blob:') && !C.STREAM_EXT.test(u));
    if (!urls.length) return null;
    return item('video', urls, video, { w: video.videoWidth, h: video.videoHeight, thumb: absolute(video.poster), duration: video.duration || 0 });
  }

  function fromBackground(el) {
    const bg = getComputedStyle(el).backgroundImage;
    if (!bg || bg === 'none') return [];
    return [...bg.matchAll(/url\("((?:[^"\\]|\\.)*)"\)/g)].map((m) => {
      const shown = absolute(m[1].replace(/\\(.)/g, '$1'));
      return shown && item('image', limit(candidates([shown]), shown), el, { thumb: shown, background: true });
    }).filter(Boolean);
  }

  function fromElement(el) {
    if (el.localName === 'img') return [fromImage(el)].filter(Boolean);
    if (el.localName === 'video') return [fromVideo(el)].filter(Boolean);
    if (el.localName === 'image' && el.href?.baseVal) {
      const shown = absolute(el.href.baseVal);
      return shown ? [item('image', limit(candidates([shown]), shown), el, { thumb: shown })] : [];
    }
    return fromBackground(el);
  }

  const isStream = (v) => (v.currentSrc || v.src).startsWith('blob:') || !!v.srcObject || C.STREAM_EXT.test(v.currentSrc || v.src);

  function merge(items) {
    const byKey = new Map();
    for (const it of items) {
      const old = byKey.get(it.kind + it.key);
      if (!old) { byKey.set(it.kind + it.key, it); continue; }
      old.urls = [...new Set([...old.urls, ...it.urls])].slice(0, MAX_CANDIDATES + 2);
      if (it.w * it.h > old.w * old.h) { old.w = it.w; old.h = it.h; }
      old.view = Math.max(old.view, it.view);
      if (it.shownW * it.shownH > old.shownW * old.shownH) { old.shownW = it.shownW; old.shownH = it.shownH; }
    }
    return [...byKey.values()];
  }

  function scan() {
    const found = [];
    let streams = 0;
    for (const el of walk(document)) {
      if (el.localName === 'video' && isStream(el)) streams++;
      found.push(...fromElement(el));
      if (el.localName === 'a' && C.VIDEO_EXT.test(el.href)) found.push(item('video', [el.href], el, { thumb: null }));
    }

    // Det som bara syns i nätverkslistan. "extra" räknas inte när vi avgör om sidan har en enda bild.
    const known = new Set(found.flatMap((i) => i.urls));
    const extra = (kind, url, more) => { if (url && !known.has(url)) { known.add(url); found.push(item(kind, kind === 'image' ? candidates([url]) : [url], null, { thumb: kind === 'image' ? url : null, extra: true, ...more })); } };
    for (const { name, initiatorType } of performance.getEntriesByType('resource')) {
      if (C.STREAM_EXT.test(name)) { streams = Math.max(streams, 1); continue; }
      if (C.VIDEO_EXT.test(name)) {
        if (!/(^|[\/_.-])(init|seg(ment)?|chunk|frag(ment)?)[\d_.-]/i.test(name)) extra('video', name, { unsure: streams > 0 });
      } else if (initiatorType === 'img' || C.IMAGE_EXT.test(name)) extra('image', name);
    }
    for (const m of document.querySelectorAll('meta[property="og:image"],meta[property="og:video"],meta[property="og:video:url"]')) {
      const url = absolute(m.content);
      if (m.getAttribute('property') === 'og:image') extra('image', url);
      else if (url && C.VIDEO_EXT.test(url)) extra('video', url);
    }
    return { items: merge(found), streams };
  }

  // Hittar mediet under muspekaren, även om något osynligt ligger ovanpå.
  function hovered() {
    let el = null;
    for (let root = document; root;) {
      const hit = [...root.querySelectorAll(':hover')].pop();
      if (!hit) break;
      el = hit;
      root = rootOf(hit);
    }
    if (!el) return null;
    if (/^i?frame$/.test(el.localName)) return { inFrame: true };
    if (el.localName === 'video' && isStream(el)) return { stream: true };
    const own = fromElement(el);
    if (own.length) return { item: own[0] };

    const box = el.getBoundingClientRect();
    const overlap = (m) => {
      const r = m.getBoundingClientRect();
      const x = Math.min(r.right, box.right) - Math.max(r.left, box.left);
      const y = Math.min(r.bottom, box.bottom) - Math.max(r.top, box.top);
      const smallest = Math.min(r.width * r.height, box.width * box.height);
      return x > 0 && y > 0 && smallest > 0 ? { area: x * y, part: (x * y) / smallest } : { area: 0, part: 0 };
    };
    let node = el;
    for (let level = 0; node && level < 7; level++) {
      const hits = [];
      for (const m of [node, ...walk(node)]) {
        const o = overlap(m);
        if (o.part < 0.5) continue;
        if (m.localName === 'video' && isStream(m)) hits.push({ area: o.area, stream: true });
        else for (const it of fromElement(m)) hits.push({ area: o.area, item: it });
      }
      if (hits.length) return hits.sort((a, b) => b.area - a.area)[0];
      node = node.parentElement || node.getRootNode().host;
    }
    return null;
  }

  function stackAt(root, x, y) {
    return root.elementsFromPoint(x, y).flatMap((el) => {
      const shadow = rootOf(el);
      return shadow && shadow !== root ? [...stackAt(shadow, x, y).filter((e) => e.getRootNode() === shadow), el] : [el];
    });
  }

  function mediaAt(x, y) {
    const stack = stackAt(document, x, y);
    const inside = (el) => { const r = el.getBoundingClientRect(); return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom; };
    const isMedia = (el) => /^(img|video|image)$/.test(el.localName);
    const el = stack.find(isMedia) || [...document.querySelectorAll('img,video')].find(inside)
      || stack.find((e) => e !== document.body && e !== document.documentElement && fromBackground(e).length);
    if (!el) return null;
    if (el.localName === 'video' && isStream(el)) return { el, stream: true };
    const it = fromElement(el)[0];
    return it ? { el, item: it } : null;
  }

  // Användaren pekar ut mediet på sidan. Klicket når aldrig sidan, så inga länkar öppnas.
  function startPick() {
    globalThis.__mhStopPick?.();
    const host = document.createElement('div');
    host.id = 'mediahamtaren-pick';
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none';
    const shadow = host.attachShadow({ mode: 'closed' });
    const style = document.createElement('style');
    style.textContent = `
      div { position: fixed; box-sizing: border-box; font: 500 14px/1.4 system-ui, sans-serif; color: #fff; }
      .frame { border: 3px solid #64d0b3; outline: 1px solid #1d2327; background: rgb(100 208 179 / .15); }
      .bar { top: 12px; left: 50%; transform: translateX(-50%); padding: 10px 16px; border-radius: 8px; background: #1d2327;
        border: 1px solid #4b565d; box-shadow: 0 4px 18px rgb(0 0 0 / .35); }`;
    const frame = document.createElement('div');
    frame.className = 'frame';
    frame.hidden = true;
    frame.style.display = 'none';
    shadow.append(style, frame);
    if (window === top) {
      const bar = document.createElement('div');
      bar.className = 'bar';
      bar.setAttribute('role', 'status');
      bar.textContent = 'Klicka på det du vill ladda ner. Håll Shift för att ta flera. Esc avslutar.';
      shadow.append(bar);
    }
    (document.fullscreenElement || document.documentElement).append(host);

    let waiting = false;
    let last = null;
    const draw = () => {
      waiting = false;
      const hit = last && mediaAt(last.x, last.y);
      frame.style.display = hit ? 'block' : 'none';
      if (!hit) return;
      const r = hit.el.getBoundingClientRect();
      Object.assign(frame.style, { left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    };
    const redraw = () => { if (!waiting) { waiting = true; requestAnimationFrame(draw); } };
    const stop = () => { ac.abort(); host.remove(); globalThis.__mhStopPick = null; };
    const end = () => { stop(); chrome.runtime.sendMessage({ type: 'pickEnd' }).catch(() => {}); };
    const block = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
    const ac = new AbortController();
    const on = (type, fn) => window.addEventListener(type, fn, { capture: true, passive: false, signal: ac.signal });
    on('mousemove', (e) => { last = { x: e.clientX, y: e.clientY }; redraw(); });
    on('mouseout', (e) => { if (!e.relatedTarget) { last = null; redraw(); } });
    on('scroll', redraw);
    for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'dblclick']) on(type, (e) => { if (e.button === 0) block(e); });
    on('click', (e) => {
      block(e);
      const hit = mediaAt(e.clientX, e.clientY);
      if (!hit) return;
      if (hit.stream) toast('Filmen strömmas i småbitar och går inte att ladda ner ännu.', 'error');
      else chrome.runtime.sendMessage({ type: 'picked', item: hit.item }).catch(() => {});
      if (!e.shiftKey) end();
    });
    on('keydown', (e) => { if (e.key === 'Escape') { block(e); end(); } });
    globalThis.__mhStopPick = stop;
  }

  // Läser måtten så fort filhuvudet kommit och avbryter sedan laddningen.
  function measureImage(url) {
    return new Promise((resolve) => {
      const img = new Image();
      const started = Date.now();
      let timer = 0;
      const done = (ok) => {
        clearInterval(timer);
        img.onload = img.onerror = null;
        const size = ok ? { url, w: img.naturalWidth, h: img.naturalHeight } : null;
        img.src = '';
        resolve(size);
      };
      img.onload = () => done(true);
      img.onerror = () => done(false);
      timer = setInterval(() => {
        if (img.naturalWidth) done(true);
        else if (Date.now() - started > 8000) done(false);
      }, 40);
      img.src = url;
    });
  }

  function measureVideo(url) {
    return new Promise((resolve) => {
      const v = document.createElement('video');
      const done = (ok) => {
        clearTimeout(timer);
        v.onloadedmetadata = v.onerror = null;
        const size = ok ? { url, w: v.videoWidth, h: v.videoHeight, duration: v.duration || 0 } : null;
        v.removeAttribute('src');
        v.load();
        resolve(size);
      };
      const timer = setTimeout(() => done(false), 8000);
      v.preload = 'metadata';
      v.muted = true;
      v.onloadedmetadata = () => done(true);
      v.onerror = () => done(false);
      v.src = url;
    });
  }

  // Returnerar de adresser som fungerar, störst först. Vid lika mått vinner den tidigaste (minst bearbetade).
  async function probe(urls, kind) {
    const sizes = await Promise.all(urls.map(kind === 'video' ? measureVideo : measureImage));
    return sizes.filter(Boolean).sort((a, b) => b.w * b.h - a.w * a.h);
  }

  // Reservväg när servern bara lämnar ut filen till den egna sidan.
  async function fetchBlob(url, kind) {
    try {
      const res = await fetch(url);
      const blob = await res.blob();
      if (!res.ok || !blob.type.startsWith(kind + '/')) return null;
      const blobUrl = URL.createObjectURL(blob);
      setTimeout(() => URL.revokeObjectURL(blobUrl), 120000);
      return blobUrl;
    } catch { return null; }
  }

  function clickDownload(blobUrl) {
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = '';
    a.click();
  }

  function toast(text, state) {
    document.getElementById('mediahamtaren-toast')?.remove();
    const host = document.createElement('div');
    host.id = 'mediahamtaren-toast';
    host.style.cssText = 'all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483647;pointer-events:none';
    const box = document.createElement('div');
    box.setAttribute('role', 'status');
    box.style.cssText = 'font:500 14px/1.4 system-ui,sans-serif;color:#fff;background:#1d2327;padding:10px 14px;border-radius:8px;'
      + `max-width:340px;overflow-wrap:anywhere;box-shadow:0 4px 18px rgb(0 0 0/.35);border:1px solid ${state === 'error' ? '#f08a7a' : '#4b565d'}`;
    box.textContent = text;
    host.attachShadow({ mode: 'closed' }).append(box);
    (document.fullscreenElement || document.documentElement).append(host);
    if (state !== 'busy') setTimeout(() => host.remove(), state === 'error' ? 5000 : 2500);
  }

  globalThis.__mh = { scan, hovered, startPick, probe, fetchBlob, clickDownload, toast };
})();
