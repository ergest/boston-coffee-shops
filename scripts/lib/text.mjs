// Shared helpers: a descriptive user agent, polite sleeping, and HTML-to-text stripping.
// The same stripping is used when fetching pages for gap filling and when check.mjs
// verifies evidence quotes, so quotes always compare against identical text.
export const UA = 'boston-coffee-shops/1.0 (https://github.com/ergest/boston-coffee-shops; occasional manual refresh)';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ldquo: '\u201c', rdquo: '\u201d', lsquo: '\u2018', rsquo: '\u2019', ndash: '\u2013', mdash: '\u2014', hellip: '\u2026' };

// HTML to plain text: scripts and styles out, block ends become newlines (so opening-hours
// lines stay on their own lines), tags stripped, entities decoded, whitespace collapsed.
export function toText(html) {
  let t = String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/td|\/th|\/section|\/article|\/header|\/footer)[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 31 && code < 1114112 ? String.fromCodePoint(code) : ' ';
      }
      const k = e.toLowerCase();
      return k in ENTITIES ? ENTITIES[k] : ' ';
    });
  return t
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// Fetch a page as text with a descriptive UA; returns { ok, status, finalUrl, text, error }.
export async function fetchPage(url, { timeoutMs = 20000 } = {}) {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(timeoutMs), headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' } });
    const html = await res.text();
    if (!res.ok) return { ok: false, status: res.status, finalUrl: res.url, error: `HTTP ${res.status}` };
    if (!/<html/i.test(html)) return { ok: false, status: res.status, finalUrl: res.url, error: 'not HTML' };
    return { ok: true, status: res.status, finalUrl: res.url, text: toText(html) };
  } catch (err) {
    return { ok: false, status: 0, finalUrl: url, error: err.message };
  }
}
