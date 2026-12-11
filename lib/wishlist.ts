// Server-only helpers for the hidden family wish list page.
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export type Group = { key: string; code: string; label: string; names: string[] };

/*
 * Families are NOT kept in this file (the repo is public). They live in the WISHLIST_GROUPS
 * environment variable: Vercel → Project → Settings → Environment Variables (and .env.local for dev).
 * Value (JSON):
 *   {
 *     "groups": [
 *       { "code": "what people type", "key": "storage id (never change it)", "label": "Shown title", "names": ["Name", "Name"] }
 *     ],
 *     "shared": ["Name in more than one family"]
 *   }
 * The code can be changed any time (people just type the new one); the key keeps their saved items.
 */
type Config = { groups: Group[]; shared: string[] };
let cached: { raw: string; config: Config } | null = null;

function config(): Config {
  const raw = process.env.WISHLIST_GROUPS || '';
  if (cached?.raw === raw) return cached.config;
  let parsed: Config = { groups: [], shared: [] };
  if (raw) {
    try {
      const j = JSON.parse(raw);
      const groups = (Array.isArray(j.groups) ? j.groups : [])
        .filter((g: any) => g && typeof g.code === 'string' && typeof g.key === 'string' && Array.isArray(g.names))
        .map((g: any) => ({
          code: g.code.trim().toLowerCase(),
          key: g.key.trim(),
          label: typeof g.label === 'string' ? g.label : g.key,
          names: g.names.filter((n: unknown): n is string => typeof n === 'string' && !!n.trim()),
        }))
        .filter((g: Group) => g.code && g.key && g.key !== SHARED_KEY);
      const shared = (Array.isArray(j.shared) ? j.shared : []).filter((n: unknown): n is string => typeof n === 'string');
      parsed = { groups, shared };
    } catch (e) {
      console.error('WISHLIST_GROUPS is not valid JSON:', e instanceof Error ? e.message : e);
    }
  }
  cached = { raw, config: parsed };
  return parsed;
}

/** Group by the code people type (case-insensitive). The storage key alone never opens a group. */
export function findGroup(code: unknown): Group | null {
  if (typeof code !== 'string') return null;
  const c = code.trim().toLowerCase();
  return (c && config().groups.find((g) => g.code === c)) || null;
}

// People who are in more than one family keep ONE wish list that shows up in every family
// they're in (stored under group_key "shared"). They're listed in WISHLIST_GROUPS "shared".
export const SHARED_KEY = 'shared';

export const isShared = (person: string) => config().shared.includes(person);

/** Families this person is in (by label). */
export const familiesOf = (person: string) => config().groups.filter((g) => g.names.includes(person)).map((g) => g.label);

/** Where new items for this person are saved. */
export const writeKey = (group: Group, person: string) => (isShared(person) ? SHARED_KEY : group.key);

/** Every group_key this person's items may be under (older shared items may still sit under a family key). */
export const keysFor = (group: Group, person: string) =>
  isShared(person)
    ? [SHARED_KEY, ...config().groups.filter((g) => g.names.includes(person)).map((g) => g.key)]
    : [group.key];

export const TABLE = 'wishlist_items';

// Uses the service role key on the server only (never sent to the browser).
// Returns null until Supabase env vars are set in Vercel -> page runs in preview mode.
let client: SupabaseClient | null = null;
export function db(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  if (!client) client = createClient(url, key, { auth: { persistSession: false } });
  return client;
}

export function clean(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const s = v.trim().slice(0, max);
  return s || null;
}

export function cleanUrl(v: unknown): string | null {
  const s = clean(v, 2000);
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null;
  } catch {
    return null;
  }
}

