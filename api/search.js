// GET /api/search?q=<app name>
// Looks the name up in Apple's public App Store search (iTunes Search API) server-side
// and returns up to 5 matches. Nothing is stored.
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
    const ac = new AbortController();
    const t = setTimeout(function () { ac.abort(); }, 4500);
    let j;
    try {
      const r = await fetch('https://itunes.apple.com/search?entity=software&limit=5&country=us&term=' + encodeURIComponent(q), { signal: ac.signal, headers: { accept: 'application/json' } });
      if (!r.ok) return send(502, []);
      j = await r.json();
    } finally { clearTimeout(t); }
    const out = (j.results || []).slice(0, 5).map(function (a) {
      return { n: String(a.trackName || '').slice(0, 80), d: String(a.sellerName || '').slice(0, 60), g: String(a.primaryGenreName || ''), i: String(a.artworkUrl100 || ''), u: String(a.trackViewUrl || '').split('?')[0] };
    }).filter(function (a) { return a.n && /^https:\/\/apps\.apple\.com\//.test(a.u); });
    return send(200, out);
  } catch (e) { return send(502, []); }
};
