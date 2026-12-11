// Page-parsing helpers with no server-only imports, so the browser can use them too
// (WishlistApp reads Amazon pages itself when Amazon blocks our server).

export function decode(s: string) {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

/** The plain https://www.amazon.<tld>/dp/<ID> page for an Amazon product link (share links carry long tracking params), or null. */
export function amazonPage(link: string): string | null {
  try {
    const u = new URL(link);
    const asin = /\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i.exec(u.pathname)?.[1];
    return /(^|\.)amazon\./i.test(u.hostname) && asin ? `${u.origin}/dp/${asin}` : null;
  } catch {
    return null;
  }
}

const MONEY = /^[$€£¥]\s?\d[\d,]*(\.\d{1,2})?$/;

export function fromAmazon(html: string): { title?: string; image?: string; price?: string } {
  const title = /id=["']productTitle["'][^>]*>([\s\S]*?)<\/span>/i.exec(html)?.[1];
  const image =
    /data-old-hires=["']([^"']+)["']/i.exec(html)?.[1] || /"hiRes":"(https:[^"]+)"/.exec(html)?.[1];
  // Buy-box price data first, then the first shown price that isn't a struck-through list price
  // ("a-text-price"). "a-offscreen" is also used for review text, so only money-looking values count.
  const price = [
    /"displayPrice":"([^"]+)"/.exec(html)?.[1],
    ...Array.from(html.matchAll(/class=["']a-price(?![^"']*a-text-price)[^"']*["'][^>]*>\s*<span class=["']a-offscreen["'][^>]*>([^<]+)</gi), (m) => m[1]),
    ...Array.from(html.matchAll(/class=["']a-offscreen["'][^>]*>\s*([^<]+)</gi), (m) => m[1]),
  ]
    .map((v) => v && decode(v))
    .find((v) => v && MONEY.test(v));
  return { title: title ? decode(title) : undefined, image: image || undefined, price };
}
