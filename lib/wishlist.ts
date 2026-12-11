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

