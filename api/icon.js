// GET /api/icon?u=<app link>
// Returns the public icon for a website, App Store link or Play Store link.
// The visitor's browser only talks to tryem.app; this function fetches the icon server-side.
// Nothing is stored. Only public http(s) hosts are fetched (no IPs, no private networks).
const dns = require('dns').promises;
const net = require('net');

const UA = 'Mozilla/5.0 (compatible; TryemIconFetcher/1.0; +https://tryem.app)';
const IMG = { 'image/png': 1, 'image/jpeg': 1, 'image/webp': 1, 'image/gif': 1, 'image/x-icon': 1, 'image/vnd.microsoft.icon': 1 };
const TIMEOUT = 4500, MAX_HTML = 2560 * 1024, MAX_IMG = 1536 * 1024;

function privV4(ip) {
  const p = ip.split('.').map(Number);
  return p[0] === 0 || p[0] === 10 || p[0] === 127 || (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
    (p[0] === 169 && p[1] === 254) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) || (p[0] === 192 && p[1] === 0) || (p[0] === 198 && (p[1] === 18 || p[1] === 19)) || p[0] >= 224;
}
function priv(ip) {
  if (net.isIPv4(ip)) return privV4(ip);
  const l = ip.toLowerCase();
  const m = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (m) return privV4(m[1]);
  return l === '::' || l === '::1' || /^f[cd]/.test(l) || /^fe[89ab]/.test(l) || l.startsWith('::ffff:') || l.startsWith('64:ff9b:');
}
async function safe(u) {
  const x = new URL(u);
  if (x.protocol !== 'https:' && x.protocol !== 'http:') throw new Error('proto');
  if (x.username || x.password) throw new Error('auth');
  if (x.port && x.port !== '443' && x.port !== '80') throw new Error('port');
  const h = x.hostname.replace(/\.$/, '');
  if (net.isIP(h) || h.startsWith('[') || h.indexOf('.') < 0 || /\.(local|localhost|internal|lan|home|corp|test|invalid)$/i.test(h)) throw new Error('host');
  const a = await dns.lookup(h, { all: true });
  if (!a.length || a.some(function (r) { return priv(r.address); })) throw new Error('private');
  return x;
}
async function get(u, max, accept) {
  let url = u;
  for (let i = 0; i < 4; i++) {
    const x = await safe(url);
    const ac = new AbortController();
    const t = setTimeout(function () { ac.abort(); }, TIMEOUT);
    try {
      const r = await fetch(x.href, { redirect: 'manual', signal: ac.signal, headers: { 'user-agent': UA, accept: accept, 'accept-language': 'en' } });
      if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { url = new URL(r.headers.get('location'), x.href).href; continue; }
      if (!r.ok) return null;
      const reader = r.body.getReader();
      const parts = []; let n = 0;
      for (;;) {
        const c = await reader.read();
        if (c.done) break;
        n += c.value.length;
        if (n > max) { ac.abort(); if (accept.indexOf('image') === 0) return null; parts.push(c.value); break; }
        parts.push(c.value);
      }
      return { url: x.href, type: (r.headers.get('content-type') || '').split(';')[0].trim().toLowerCase(), body: Buffer.concat(parts) };
    } catch (e) { return null; } finally { clearTimeout(t); }
  }
  return null;
}
function attr(tag, name) {
  const m = tag.match(new RegExp('\\b' + name + '\\s*=\\s*("([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i'));
  return m ? (m[2] || m[3] || m[4] || '').replace(/&amp;/g, '&').trim() : '';
}
function iconsFromHtml(html, base) {
  const out = [];
  (html.match(/<link\b[^>]*>/gi) || []).forEach(function (tag) {
    const rel = attr(tag, 'rel').toLowerCase(), href = attr(tag, 'href');
    if (!href || !/icon/.test(rel) || /mask-icon/.test(rel) || /\.svg(\?|$)/i.test(href) || /^data:/i.test(href)) return;
    const size = parseInt(attr(tag, 'sizes'), 10) || 0;
    let score = /apple-touch-icon/.test(rel) ? 180 : (size || 32);
    if (score > 512) score = 100;
    try { out.push({ href: new URL(href, base).href, score: score }); } catch (e) {}
  });
  out.sort(function (a, b) { return b.score - a.score; });
  return out.map(function (o) { return o.href; });
}
async function candidates(x) {
  const host = x.hostname.replace(/^www\./, '');
  if (host === 'apps.apple.com' || host === 'itunes.apple.com') {
    const id = (x.pathname.match(/id(\d{5,})/) || [])[1];
    const cc = (x.pathname.match(/^\/([a-z]{2})\//i) || [])[1];
    if (!id) return [];
    const r = await get('https://itunes.apple.com/lookup?id=' + id + (cc ? '&country=' + cc.toLowerCase() : ''), MAX_HTML, 'application/json');
    try { const j = JSON.parse(r.body.toString('utf8')).results[0]; return [j.artworkUrl512 || j.artworkUrl100 || j.artworkUrl60].filter(Boolean); } catch (e) { return []; }
  }
  if (/\.mzstatic\.com$/.test(host)) return [x.href];
  if (host === 'play-lh.googleusercontent.com') return [x.href];
  if (host === 'play.google.com') {
    const id = x.searchParams.get('id');
    if (!id || !/^[\w.]+$/.test(id)) return [];
    const r = await get('https://play.google.com/store/apps/details?id=' + id + '&hl=en', MAX_HTML, 'text/html');
    if (!r) return [];
    const m = r.body.toString('utf8').match(/<meta[^>]+property=["']og:image["'][^>]*>/i);
    const img = m ? attr(m[0], 'content') : '';
    return img ? [img.replace(/=[swh]\d[\w-]*$/, '') + '=s256'] : [];
  }
  const origin = 'https://' + x.hostname;
  const list = [];
  const r = await get(origin + '/', MAX_HTML, 'text/html');
  if (r) iconsFromHtml(r.body.toString('utf8'), r.url).forEach(function (h) { list.push(h); });
  const root = r ? new URL(r.url).origin : origin;
  list.push(root + '/apple-touch-icon.png', root + '/favicon.ico');
  return list.slice(0, 6);
}

module.exports = async function (req, res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
  function miss(code) { res.setHeader('Cache-Control', 'public, max-age=600, s-maxage=3600'); res.statusCode = code; res.end(); }
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') return miss(405);
    const q = new URL(req.url, 'https://tryem.app').searchParams;
    const raw = String(q.get('u') || '').trim().slice(0, 500);
    if (!raw) return miss(400);
    const x = await safe(/^\w+:\/\//.test(raw) ? raw : 'https://' + raw);
    const list = await candidates(x);
    for (let i = 0; i < list.length; i++) {
      const im = await get(list[i], MAX_IMG, 'image/*');
      if (im && IMG[im.type] && im.body.length > 100) {
        res.setHeader('Content-Type', im.type);
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=604800');
        res.statusCode = 200;
        return res.end(im.body);
      }
    }
    return miss(404);
  } catch (e) { return miss(404); }
};
