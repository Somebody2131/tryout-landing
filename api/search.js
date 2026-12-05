// GET /api/search?q=<app name>
// Looks the name up server-side in Apple's public App Store search (iTunes Search API)
// and on the public Google Play search page, and returns up to 6 rows, one row per store version.
// s: 'a' = App Store, 'p' = Google Play. Nothing is stored.
function txt(s) {
  return String(s || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
}
function head(n) {
  return String(n || '').split(/\s*[:|–—]\s*|\s+-\s+/)[0].toLowerCase().replace(/[^a-z0-9]/g, '');
}
async function timed(url, ms, max) {
  const ac = new AbortController();
  const t = setTimeout(function () { ac.abort(); }, ms);
  try {
    const r = await fetch(url, { signal: ac.signal, headers: { 'accept-language': 'en-US,en' } });
    if (!r.ok) return '';
    const s = await r.text();
    return s.length > max ? s.slice(0, max) : s;
  } catch (e) { return ''; } finally { clearTimeout(t); }
}
async function apple(q) {
  const s = await timed('https://itunes.apple.com/search?entity=software&limit=5&country=us&term=' + encodeURIComponent(q), 4500, 600000);
  if (!s) return [];
  let j; try { j = JSON.parse(s); } catch (e) { return []; }
  return (j.results || []).slice(0, 5).map(function (a) {
    return { n: String(a.trackName || '').slice(0, 80), d: String(a.sellerName || '').slice(0, 60), g: String(a.primaryGenreName || ''), i: String(a.artworkUrl100 || ''), u: String(a.trackViewUrl || '').split('?')[0], s: 'a' };
  }).filter(function (a) { return a.n && /^https:\/\/apps\.apple\.com\//.test(a.u); });
}
async function play(q) {
  const s = await timed('https://play.google.com/store/search?c=apps&hl=en&gl=us&q=' + encodeURIComponent(q), 4500, 3000000);
  if (!s) return [];
  const out = [], seen = {};
  const parts = s.split('href="/store/apps/details?id=');
  for (let k = 1; k < parts.length && out.length < 5; k++) {
    const p = parts[k].slice(0, 6000);
    const id = (p.match(/^[A-Za-z0-9._]+/) || [''])[0];
    if (!id || seen[id]) continue;
    const im = p.match(/<img src="(https:\/\/play-lh\.googleusercontent\.com\/[^"=]+)=s64[^"]*"[^>]*>/);
    if (!im) continue;
    const rest = p.slice(im.index + im[0].length, im.index + im[0].length + 900);
    const t = rest.replace(/<[^>]+>/g, '\n').split('\n').map(txt).filter(Boolean);
    if (!t[0]) continue;
    seen[id] = 1;
    out.push({ n: t[0].slice(0, 80), d: String(t[1] || '').slice(0, 60), g: '', i: im[1] + '=s128', u: 'https://play.google.com/store/apps/details?id=' + id, s: 'p' });
  }
  return out;
}
module.exports = async function (req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  function send(code, list) {
    res.setHeader('Cache-Control', code === 200 ? 'public, max-age=3600, s-maxage=86400' : 'public, max-age=60');
    res.statusCode = code; res.end(JSON.stringify(list));
  }
  try {
    if (req.method !== 'GET') return send(405, []);
    const q = String(new URL(req.url, 'https://tryem.app').searchParams.get('q') || '').trim().slice(0, 60);
    if (q.length < 2) return send(400, []);
    const both = await Promise.all([apple(q), play(q)]);
    const A = both[0], P = both[1];
    // One row per store: the App Store version, then the Google Play version of the same app right below it.
    const out = [];
    A.forEach(function (a) {
      if (out.length >= 6) return;
      out.push(a);
      const h = head(a.n);
      for (let k = 0; k < P.length; k++) {
        if (!P[k].used && h && head(P[k].n) === h) {
          P[k].used = 1; P[k].g = a.g;
          if (out.length < 6) out.push(P[k]);
          break;
        }
      }
    });
    P.forEach(function (p) { if (!p.used && out.length < 6) out.push(p); });
    out.forEach(function (o) { delete o.used; });
    if (!A.length && !P.length) return send(502, []);
    return send(200, out);
  } catch (e) { return send(502, []); }
};
