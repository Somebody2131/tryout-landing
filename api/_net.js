// Shared safe fetch for /api functions: only public http(s) hosts (no IPs, no private networks),
// manual redirects re-checked, size and time limits. Underscore = not a route on Vercel.
const dns = require('dns').promises;
const net = require('net');

const UA = 'Mozilla/5.0 (compatible; TryemFetcher/1.0; +https://tryem.app)';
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
module.exports = { safe, get, attr, MAX_HTML };
