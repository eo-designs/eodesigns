import { NextResponse } from 'next/server';
import { cleanUrl } from '@/lib/wishlist';
import { amazonPage, decode, fromAmazon } from '@/lib/wishlist-parse';

// GET ?url=... -> { title, image, price, store, url, partial, note? }
// Reads the product page's own tags (Open Graph, product JSON-LD, Amazon markup).
// If the store blocks our server (Amazon does), falls back to the free Jina Reader (r.jina.ai).
// If both fail, we still return what the link itself tells us, so people can fill in the rest and save.

function metaTags(html: string) {
  const out: Record<string, string> = {};
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const key = /(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    const val = /content\s*=\s*"([^"]*)"|content\s*=\s*'([^']*)'/i.exec(tag);
    const content = val?.[1] ?? val?.[2];
    if (key && content && !(key in out)) out[key] = decode(content);
  }
  return out;
}

type Found = { isProduct?: boolean; title?: string; image?: string; price?: string; currency?: string };

function fromJsonLd(html: string): Found {
  const blocks = html.match(/<script[^>]*application\/ld\+json[^>]*>[\s\S]*?<\/script>/gi) || [];
  for (const block of blocks) {
    let json: unknown;
    try {
      json = JSON.parse(block.replace(/^<script[^>]*>|<\/script>$/gi, '').trim());
    } catch {
      continue;
    }
    const stack: unknown[] = [json];
    while (stack.length) {
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        stack.push(...node);
        continue;
      }
      const o = node as Record<string, any>;
      const type = ([] as string[]).concat(o['@type'] || []).map(String);
      if (type.some((t) => /^(?:https?:\/\/schema\.org\/)?(?:product|productgroup)$/i.test(t))) {
        const img = Array.isArray(o.image) ? o.image[0] : o.image;
        const offers = Array.isArray(o.offers) ? o.offers[0] : o.offers;
        return {
          isProduct: true,
          title: typeof o.name === 'string' ? decode(o.name) : undefined,
          image: typeof img === 'string' ? img : img?.url,
          price: offers ? String(offers.price ?? offers.lowPrice ?? '') || undefined : undefined,
          currency: offers?.priceCurrency,
        };
      }
      if (o['@graph']) stack.push(o['@graph']);
    }
  }
  return {};
}

/**
 * When a store won't let us read the page, the link itself often still names the product:
 * most stores put a readable "slug" in the URL (e.g. /Cozy-Flannel-Pajamas/dp/…, /ip/kids-bike-16in/123).
 * Picks the longest path segment made of words.
 */
export function titleFromUrl(link: string): string | undefined {
  let path: string;
  try {
    path = new URL(link).pathname;
  } catch {
    return undefined;
  }
  let best: string | undefined;
  for (const raw of path.split('/')) {
    let seg: string;
    try {
      seg = decodeURIComponent(raw).replace(/\.(html?|aspx?|php)$/i, '');
    } catch {
      continue;
    }
    const words = seg.split(/[-_+]+/).filter(Boolean);
    const wordy = words.filter((w) => /[a-z]{2,}/i.test(w));
    // needs at least 2 real words, and mostly words (not an ID like "A-88812345" or "B0D1XD1ZV3")
    if (wordy.length < 2 || wordy.length < words.length / 2) continue;
    const text = words.join(' ');
    if (!best || text.length > best.length) best = text;
  }
  return best ? (best.charAt(0).toUpperCase() + best.slice(1)).slice(0, 300) : undefined;
}

/** "www.target.com" -> "target.com" (used as the store name when the page doesn't say). */
const prettyHost = (link: string) => {
  try {
    return new URL(link).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
};

function formatPrice(price?: string, currency?: string) {
  if (!price) return null;
  const p = price.trim();
  if (/^[\d.,]+$/.test(p)) {
    const n = Number(p.replace(/,/g, ''));
    if (!Number.isFinite(n) || n <= 0) return null;
    return (!currency || currency === 'USD' ? '$' : currency + ' ') + n.toFixed(2);
  }
  return p.slice(0, 40);
}

const BLOCKED_TITLE = /robot check|captcha|access denied|just a moment|attention required|page not found|sorry! something went wrong/i;

/** The store blocked us or sent a robot check: still return what the link itself tells us. */
function fromLinkOnly(link: string) {
  const title = titleFromUrl(link);
  return NextResponse.json({
    url: link,
    title: title || null,
    image: null,
    price: null,
    store: prettyHost(link).slice(0, 80) || null,
    partial: true,
    note: title
      ? 'This store didn’t let us read the page. Check the name and add the price.'
      : 'This store didn’t let us read the page. Type the name and price below.',
  });
}

type Details = { title?: string; image?: string; price: string | null; store: string };

function parsePage(html: string, finalUrl: string): Details | null {
  const host = prettyHost(finalUrl);
  const meta = metaTags(html);
  const ld = fromJsonLd(html);
  const amz = /(^|\.)amazon\./i.test(host) ? fromAmazon(html) : {};
  const pageTitle = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];

  // A robot-check page instead of the product: treat it like being blocked.
  if (pageTitle && BLOCKED_TITLE.test(decode(pageTitle)) && !ld.isProduct && !amz.title) return null;

  let title = amz.title || ld.title || meta['og:title'] || meta['twitter:title'] || (pageTitle && decode(pageTitle));
  if (title && BLOCKED_TITLE.test(title)) title = undefined;
  // Just the store's name (e.g. "Amazon.com") isn't a product title.
  if (title && [host, meta['og:site_name']].some((n) => n && title!.trim().toLowerCase() === n.toLowerCase())) title = undefined;

  let image = amz.image || meta['og:image'] || meta['og:image:secure_url'] || meta['twitter:image'] || ld.image;
  try {
    image = image ? new URL(image, finalUrl).toString() : undefined;
  } catch {
    image = undefined;
  }
  const price = formatPrice(
    amz.price || ld.price || meta['product:price:amount'] || meta['og:price:amount'],
    ld.currency || meta['product:price:currency'] || meta['og:price:currency'],
  );
  return { title: title?.trim() || undefined, image, price, store: meta['og:site_name'] || host };
}

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml',
  'Accept-Language': 'en-US,en;q=0.9',
};

/** Loads the page from our server. `url` is where redirects ended up (even if the store then blocked us). */
async function fetchDirect(link: string): Promise<{ url: string; html: string | null }> {
  try {
    const res = await fetch(link, {
      // Target serves its price JSON-LD to link-preview crawlers, not browser requests.
      headers: /(^|\.)target\.com$/i.test(new URL(link).hostname) ? { ...HEADERS, 'User-Agent': 'Twitterbot/1.0' } : HEADERS,
      redirect: 'follow',
      signal: AbortSignal.timeout(8000),
      cache: 'no-store',
    });
    if (!res.ok) console.warn('Wishlist direct fetch: HTTP', res.status, prettyHost(res.url || link));
    return { url: res.url || link, html: res.ok ? await res.text() : null };
  } catch (error) {
    console.warn('Wishlist direct fetch failed:', error instanceof Error ? error.message : error, prettyHost(link));
    return { url: link, html: null };
  }
}

// Some stores (Amazon) block requests from cloud servers like Vercel. Jina Reader is a free
// public page reader that fetches the page from its own network and returns the HTML.
async function fetchViaReader(url: string, fresh: boolean): Promise<string | null> {
  try {
    const res = await fetch('https://r.jina.ai/' + url, {
      headers: {
        'X-Return-Format': 'html',
        ...(fresh ? { 'X-No-Cache': 'true' } : {}),
        // Optional free key from jina.ai: higher limits and fewer blocked stores.
        ...(process.env.JINA_API_KEY ? { Authorization: `Bearer ${process.env.JINA_API_KEY}` } : {}),
      },
      signal: AbortSignal.timeout(20000),
      cache: 'no-store',
    });
    if (!res.ok) console.warn('Wishlist reader failed: HTTP', res.status, prettyHost(url));
    return res.ok ? await res.text() : null;
  } catch (error) {
    console.warn('Wishlist reader failed:', error instanceof Error ? error.message : error, prettyHost(url));
    return null;
  }
}

export async function previewProduct(input: unknown) {
  const url = cleanUrl(input);
  if (!url) return NextResponse.json({ error: 'That doesn’t look like a link.' }, { status: 400 });

  const direct = await fetchDirect(url);
  const finalUrl = direct.url;
  let found = direct.html ? parsePage(direct.html, finalUrl) : null;

  // Blocked or missing details: read it through Jina and fill the gaps. If that comes back
  // without a name or photo (a robot check), try once more skipping Jina's cache.
  for (let attempt = 0; attempt < 2 && !(found?.title && found.image && found.price); attempt++) {
    const html = await fetchViaReader(amazonPage(finalUrl) || finalUrl, attempt > 0);
    const viaReader = html ? parsePage(html, finalUrl) : null;
    if (viaReader) {
      found = found
        ? {
            title: found.title || viaReader.title,
            image: found.image || viaReader.image,
            price: found.price || viaReader.price,
            store: found.store,
          }
        : viaReader;
    }
    if (viaReader?.title && viaReader.image) break; // the page loaded; a missing price just isn't listed
  }

  if (!found) return fromLinkOnly(finalUrl);

  const title = found.title || titleFromUrl(finalUrl);
  // Not every wish is a product page (gift cards, experiences, a blog post). That's fine:
  // return what we found and let them fill in the rest.
  return NextResponse.json({
    url: finalUrl,
    title: title?.slice(0, 300) || null,
    image: found.image || null,
    price: found.price,
    store: found.store.slice(0, 80),
    partial: !title || !found.image || !found.price,
  });
}
