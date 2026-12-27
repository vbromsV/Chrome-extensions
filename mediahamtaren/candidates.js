// Tar en bildadress och föreslår adresser där originalet kan ligga.
// Allt här är gissningar: page.js provladdar varje förslag innan det används.
(() => {
  const SIZE_PARAMS = new Set([
    'w', 'h', 'width', 'height', 'maxwidth', 'maxheight', 'max-w', 'max-h', 'size', 'sz', 'resize', 'fit',
    'crop', 'quality', 'q', 'dpr', 'auto', 'fm', 'format', 'imwidth', 'imheight', 'imagewidth',
    'downsize', 'output-quality', 'output-format', 'strip', 'ssl', 'rect', 'scale', 'zoom',
  ]);
  const IMAGE_EXT = /\.(jpe?g|jfif|png|gif|webp|avif|bmp|svg|tiff?|heic|jxl)(?=$|[?#])/i;
  const VIDEO_EXT = /\.(mp4|webm|m4v|mov|ogv|mkv)(?=$|[?#])/i;
  const STREAM_EXT = /\.(m3u8|mpd)(?=$|[?#])/i;

  const parse = (value, base) => {
    try { return new URL(value, base); } catch { return null; }
  };

  // Regler för enskilda bildtjänster. Varje regel ger en ny adress eller null.
  const RULES = [
    // Next.js och Cloudflare lägger originalets adress inuti den förminskade
    (u) => (u.pathname.endsWith('/_next/image') && u.searchParams.get('url')
      ? parse(u.searchParams.get('url'), u)?.href : null),
    (u) => {
      const m = u.pathname.match(/\/cdn-cgi\/image\/[^/]+\/(.+)$/);
      return m ? parse(/^https?:/.test(m[1]) ? m[1].replace(/^(https?:)\/+/, '$1//') : '/' + m[1], u)?.href : null;
    },
    (u) => {
      if (u.hostname !== 'pbs.twimg.com' || !u.pathname.startsWith('/media/')) return null;
      u.searchParams.set('name', 'orig');
      return u.href;
    },
    (u) => {
      if (u.hostname !== 'upload.wikimedia.org') return null;
      const m = u.pathname.match(/^(.*)\/thumb(\/.+)\/[^/]+$/);
      return m ? u.origin + m[1] + m[2] : null;
    },
    (u) => {
      if (!/(^|\.)(googleusercontent|ggpht|blogspot)\.com$/.test(u.hostname)) return null;
      if (/=[a-z]\d[^/]*$/.test(u.pathname)) return u.origin + u.pathname.replace(/=[a-z]\d[^/]*$/, '=s0');
      if (/\/[swh]\d+[^/]*\/[^/]+$/.test(u.pathname)) return u.origin + u.pathname.replace(/\/[swh]\d+[^/]*(\/[^/]+)$/, '/s0$1');
      return null;
    },
    (u) => (u.hostname === 'i.pinimg.com'
      ? u.origin + u.pathname.replace(/^\/\d+x\d*(_[^/]+)?\//, '/originals/') : null),
    (u) => (/(^|\.)ebayimg\.com$/.test(u.hostname) ? u.origin + u.pathname.replace(/s-l\d+\./, 's-l1600.') : null),
    (u) => (/(media-amazon|ssl-images-amazon)\.com$/.test(u.hostname)
      ? u.origin + u.pathname.replace(/\._[^/]+_(\.\w+)$/, '$1') : null),
    (u) => (u.hostname === 'i.ytimg.com'
      ? u.origin + u.pathname.replace(/\/[^/]+\.(jpg|webp)$/, '/maxresdefault.$1') : null),
    // Cloudinary: /image/upload/w_300,c_fill/bild.jpg
    (u) => (/\/image\/upload\//.test(u.pathname)
      ? u.origin + u.pathname.replace(/(\/image\/upload\/)(?:[a-z]{1,3}_[^/]+\/)+/, '$1') : null),
    // Shopify: bild_300x300.jpg, bild_large.jpg
    (u) => (u.hostname === 'cdn.shopify.com' || u.pathname.startsWith('/cdn/shop/')
      ? u.origin + u.pathname.replace(/_(\d+x\d*|x\d+|pico|icon|thumb|small|compact|medium|large|grande)(_crop_\w+)?(@\dx)?(\.\w+)$/, '$4') : null),
    // WordPress: bild-300x200.jpg, bild-scaled.jpg
    (u) => {
      const path = u.pathname.replace(/-(\d{2,4}x\d{2,4}|scaled)(\.\w+)$/, '$2');
      return path !== u.pathname ? u.origin + path + u.search : null;
    },
  ];

  function withoutSizeParams(href) {
    const u = parse(href);
    if (!u || !u.search) return null;
    const kept = u.search.slice(1).split('&').filter((p) => !SIZE_PARAMS.has(p.split('=')[0].toLowerCase()));
    const search = kept.length ? '?' + kept.join('&') : '';
    return search === u.search ? null : u.origin + u.pathname + search + u.hash;
  }

  // Förslag i fallande ordning, med ursprungsadressen sist.
  function upgrade(href) {
    if (!/^https?:/i.test(href)) return [href];
    const out = [];
    const add = (v) => { if (v && !out.includes(v)) out.push(v); };
    for (const rule of RULES) {
      const hit = rule(new URL(href));
      if (hit && hit !== href) { add(withoutSizeParams(hit)); add(hit); }
    }
    add(withoutSizeParams(href));
    add(href);
    return out;
  }

  // Samma nyckel för olika storlekar av samma bild, så att den bara visas en gång.
  function key(href) {
    if (!/^https?:/i.test(href)) return href;
    return upgrade(href)[0].replace(/^https?:/, '').replace(/#.*$/, '');
  }

  function parseSrcset(value) {
    const out = [];
    const re = /\s*([^\s,]\S*[^\s,]|[^\s,])(?:\s+([\d.]+)([wx]))?\s*(?:,|$)/g;
    for (const m of (value || '').matchAll(re)) out.push({ url: m[1], size: m[2] ? parseFloat(m[2]) : 1 });
    return out.sort((a, b) => b.size - a.size).map((c) => c.url);
  }

  globalThis.__mhCandidates = { upgrade, key, parseSrcset, parse, IMAGE_EXT, VIDEO_EXT, STREAM_EXT };
})();
