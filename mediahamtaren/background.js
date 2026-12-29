// Sköter nedladdningarna, så att de fortsätter även när rutan stängs.

const EXT_BY_MIME = {
  'image/jpeg': ['jpg', 'jpeg', 'jfif'], 'image/png': ['png'], 'image/gif': ['gif'], 'image/webp': ['webp'],
  'image/avif': ['avif'], 'image/svg+xml': ['svg'], 'image/bmp': ['bmp'],
  'video/mp4': ['mp4', 'm4v'], 'video/webm': ['webm'], 'video/quicktime': ['mov'],
};
const jobs = new Set();

function safeName(name) {
  return name.replace(/[\x00-\x1f<>:"/\\|?*~]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 120);
}

function folderFor(pageUrl) {
  try { return safeName(new URL(pageUrl).hostname.replace(/^www\./, '')) || 'Mediahämtaren'; } catch { return 'Mediahämtaren'; }
}

function fileName(item, job) {
  const base = safeName(job.name || item.filename.split(/[\\/]/).pop() || job.kind) || job.kind;
  const allowed = EXT_BY_MIME[(item.mime || '').split(';')[0]];
  const ext = base.match(/\.(\w{1,5})$/)?.[1].toLowerCase();
  if (!allowed || allowed.includes(ext)) return base;
  const known = Object.values(EXT_BY_MIME).flat().includes(ext);
  return (known ? base.slice(0, -ext.length - 1) : base) + '.' + allowed[0];
}

// Chrome frågar efter filnamn när servern har svarat. Då vet vi också vad det är för sorts fil.
function onDeterminingFilename(item, suggest) {
  const match = () => [...jobs].find((j) => j.id === item.id || (j.blobUrl && j.blobUrl === item.url));
  if (item.byExtensionId !== chrome.runtime.id && !match()) return undefined;
  (async () => {
    let job = match();
    for (let i = 0; !job && i < 50; i++) { await new Promise((r) => setTimeout(r, 20)); job = match(); }
    if (!job) { suggest(); return; }
    job.id = item.id;
    if (/^text\/|json/.test(item.mime || '')) { // en felsida i stället för filen
      job.finish({ ok: false }); // först, annars ser vårt eget avbrott ut som användarens
      suggest();
      return;
    }
    const filename = `${job.folder}/${fileName(item, job)}`;
    suggest({ filename, conflictAction: 'uniquify' });
    job.finish({ ok: true, id: item.id, filename });
  })();
  return true;
}

chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state?.current !== 'interrupted') return;
  const job = [...jobs].find((j) => j.id === delta.id);
  job?.finish({ ok: false, cancelled: delta.error?.current === 'USER_CANCELED' });
});

// start() sätter igång nedladdningen. Löftet blir klart när servern har svarat.
function runJob(details, start) {
  return new Promise((resolve) => {
    const job = { ...details };
    const timer = setTimeout(() => job.finish({ ok: false }), 25000);
    job.finish = (result) => {
      if (!jobs.delete(job)) return;
      clearTimeout(timer);
      // Lyssnaren finns bara medan den behövs, så att andra nedladdningar inte påverkas.
      if (!jobs.size) chrome.downloads.onDeterminingFilename.removeListener(onDeterminingFilename);
      if (!result.ok && job.id) {
        chrome.downloads.cancel(job.id).catch(() => {}).then(() => chrome.downloads.erase({ id: job.id }));
      }
      resolve(result);
    };
    if (!jobs.size) chrome.downloads.onDeterminingFilename.addListener(onDeterminingFilename);
    jobs.add(job);
    Promise.resolve(start()).then((id) => { if (typeof id === 'number') job.id = id; }, () => job.finish({ ok: false }));
  });
}

const inPage = (tabId, frameId, func, args) => chrome.scripting
  .executeScript({ target: { tabId, frameIds: [frameId || 0] }, func, args })
  .then((r) => r[0]?.result, () => null);

async function isAnimated(blob) {
  const b = new Uint8Array(await blob.slice(0, 32).arrayBuffer());
  const text = String.fromCharCode(...b);
  return blob.type === 'image/webp' ? text.slice(12, 16) === 'VP8X' && (b[20] & 2) !== 0 : text.slice(8, 12) === 'avis';
}

// Gör om WebP/AVIF till JPG eller PNG. Ger null om filen ska sparas som den är.
async function convert(url, format) {
  const res = await fetch(url);
  const blob = await res.blob();
  if (!res.ok || !/^image\/(webp|avif)/.test(blob.type) || await isAnimated(blob)) return null;
  const bitmap = await createImageBitmap(blob);
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const ctx = canvas.getContext('2d');
  if (format === 'jpg') { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  ctx.drawImage(bitmap, 0, 0);
  const out = await canvas.convertToBlob({ type: format === 'jpg' ? 'image/jpeg' : 'image/png', quality: 0.95 });
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(out);
  });
  let name = '';
  if (/^https?:/.test(url)) name = new URL(url).pathname.split('/').pop();
  try { name = decodeURIComponent(name); } catch { /* behåll som den är */ }
  return { dataUrl, name: (name.replace(/\.\w{1,5}$/, '') || 'bild') + '.' + format };
}

async function downloadItem(item, tabId, folder) {
  const { format = 'original' } = await chrome.storage.local.get('format');
  const mayConvert = item.kind === 'image' && format !== 'original'
    && await chrome.permissions.contains({ origins: ['<all_urls>'] });

  for (const url of item.urls) {
    const details = { kind: item.kind, folder };
    if (mayConvert) {
      const made = await convert(url, format).catch(() => null);
      if (made) {
        const r = await runJob({ ...details, name: made.name }, () => chrome.downloads.download({ url: made.dataUrl, saveAs: false }));
        if (r.ok || r.cancelled) return r;
      }
    }
    if (!url.startsWith('blob:')) {
      const r = await runJob(details, () => chrome.downloads.download({ url, saveAs: false }));
      if (r.ok || r.cancelled) return r;
    }
    const blobUrl = await inPage(tabId, item.frameId, (u, k) => globalThis.__mh?.fetchBlob(u, k), [url, item.kind]);
    if (blobUrl) {
      const last = /^https?:/.test(url) ? new URL(url).pathname.split('/').pop() : '';
      const r = await runJob({ ...details, blobUrl, name: last || (item.kind === 'video' ? 'film' : 'bild') },
        () => inPage(tabId, item.frameId, (u) => globalThis.__mh.clickDownload(u), [blobUrl]));
      if (r.ok || r.cancelled) return r;
    }
  }
  return { ok: false };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg.type === 'picked') {
    const { tab } = sender;
    saveItem({ id: tab.id, url: tab.url || sender.url }, msg.item, sender.frameId);
    return undefined;
  }
  if (msg.type === 'pickEnd') {
    chrome.scripting.executeScript({ target: { tabId: sender.tab.id, allFrames: true }, func: () => globalThis.__mhStopPick?.() }).catch(() => {});
    return undefined;
  }
  if (msg.type !== 'download') return undefined;
  downloadItem(msg.item, msg.tabId, folderFor(msg.pageUrl)).then(reply, () => reply({ ok: false }));
  return true;
});

const say = (tab, text, state) => inPage(tab.id, 0, (t, s) => globalThis.__mh?.toast(t, s), [text, state]);

async function saveHovered(tab) {
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['candidates.js', 'page.js'] });
  } catch {
    // Chromes egna sidor och Web Store släpper inte in tillägg, så där går det inte att visa text i sidan.
    await chrome.action.setBadgeBackgroundColor({ color: '#b3372a' });
    await chrome.action.setBadgeText({ tabId: tab.id, text: '!' });
    await chrome.action.setTitle({ tabId: tab.id, title: 'Chrome tillåter inte tillägg på den här sidan' });
    return;
  }
  const results = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: () => globalThis.__mh.hovered() });
  const hits = results.filter((r) => r.result);
  const hit = hits.find((r) => r.result.item) || hits.find((r) => r.result.stream) || hits[0];
  if (!hit?.result.item) {
    await say(tab, hit?.result.stream ? 'Filmen strömmas i småbitar och går inte att ladda ner ännu.'
      : hit?.result.inFrame ? 'Innehållet ligger i en inbäddad sida. Öppna den i en egen flik och försök igen.'
        : 'Ingen bild eller film under muspekaren.', 'error');
    return;
  }
  await saveItem(tab, hit.result.item, hit.frameId);
}

// Letar upp största versionen, laddar ner och berättar i sidan hur det gick.
async function saveItem(tab, item, frameId) {
  await say(tab, 'Letar efter största versionen …', 'busy');
  const sizes = await inPage(tab.id, frameId, (u, k) => globalThis.__mh.probe(u, k), [item.urls, item.kind]) || [];
  if (sizes.length) item.urls = sizes.map((s) => s.url);
  const r = await downloadItem({ ...item, frameId }, tab.id, folderFor(tab.url));
  const size = sizes[0]?.w ? ` (${sizes[0].w} × ${sizes[0].h})` : '';
  if (r.cancelled) await say(tab, 'Nedladdningen avbröts.', 'error');
  else if (r.ok) await say(tab, `Laddar ner ${r.filename.split('/').pop()}${size}`, 'ok');
  else await say(tab, 'Det gick inte att ladda ner. Sajten blockerar filen.', 'error');
}

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'save-hovered' && tab) saveHovered(tab);
});
