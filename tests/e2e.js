// Kör allt: node tests/e2e.js   (kräver playwright, xvfb, xdotool och ffmpeg)
// Varje grupp får en egen skärm och profil, och grupperna körs samtidigt.
const GROUPS = ['direkt', 'lista', 'kortkommando', 'format', 'hitta'];
const group = process.argv[2];
if (!group) {
  const { spawn } = require('node:child_process');
  Promise.all(GROUPS.map((g) => new Promise((done) => {
    let out = '';
    const p = spawn('xvfb-run', ['-a', '-s', '-screen 0 1280x900x24', process.execPath, __filename, g]);
    p.stdout.on('data', (d) => { out += d; }); p.stderr.on('data', (d) => { out += d; });
    p.on('close', (code) => { console.log(`[${g}]\n${out.trim()}`); done(code); });
  }))).then((codes) => process.exit(codes.some(Boolean) ? 1 : 0));
  return;
}
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mh-'));
const shots = process.env.SHOTS;
let ext = path.join(__dirname, '../mediahamtaren');
if (group === 'format') { // som om användaren redan godkänt läsning på alla webbplatser
  fs.cpSync(ext, path.join(tmp, 'ext'), { recursive: true });
  ext = path.join(tmp, 'ext');
  const m = JSON.parse(fs.readFileSync(path.join(ext, 'manifest.json')));
  m.host_permissions = ['<all_urls>'];
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(m));
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const ff = (...a) => execFileSync('ffmpeg', ['-loglevel', 'error', '-y', ...a]);

const files = {};
function image(name, w, h, src = 'testsrc2') {
  ff('-f', 'lavfi', '-i', `${src}=s=${w}x${h}`, '-frames:v', '1', ...(name.endsWith('webp') ? ['-c:v', 'libwebp'] : []), path.join(tmp, name));
  files['/' + name] = fs.readFileSync(path.join(tmp, name));
}
image('foto-300x200.jpg', 300, 200); image('foto.jpg', 3000, 2000);
image('b.jpg', 1600, 900, 'smptebars'); image('c.jpg', 800, 1200, 'mandelbrot'); image('bg.png', 900, 500, 'rgbtestsrc');
image('ikon.png', 32, 32); image('w.webp', 700, 500, 'mandelbrot'); image('skydd.jpg', 640, 480, 'mandelbrot');
if (group === 'format') {
  ff('-f', 'lavfi', '-i', 'nullsrc=s=1600x1200,geq=random(1)*255:128:128', '-frames:v', '1', '-c:v', 'libwebp', path.join(tmp, 'brus.webp'));
  files['/brus.webp'] = fs.readFileSync(path.join(tmp, 'brus.webp'));
}
ff('-f', 'lavfi', '-i', 'testsrc=s=640x360:d=2', '-pix_fmt', 'yuv420p', '-c:v', 'libvpx', path.join(tmp, 'klipp.webm'));
files['/klipp.webm'] = fs.readFileSync(path.join(tmp, 'klipp.webm'));

const pages = {
  '/en': '<img src=/ikon.png><a href=/foto.jpg><img src="/foto-300x200.jpg"></a>',
  '/flera': `<img src=/ikon.png><img src="/foto-300x200.jpg"><img width=300 srcset="/b.jpg?w=300 300w, /b.jpg 1600w" sizes=300px>
    <img width=200 src="/c.jpg?w=100"><div style="width:300px;height:200px;background:url(/bg.png)"></div><video src=/klipp.webm width=320 controls></video>`,
  '/overlagg': `<body style="margin:0" oncontextmenu="return false"><div style="position:relative;width:1200px;height:700px">
    <img src=/b.jpg style="width:1200px;height:700px"><div style="position:absolute;inset:0"></div></div><img src=/c.jpg>`,
  '/webp': '<img src=/w.webp>',
  '/brus': '<img src=/brus.webp>',
  '/strom': '<video src="blob:x"></video><img src=/b.jpg>',
  '/skydd': '<img src=/skydd.jpg>',
  '/uppklickad': `<body style="margin:0">${'<img src="/foto-300x200.jpg"><img src=/c.jpg width=200><img src=/bg.png width=300>'}
    <div style="position:fixed;inset:0;background:rgba(0,0,0,.8)"><img src=/b.jpg style="position:absolute;left:200px;top:100px;width:800px"></div>`,
  '/lank': `<body style="margin:0"><a href=/tom><div style="position:relative;width:600px"><img src=/b.jpg width=600><div style="position:absolute;inset:0"></div></div></a>
    <img src=/c.jpg width=200><img src=/bg.png width=300>`,
  '/tom': '<p>Bara text',
};
const server = http.createServer((q, s) => {
  const p = q.url.split('?')[0];
  if (pages[p]) { s.setHeader('content-type', 'text/html'); s.end('<!doctype html><title>t</title>' + pages[p]); return; }
  if (p === '/skydd.jpg' && !q.headers.referer) { s.writeHead(403); s.end('nej'); return; }
  if (!files[p]) { s.writeHead(404); s.end(); return; }
  s.setHeader('content-type', { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', webm: 'video/webm' }[p.split('.').pop()]);
  s.end(files[p]);
});

(async () => {
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const profile = path.join(tmp, 'profil');
  const downloads = path.join(tmp, 'ner');
  fs.mkdirSync(path.join(profile, 'Default'), { recursive: true });
  fs.writeFileSync(path.join(profile, 'Default/Preferences'), JSON.stringify({ download: { default_directory: downloads, prompt_for_download: false } }));
  const ctx = await chromium.launchPersistentContext(profile, {
    headless: false, viewport: null, acceptDownloads: true,
    args: [`--disable-extensions-except=${ext}`, `--load-extension=${ext}`, '--remote-debugging-port=0', '--window-size=1280,900', '--window-position=0,0'],
  });
  const sw = ctx.serviceWorkers()[0] || await ctx.waitForEvent('serviceworker');
  const page = ctx.pages()[0];
  // Playwright styr annars om nedladdningar till en egen mapp
  const cdp = await (ctx.browser()?.newBrowserCDPSession() ?? ctx.newCDPSession(page));
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'default' }).catch((e) => console.log('setDownloadBehavior:', e.message));

  const key = (k) => execFileSync('xdotool', ['key', k]);
  const list = () => sw.evaluate(async () => (await chrome.downloads.search({ orderBy: ['startTime'] })).map((d) => ({ file: d.filename, size: d.fileSize, state: d.state, error: d.error })));
  const reset = async () => { await sw.evaluate(() => chrome.downloads.erase({})); fs.rmSync(downloads, { recursive: true, force: true }); };
  const open = async (p) => { await reset(); await page.goto(base + p); await page.bringToFront(); await wait(500); };
  // Rutan syns inte som en sida i Playwright, så den styrs direkt över felsökningsporten.
  const port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
  async function until(fn, what, ms = 8000) {
    for (const end = Date.now() + ms; Date.now() < end; await wait(60)) { const v = await fn(); if (v) return v; }
    throw new Error('Väntade förgäves på ' + what);
  }
  async function popup() {
    key('alt+a');
    const target = await until(async () => (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.url.endsWith('/popup.html')), 'rutan');
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((r) => { ws.onopen = r; });
    let n = 0;
    const run = (expression) => new Promise((resolve, reject) => {
      const id = ++n;
      ws.addEventListener('message', function on(e) {
        const m = JSON.parse(e.data);
        if (m.id !== id) return;
        ws.removeEventListener('message', on);
        if (m.result?.exceptionDetails) reject(new Error(JSON.stringify(m.result.exceptionDetails))); else resolve(m.result?.result?.value);
      });
      ws.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true, userGesture: true } }));
    });
    const p = {
      run,
      text: (sel) => run(`document.querySelector(${JSON.stringify(sel)})?.textContent`),
      click: (sel, i = 0) => run(`void document.querySelectorAll(${JSON.stringify(sel)})[${i}].click()`),
    };
    await until(() => run("typeof state === 'object' && (!state.scanning || document.querySelector('#title').textContent === 'Går inte här')"), 'sökningen', 12000);
    return p;
  }
  const finished = (n) => until(async () => { const l = await list(); return l.length >= n && l.every((d) => d.state === 'complete') && l; }, `${n} nedladdningar`);
  let failed = 0;
  const step = async (name, fn) => {
    try { await fn(); console.log('ok  ', name); } catch (e) { failed++; console.log('FEL ', name, '\n    ', e.message.split('\n').slice(0, 8).join('\n     ')); }
    if (shots) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'x11grab', '-video_size', '1280x900', '-i', process.env.DISPLAY, '-frames:v', '1', path.join(shots, name.replace(/\W+/g, '-') + '.png')]);
    key('Escape'); await wait(300);
  };
  const only = (l, end, bytes) => {
    assert.equal(l.length, 1, JSON.stringify(l));
    assert.equal(l[0].state, 'complete', JSON.stringify(l));
    assert.ok(l[0].file.endsWith(end), l[0].file);
    if (bytes) assert.equal(l[0].size, bytes.length);
  };

  const steps = {
    direkt: async () => {
      await step('en bild laddas ner direkt i full storlek', async () => {
        await open('/en'); await popup(); await finished(1); await wait(500);
        only(await list(), '127.0.0.1/foto.jpg', files['/foto.jpg']);
      });
      await step('server som kräver referer', async () => {
        await open('/skydd'); await popup(); await finished(1); await wait(500);
        only(await list(), '127.0.0.1/skydd.jpg', files['/skydd.jpg']);
      });
      await step('tom sida', async () => {
        await open('/tom'); const p = await popup();
        assert.equal(await p.text('#title'), 'Inget att ladda ner');
      });
      await step('strömmad film förklaras och inget laddas ner', async () => {
        await open('/strom'); const p = await popup(); await wait(700);
        assert.match(await p.text('#notice'), /strömmas/);
        assert.equal((await list()).length, 0);
      });
      await step('sida där tillägg är förbjudna', async () => {
        await reset(); await page.goto('chrome://version'); await wait(300);
        const p = await popup();
        assert.equal(await p.text('#title'), 'Går inte här');
      });
    },
    lista: async () => {
      await step('ladda ner alla', async () => {
        await open('/flera'); const p = await popup(); await wait(400);
        assert.equal((await list()).length, 0);
        assert.equal(await p.text('#title'), '4 bilder, 1 film');
        assert.match(await p.text('.caption'), /3000 × 2000/);
        await p.click('#download'); await finished(5); await wait(500);
        assert.deepEqual((await list()).map((d) => path.basename(d.file)).sort(), ['b.jpg', 'bg.png', 'c.jpg', 'foto.jpg', 'klipp.webm']);
      });
      await step('ladda ner markerade', async () => {
        await open('/flera'); const p = await popup();
        await p.click('.pick input', 1);
        assert.equal(await p.text('#download'), 'Ladda ner valda (1)');
        await p.click('#download'); await finished(1); await wait(500);
        only(await list(), 'b.jpg', files['/b.jpg']);
      });
      await step('klick på en ruta, filmfilter och små bilder', async () => {
        await open('/flera'); const p = await popup();
        await p.click('#small');
        assert.equal(await p.run("document.querySelectorAll('.tile').length"), 6);
        await p.click('[data-kind=video]');
        assert.equal(await p.run("document.querySelectorAll('.tile').length"), 1);
        await p.click('.tile'); await finished(1); await wait(500);
        only(await list(), 'klipp.webm', files['/klipp.webm']);
      });
    },
    kortkommando: async () => {
      await step('kortkommando under osynligt lager', async () => {
        await open('/overlagg'); execFileSync('xdotool', ['mousemove', '500', '450']); await wait(400);
        key('alt+s'); await finished(1); await wait(500);
        only(await list(), 'b.jpg', files['/b.jpg']);
      });
      await step('kortkommando utan bild', async () => {
        await open('/tom'); key('alt+s');
        await until(() => page.locator('#mediahamtaren-toast').count(), 'meddelandet');
        assert.equal((await list()).length, 0);
      });
      await step('webp behålls utan tillstånd', async () => {
        await sw.evaluate(() => chrome.storage.local.set({ format: 'png' }));
        await open('/webp'); await popup(); await finished(1);
        only(await list(), 'w.webp', files['/w.webp']);
      });
      await step('tillståndsfrågan för konvertering', async () => {
        await sw.evaluate(() => chrome.storage.local.clear());
        await open('/tom'); const p = await popup();
        p.run("$('format').value = 'jpg'; $('format').dispatchEvent(new Event('change'))").catch(() => {});
        await wait(1500);
        if (shots) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'x11grab', '-video_size', '1280x900', '-i', process.env.DISPLAY, '-frames:v', '1', path.join(shots, 'fraga.png')]);
        key('Tab'); await wait(150); key('Return');
        const answer = await until(() => sw.evaluate(async () => (await chrome.permissions.contains({ origins: ['<all_urls>'] })) && (await chrome.storage.local.get('format')).format), 'godkännandet');
        assert.equal(answer, 'jpg');
      });
    },
    hitta: async () => {
      await step('uppklickad bild överst, resten hopfälld, Enter laddar ner', async () => {
        await open('/uppklickad'); const p = await popup(); await wait(400);
        assert.match(await p.text('.hero .caption'), /1600 × 900/);
        assert.equal(await p.run("document.querySelectorAll('.tile').length"), 1);
        assert.equal(await p.text('#restBtn'), 'Visa resten av sidan (3)');
        key('Return'); await finished(1); await wait(400);
        only(await list(), 'b.jpg', files['/b.jpg']);
        await p.click('#restBtn');
        assert.equal(await p.run("document.querySelectorAll('.tile').length"), 4);
      });
      const pick = async () => {
        await open('/lank'); const p = await popup();
        p.click('#pick').catch(() => {});
        await until(() => page.locator('#mediahamtaren-pick').count(), 'utpekningen'); await wait(400);
      };
      const click = (x, y) => execFileSync('xdotool', ['mousemove', x, y, 'sleep', '0.3', 'click', '1']);
      await step('peka ut laddar ner utan att följa länken', async () => {
        await pick();
        execFileSync('xdotool', ['mousemove', '300', '250']); await wait(300);
        if (shots) execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-f', 'x11grab', '-video_size', '1280x900', '-i', process.env.DISPLAY, '-frames:v', '1', path.join(shots, 'peka.png')]);
        click('300', '250'); await finished(1); await wait(500);
        only(await list(), 'b.jpg', files['/b.jpg']);
        assert.ok(page.url().endsWith('/lank'));
        assert.equal(await page.locator('#mediahamtaren-pick').count(), 0);
      });
      await step('peka ut flera med shift och avsluta med esc', async () => {
        await pick();
        execFileSync('xdotool', ['keydown', 'shift']); click('300', '250'); await wait(300); click('100', '550'); execFileSync('xdotool', ['keyup', 'shift']);
        await finished(2);
        assert.deepEqual((await list()).map((d) => path.basename(d.file)).sort(), ['b.jpg', 'c.jpg']);
        key('Escape'); await until(async () => !await page.locator('#mediahamtaren-pick').count(), 'avslut');
      });
    },
    format: async () => {
      for (const [p, format, magic] of [['webp', 'jpg', 'ffd8ff'], ['brus', 'png', '89504e47']]) {
        await step(`${p} görs om till ${format}`, async () => {
          await sw.evaluate((f) => chrome.storage.local.set({ format: f }), format);
          await open('/' + p); await popup(); await finished(1); await wait(300);
          const l = await list();
          only(l, `${p === 'webp' ? 'w' : p}.${format}`);
          assert.ok(fs.readFileSync(l[0].file).toString('hex', 0, 8).startsWith(magic));
          if (p === 'brus') assert.ok(l[0].size > 2.2e6, 'testfilen ska vara större än 2 MB: ' + l[0].size);
        });
      }
    },
  };
  await wait(700);
  await steps[group]();
  await ctx.close();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failed ? `${failed} fel` : 'Allt gick igenom');
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
