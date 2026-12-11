import { lookup } from 'node:dns/promises';
import { request as httpRequest, IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

const MAX_BYTES = 2_500_000;
const MAX_REDIRECTS = 5;
const USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

export class UnsafeWishlistUrl extends Error {}

export function isPublicAddress(address: string): boolean {
  return ipaddr.isValid(address) && ipaddr.process(address).range() === 'unicast';
}

function validateUrl(url: URL) {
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
  return addresses[0];
}

function getResponse(url: URL, address: { address: string; family: number }, signal: AbortSignal): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? httpsRequest : httpRequest)(
      url,
      {
        signal,
        agent: false,
        family: address.family,
        lookup: (_hostname, _options, callback) => callback(null, address.address, address.family),
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'en-US,en;q=0.9',
          'Accept-Encoding': 'identity',
        },
      },
      resolve,
    );
    request.on('error', reject);
    request.end();
  });
}

export async function fetchWishlistPage(input: string): Promise<{ url: string; html: string }> {
  let url = new URL(input);
  const signal = AbortSignal.timeout(9000);
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const address = await resolvePublicAddress(url, signal);
    const response = await getResponse(url, address, signal);
    const status = response.statusCode || 0;
    if ([301, 302, 303, 307, 308].includes(status) && response.headers.location) {
      response.destroy();
      if (redirects === MAX_REDIRECTS) throw new Error('Too many redirects.');
      url = new URL(response.headers.location, url);
      continue;
    }
    if (status < 200 || status >= 300) {
      response.destroy();
      throw new Error(`Store returned HTTP ${status}.`);
    }
    const contentType = response.headers['content-type'] || '';
    const contentEncoding = response.headers['content-encoding'];
    if (!/^(text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType) ||
        (contentEncoding && contentEncoding.toLowerCase() !== 'identity')) {
      response.destroy();
      throw new Error('The store did not return an HTML page.');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of response) {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buffer.length;
      if (size > MAX_BYTES) {
        response.destroy();
        throw new Error('The store page is too large.');
      }
      chunks.push(buffer);
    }
    return { url: url.toString(), html: Buffer.concat(chunks).toString('utf8') };
  }
  throw new Error('Too many redirects.');
}
