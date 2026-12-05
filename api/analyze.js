// GET /api/analyze?u=<App Store link | Play Store link | website>
// Reads the public listing (name, store category, description) or the website's title and text,
// so the campaign preview can pick a fitting category. Server-side, nothing is stored.
const { get, attr, MAX_HTML } = require('./_net');

function txt(s) {
  return String(s || '')
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(+n); })
    .replace(/\s+/g, ' ').trim();
}
function meta(html, key) {
  const tags = html.match(/<meta\b[^>]*>/gi) || [];
  for (const t of tags) {
    const k = (attr(t, 'property') || attr(t, 'name') || attr(t, 'itemprop')).toLowerCase();
    if (k === key) return txt(attr(t, 'content'));
  }
  return '';
}
function norm(u) {
  u = String(u || '').trim().slice(0, 500);
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  return new URL(u);
}
async function apple(x) {
  const id = (x.pathname.match(/id(\d{5,})/) || [])[1];
  if (!id) return null;
  const cc = ((x.pathname.match(/^\/([a-z]{2})\//i) || [])[1] || 'us').toLowerCase();
  const r = await get('https://itunes.apple.com/lookup?id=' + id + '&country=' + cc, MAX_HTML, 'application/json');
  if (!r) return null;
  let a; try { a = JSON.parse(r.body.toString('utf8')).results[0]; } catch (e) { return null; }
  if (!a) return null;
  return { n: String(a.trackName || ''), g: String(a.primaryGenreName || ''), gs: (a.genres || []).join(', '), d: String(a.description || ''), i: String(a.artworkUrl512 || a.artworkUrl100 || ''), s: 'a' };
}
async function play(x) {
  const id = x.searchParams.get('id');
  if (!id || !/^[\w.]+$/.test(id)) return null;
  const r = await get('https://play.google.com/store/apps/details?id=' + id + '&hl=en&gl=us', MAX_HTML, 'text/html');
  if (!r) return null;
  const h = r.body.toString('utf8');
  let g = '';
  const ld = h.match(/"applicationCategory"\s*:\s*"([A-Z_]+)"/);
  if (ld) g = ld[1].replace(/^GAME_/, 'GAMES ').replace(/_AND_/g, ' & ').replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, function (c) { return c.toUpperCase(); });
  const n = (meta(h, 'og:title') || txt((h.match(/<title>([\s\S]*?)<\/title>/i) || [])[1])).replace(/\s*-\s*Apps on Google Play\s*$/i, '');
  const d = meta(h, 'og:description') + ' ' + meta(h, 'description');
  const img = meta(h, 'og:image');
  return { n: n, g: g, gs: g, d: d, i: img ? img.replace(/=[swh]\d[\w-]*$/, '') + '=s256' : '', s: 'p' };
}
async function site(x) {
  const r = await get(x.origin + (x.pathname || '/'), MAX_HTML, 'text/html');
  if (!r || (r.type && r.type.indexOf('html') < 0)) return null;
  const h = r.body.toString('utf8');
  const title = txt((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
  const name = meta(h, 'og:site_name') || title.split(/\s[|–—:-]\s/)[0];
  const body = txt((h.match(/<body[\s\S]*$/i) || [h])[0]).slice(0, 3000);
  return { n: name, g: '', gs: '', d: [title, meta(h, 'description'), meta(h, 'og:description'), body].join(' . '), i: '', s: 'w' };
}
module.exports = async function (req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  function send(code, o) {
    res.setHeader('Cache-Control', code === 200 ? 'public, max-age=3600, s-maxage=86400' : 'public, max-age=60');
    res.statusCode = code; res.end(JSON.stringify(o));
  }
  try {
    if (req.method !== 'GET') return send(405, {});
    const x = norm(new URL(req.url, 'https://tryem.app').searchParams.get('u'));
    const host = x.hostname.replace(/^www\./, '');
    let out = null;
    if (host === 'apps.apple.com' || host === 'itunes.apple.com') out = await apple(x);
    else if (host === 'play.google.com') out = await play(x);
    else out = await site(x);
    if (!out || !out.n) return send(404, {});
    out.n = out.n.slice(0, 120); out.g = out.g.slice(0, 60); out.gs = out.gs.slice(0, 200); out.d = out.d.slice(0, 5000); out.i = out.i.slice(0, 400);
    return send(200, out);
  } catch (e) { return send(502, {}); }
};
