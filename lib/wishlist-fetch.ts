import { lookup } from 'node:dns/promises';
import { request as httpRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import ipaddr from 'ipaddr.js';

// Reads at most this much of a store page (after unzipping). Product details live near the top,
// so big pages (Amazon's can be several MB) are cut off here instead of failing.
const MAX_BYTES = 3_000_000;
const MAX_REDIRECTS = 5;

// Look like a normal browser visit. Bare "bot" requests (no compression, few headers) are what
// stores like Amazon block first.
const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  'Cache-Control': 'no-cache',
  'Upgrade-Insecure-Requests': '1',
  'Sec-Fetch-Dest': 'document',
  'Sec-Fetch-Mode': 'navigate',
  'Sec-Fetch-Site': 'none',
  'Sec-Fetch-User': '?1',
};

/** The link points somewhere we never visit (private network, odd port, etc.). */
export class UnsafeWishlistUrl extends Error {}

/** The store answered badly (blocked us, error page, not HTML). `url` is where we ended up. */
export class StoreFetchError extends Error {
  constructor(message: string, public url: string, public status?: number) {
    super(message);
  }
}

export function isPublicAddress(address: string): boolean {
  return ipaddr.isValid(address) && ipaddr.process(address).range() === 'unicast';
}

/** Quick check of a link's shape: http(s), normal port, a real domain name (no raw IPs, no local names). */
export function validateUrl(url: URL) {
  const host = url.hostname.toLowerCase();
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username || url.password ||
    (url.port && url.port !== (url.protocol === 'https:' ? '443' : '80')) ||
    !host.includes('.') || isIP(host.replace(/^\[|\]$/g, '')) ||
    host.endsWith('.local') || host.endsWith('.internal') || host.endsWith('.localhost')
  ) {
    throw new UnsafeWishlistUrl('This link is not allowed.');
  }
}

/** Every address the name points to must be on the public internet, so a link can't reach our own network. */
async function resolvePublicAddress(url: URL, signal: AbortSignal) {
  validateUrl(url);
  const addresses = await Promise.race([
    lookup(url.hostname, { all: true, verbatim: true }),
    new Promise<never>((_, reject) => {
      if (signal.aborted) reject(signal.reason);
      else signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    }),
  ]);
  if (!addresses.length || addresses.some(({ address }) => !isPublicAddress(address))) {
    throw new UnsafeWishlistUrl('This link is not allowed.');
  }
  // Prefer IPv4: serverless functions often can't reach IPv6 addresses.
  return addresses.find((a) => a.family === 4) ?? addresses[0];
}

function getResponse(url: URL, address: { address: string; family: number }, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      url,
      {
        signal,
        agent: false,
        family: address.family,
        // Connect to the address we already checked (stops DNS tricks between the check and the visit).
        lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
        headers: HEADERS,
      },
      resolve,
    );
    request.on('error', reject);
    request.end();
  });
}

/** Reads the body (unzipping if needed), stopping at MAX_BYTES of unzipped text. */
export async function readBody(response: IncomingMessage): Promise<string> {
  const encoding = String(response.headers['content-encoding'] || 'identity').toLowerCase().trim();
  const stream =
    encoding === 'gzip' || encoding === 'x-gzip' ? response.pipe(createGunzip())
    : encoding === 'deflate' ? response.pipe(createInflate())
    : encoding === 'br' ? response.pipe(createBrotliDecompress())
    : encoding === 'identity' ? response
    : null;
  if (!stream) {
    response.destroy();
    throw new Error(`Unsupported page encoding (${encoding}).`);
  }
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    for await (const chunk of stream) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      chunks.push(buffer);
      size += buffer.length;
      if (size >= MAX_BYTES) break; // enough: the product details are near the top
    }
  } finally {
    response.destroy();
    if (stream !== response) stream.destroy();
  }
  return Buffer.concat(chunks).subarray(0, MAX_BYTES).toString('utf8');
}

export async function fetchWishlistPage(input: string): Promise<{ url: string; html: string }> {
  let url = new URL(input);
  const signal = AbortSignal.timeout(9000);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const address = await resolvePublicAddress(url, signal);
    let response: IncomingMessage;
    try {
      response = await getResponse(url, address, signal);
    } catch (e) {
      throw new StoreFetchError(e instanceof Error ? e.message : 'Could not reach the store.', url.toString());
    }
    const status = response.statusCode || 0;
    if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
      response.destroy();
      if (redirects === MAX_REDIRECTS) throw new StoreFetchError('Too many redirects.', url.toString(), status);
      url = new URL(response.headers.location, url); // the next hop is checked again at the top of the loop
      continue;
    }
    if (status < 200 || status >= 300) {
      response.destroy();
      throw new StoreFetchError(`Store returned HTTP ${status}.`, url.toString(), status);
    }
    const contentType = String(response.headers['content-type'] || '');
    if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType)) {
      response.destroy();
      throw new StoreFetchError('The store did not return an HTML page.', url.toString(), status);
    }
    try {
      return { url: url.toString(), html: await readBody(response) };
    } catch (e) {
      throw new StoreFetchError(e instanceof Error ? e.message : 'Could not read the store page.', url.toString(), status);
    }
  }
  throw new StoreFetchError('Too many redirects.', url.toString());
}
