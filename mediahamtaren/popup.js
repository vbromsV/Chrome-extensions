const $ = (id) => document.getElementById(id);
const state = { tab: null, items: [], streams: 0, kind: 'all', small: false, scanning: true, listing: false, rest: false };

const area = (i) => i.w * i.h;
// Ikoner och loggor: små filer, eller små på skärmen utan någon större version bakom.
function isSmall(i) {
  if (i.kind === 'video') return false;
  if (i.probed && !i.w) return false;
  const shown = Math.max(i.shownW, i.shownH);
  return Math.min(i.w, i.h) < 100 || area(i) < 40000 || (shown > 0 && shown < 100 && Math.max(i.w, i.h) < 600);
}
// Delar upp listan efter vad användaren ser: huvudbilden, övrigt på skärmen (i sidans ordning) och resten (störst först).
function groups() {
  const match = state.items.filter((i) => (state.kind === 'all' || i.kind === state.kind) && (state.small || !isSmall(i)));
  const inView = match.filter((i) => i.view > 0);
  const rest = match.filter((i) => !i.view).sort((a, b) => area(b) - area(a));
  // Bakgrunder täcker ofta mycket men är sällan det man är ute efter
  const weight = (i) => i.view * (i.background ? 0.3 : 1);
  const [first, second] = [...inView].sort((a, b) => weight(b) - weight(a));
  const hero = first && !isSmall(first) && (!second || weight(second) < weight(first) * 0.6) ? first : null;
  if (hero) inView.splice(0, inView.length, hero, ...inView.filter((i) => i !== hero));
  return { hero, inView, rest, open: state.rest || !inView.length };
}
const visible = () => { const g = groups(); return g.open ? [...g.inView, ...g.rest] : g.inView; };

function typeOf(item) {
  const url = item.urls[0];
  if (url.startsWith('data:')) return url.slice(5, 40).split(/[;,]/)[0].split('/')[1]?.replace('+xml', '').toUpperCase() || '';
  const m = url.match(/\.(jpe?g|png|gif|webp|avif|svg|bmp|mp4|webm|m4v|mov|ogv|mkv)(?=$|[?#])/i) || url.match(/[?&](?:format|fm)=(\w{3,4})(?=&|$)/);
  return m ? m[1].toUpperCase().replace('JPEG', 'JPG') : item.kind === 'video' ? 'Film' : 'Bild';
}
function clock(s) {
  return s && Number.isFinite(s) ? `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}` : '';
}
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function media(item) {
  const label = () => document.createTextNode(typeOf(item));
  if (item.kind === 'video' && !item.thumb) {
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.muted = true;
    v.src = item.urls[0];
    v.onerror = () => v.replaceWith(label());
    return v;
  }
  const img = document.createElement('img');
  img.alt = '';
  img.src = item.thumb || item.urls[0];
  img.onerror = () => img.replaceWith(label());
  return img;
}

const send = (item) => chrome.runtime.sendMessage({
  type: 'download', tabId: state.tab.id, pageUrl: state.tab.url,
  item: { kind: item.kind, urls: item.urls, frameId: item.frameId },
}).catch(() => ({ ok: false }));

async function download(item) {
  if (item.status === 'busy') return;
  item.status = 'busy';
  updateTile(item);
  const r = await send(item);
  item.status = r?.ok ? 'done' : r?.cancelled ? '' : 'error';
  updateTile(item);
}

function buildTile(item) {
  const li = document.createElement('li');
  li.innerHTML = '<button class="tile"><span class="media"></span><span class="go">Ladda ner</span><span class="caption"></span></button>'
    + '<label class="pick"><input type="checkbox"></label>';
  li.querySelector('.media').append(media(item));
  li.querySelector('.tile').onclick = () => download(item);
  li.querySelector('input').onchange = (e) => { item.selected = e.target.checked; updateTile(item); renderFooter(); };
  item.el = li;
  updateTile(item);
}

function updateTile(item) {
  if (!item.el) return;
  const size = item.w ? `${item.w} × ${item.h}` : item.probed ? 'Okänd storlek' : 'Mäter …';
  const info = [typeOf(item), clock(item.duration)].filter(Boolean).join(', ');
  const caption = item.el.querySelector('.caption');
  caption.classList.toggle('error', item.status === 'error');
  caption.replaceChildren();
  if (item.status === 'busy') caption.append('Startar …');
  else if (item.status === 'done') caption.append('Laddas ner');
  else if (item.status === 'error') caption.append('Sajten blockerar filen');
  else {
    const small = document.createElement('small');
    small.textContent = item.unsure ? 'Kan sakna ljud' : clock(item.duration) || typeOf(item);
    caption.append(size + ' ', small);
  }
  const what = `${item.kind === 'video' ? 'film' : 'bild'}, ${size}, ${info}`;
  const tile = item.el.querySelector('.tile');
  tile.setAttribute('aria-label', `Ladda ner ${what}`);
  tile.title = item.urls[0].slice(0, 300);
  const box = item.el.querySelector('input');
  box.checked = !!item.selected;
  box.setAttribute('aria-label', `Markera ${what}`);
  item.el.classList.toggle('selected', !!item.selected);
}

function renderFooter() {
  const shown = visible();
  const picked = shown.filter((i) => i.selected);
  $('footer').hidden = !state.listing || !shown.length;
  $('clear').hidden = !picked.length;
  $('download').textContent = picked.length ? `Ladda ner valda (${picked.length})` : `Ladda ner alla som visas (${shown.length})`;
  $('download').classList.toggle('primary', picked.length > 0 || !groups().hero);
}

function renderList() {
  state.listing = true;
  $('single').hidden = true;
  $('list').hidden = false;
  const { hero, inView, rest, open } = groups();
  const shown = visible();
  const all = state.items.filter((i) => state.small || !isSmall(i));
  const videos = all.filter((i) => i.kind === 'video').length;
  const images = all.length - videos;
  const parts = [images && count(images, 'bild', 'bilder'), videos && count(videos, 'film', 'filmer')].filter(Boolean);
  $('title').textContent = parts.join(', ') || (state.scanning ? 'Letar …' : 'Inget att ladda ner');
  $('kinds').hidden = !(images && videos) && state.kind === 'all';
  for (const b of $('kinds').children) b.setAttribute('aria-pressed', String(b.dataset.kind === state.kind));
  const small = state.items.filter(isSmall).length;
  $('smallLabel').hidden = !small;
  $('smallText').textContent = `Visa även små bilder (${small})`;
  for (const i of shown) if (!i.el) buildTile(i);
  const focused = document.activeElement;
  for (const i of shown) i.el.classList.toggle('hero', i === hero);
  $('grid').replaceChildren(...inView.map((i) => i.el));
  $('rest').replaceChildren(...(open ? rest.map((i) => i.el) : []));
  $('viewTitle').hidden = !inView.length;
  $('restBtn').hidden = !inView.length || !rest.length;
  $('restBtn').textContent = open ? 'Dölj resten av sidan' : `Visa resten av sidan (${rest.length})`;
  $('restBtn').setAttribute('aria-expanded', String(open));
  $('pick').hidden = !shown.length;
  if (focused !== document.body && focused.isConnected) focused.focus();
  else if (hero && !state.scanning) hero.el.querySelector('.tile').focus(); // Enter laddar ner huvudbilden
  renderFooter();
  const notes = [];
  if (state.streams) notes.push('Sidan har film som strömmas i småbitar. Den går inte att ladda ner ännu.');
  if (!shown.length && !state.scanning && !state.streams) notes.push('Hittade inga bilder eller filmer. Scrolla ner på sidan om innehållet laddas först då, och försök igen.');
  notice(notes.join(' '));
}

function notice(text) {
  $('notice').textContent = text;
  $('notice').hidden = !text;
}

async function saveSingle(item) {
  $('title').textContent = item.kind === 'video' ? '1 film' : '1 bild';
  $('single').hidden = false;
  $('singleMedia').replaceChildren(media(item));
  $('singleStatus').textContent = 'Startar nedladdningen …';
  $('singleName').textContent = item.w ? `${item.w} × ${item.h}` : '';
  const r = await send(item);
  if (!r?.ok) {
    $('singleStatus').textContent = r?.cancelled ? 'Nedladdningen avbröts' : 'Sajten blockerar filen';
    return;
  }
  $('singleName').textContent = r.filename.split('/').pop() + (item.w ? ` (${item.w} × ${item.h})` : '');
  const check = async () => {
    const [d] = await chrome.downloads.search({ id: r.id });
    if (d?.state === 'complete') {
      $('singleStatus').textContent = 'Nedladdad';
      $('showFile').hidden = false;
      $('showFile').onclick = () => chrome.downloads.show(r.id);
    } else if (d?.state === 'interrupted') $('singleStatus').textContent = 'Nedladdningen avbröts';
    else { $('singleStatus').textContent = 'Laddas ner'; setTimeout(check, 300); }
  };
  check();
}

async function pool(list, size, work) {
  const queue = [...list];
  await Promise.all(Array.from({ length: size }, async () => { while (queue.length) await work(queue.shift()); }));
}

async function probe(item) {
  let sizes = [];
  try {
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: state.tab.id, frameIds: [item.frameId] },
      func: (u, k) => globalThis.__mh.probe(u, k), args: [item.urls, item.kind],
    });
    sizes = r.result || [];
  } catch { /* sidan byttes ut under tiden */ }
  item.probed = true;
  if (sizes.length) {
    item.urls = sizes.map((s) => s.url);
    if (sizes[0].w) { item.w = sizes[0].w; item.h = sizes[0].h; }
    item.duration ||= sizes[0].duration;
  } else if (item.extra) item.dead = true;
}

// Två poster kan visa sig ha samma original när de provats.
function prune() {
  const seen = new Set();
  state.items = state.items.filter((i) => {
    if (i.dead || (i.probed && seen.has(i.urls[0]))) return false;
    if (i.probed) seen.add(i.urls[0]);
    return true;
  });
}

async function start() {
  [state.tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const target = { tabId: state.tab.id, allFrames: true };
  let results;
  try {
    await chrome.scripting.executeScript({ target, files: ['candidates.js', 'page.js'] });
    results = await chrome.scripting.executeScript({ target, func: () => globalThis.__mh.scan() });
  } catch {
    $('title').textContent = 'Går inte här';
    notice('Chrome tillåter inte tillägg på den här sidan. Öppna en vanlig webbsida och försök igen.');
    return;
  }
  const seen = new Set();
  for (const { frameId, result } of results) {
    state.streams += result?.streams || 0;
    for (const i of result?.items || []) {
      if (seen.has(i.kind + i.key)) continue;
      seen.add(i.kind + i.key);
      state.items.push({ ...i, frameId });
    }
  }

  const main = () => state.items.filter((i) => !i.extra && !isSmall(i));
  if (main().length > 1) renderList();
  let queued = false;
  await pool(state.items, 6, async (item) => {
    await probe(item);
    updateTile(item);
    if (state.listing && !queued) {
      queued = true;
      setTimeout(() => { queued = false; if (state.scanning) { prune(); renderList(); } }, 250);
    }
  });
  state.scanning = false;
  prune();
  if (!state.listing && main().length === 1 && !state.streams) saveSingle(main()[0]);
  else renderList();
}

$('download').onclick = async () => {
  const shown = visible();
  const picked = shown.filter((i) => i.selected);
  $('download').disabled = true;
  await pool(picked.length ? picked : shown, 4, download);
  $('download').disabled = false;
};
$('clear').onclick = () => { for (const i of state.items) { i.selected = false; updateTile(i); } renderFooter(); };
$('restBtn').onclick = () => { state.rest = !state.rest; renderList(); };
$('pick').onclick = async () => {
  await chrome.scripting.executeScript({ target: { tabId: state.tab.id, allFrames: true }, func: () => globalThis.__mh.startPick() });
  window.close();
};
$('showAll').onclick = renderList;
$('kinds').onclick = (e) => { if (e.target.dataset.kind) { state.kind = e.target.dataset.kind; renderList(); } };
$('small').onchange = (e) => { state.small = e.target.checked; renderList(); };
$('settingsBtn').onclick = () => {
  $('settings').hidden = !$('settings').hidden;
  $('settingsBtn').setAttribute('aria-expanded', String(!$('settings').hidden));
};
$('shortcuts').onclick = () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
$('format').onchange = async () => {
  const format = $('format').value;
  // Spara först: rutan kan stängas när Chrome visar sin fråga. Utan tillstånd används originalformatet ändå.
  chrome.storage.local.set({ format });
  if (format !== 'original' && !await chrome.permissions.request({ origins: ['<all_urls>'] })) {
    $('format').value = 'original';
    chrome.storage.local.set({ format: 'original' });
  }
};
(async () => {
  const { format = 'original' } = await chrome.storage.local.get('format');
  $('format').value = await chrome.permissions.contains({ origins: ['<all_urls>'] }) ? format : 'original';
})();
start();
