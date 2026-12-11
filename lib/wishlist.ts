// Server-only helpers for the hidden family wish list page.
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export type Group = { key: string; label: string; names: string[] };

// Group code (case-insensitive) -> people. Edit here to change families.
export const GROUPS: Record<string, Group> = {
  oregel: {
    key: 'oregel',
    label: 'Oregel Family',
    names: ['Edgar', 'Holly', 'Jo', 'Jenn', 'Dad', 'Mom', 'Nalleli', 'Cris'],
  },
  shelton: {
    key: 'shelton',
    label: 'Shelton Family',
    names: ['Edgar', 'Holly', 'Cassie', 'Mario', 'Mitchell', 'Emma', 'Krysten', 'Tim', 'Kathy'],
  },
};

export function findGroup(code: unknown): Group | null {
  if (typeof code !== 'string') return null;
  return GROUPS[code.trim().toLowerCase()] ?? null;
}

// People who are in more than one family keep ONE wish list that shows up in every family
// they're in (stored under group_key "shared"). Add a name here to share it; it must be the
// same person in each family it appears in.
export const SHARED_PEOPLE = ['Edgar', 'Holly'];
export const SHARED_KEY = 'shared';

export const isShared = (person: string) => SHARED_PEOPLE.includes(person);

/** Families this person is in (by label), e.g. ["Oregel Family", "Shelton Family"]. */
export const familiesOf = (person: string) =>
  Object.values(GROUPS).filter((g) => g.names.includes(person)).map((g) => g.label);

/** Where new items for this person are saved. */
export const writeKey = (group: Group, person: string) => (isShared(person) ? SHARED_KEY : group.key);

/** Every group_key this person's items may be under (older shared items may still sit under a family key). */
export const keysFor = (group: Group, person: string) =>
  isShared(person)
    ? [SHARED_KEY, ...Object.values(GROUPS).filter((g) => g.names.includes(person)).map((g) => g.key)]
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

