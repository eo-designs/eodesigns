import { NextResponse } from 'next/server';
import { SHARED_KEY, TABLE, clean, cleanUrl, db, findGroup, isShared, keysFor, writeKey } from '@/lib/wishlist';
import { UnsafeWishlistUrl, validateUrl } from '@/lib/wishlist-fetch';

export const dynamic = 'force-dynamic';

type Row = {
  id: string;
  group_key: string;
  person: string;
  url: string | null;
  title: string;
  image: string | null;
  price: string | null;
  store: string | null;
  notes: string | null;
  created_at: string;
};

const notConfigured = () => NextResponse.json({ configured: false }, { status: 503 });
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });
const dbError = (where: string, error: { message: string }) => {
  console.error(`Wishlist ${where} failed:`, error.message);
  return bad('Something went wrong saving that. Try again.', 500);
};

function fields(b: Record<string, unknown>) {
  return {
    url: cleanUrl(b.url),
    title: clean(b.title, 300),
    image: cleanUrl(b.image),
    price: clean(b.price, 40),
    store: clean(b.store, 80),
    notes: clean(b.notes, 1000),
  };
}

// Saving only stores the link (we never visit it here), so a quick shape check is enough:
// http(s), a normal port, a real domain name.
function unsafeLink(url: string | null) {
  if (!url) return null;
  try {
    validateUrl(new URL(url));
    return null;
  } catch (e) {
    return bad(e instanceof UnsafeWishlistUrl ? e.message : 'That doesn’t look like a link.');
  }
}

// Same wish added in two families before lists were shared → keep one.
const dupKey = (r: Row) =>
  `${r.person}|${(r.url || '').replace(/#.*$/, '').toLowerCase() || 'title:' + r.title.trim().toLowerCase()}|${(r.notes || '').trim().toLowerCase()}`;

/**
 * Shared people (in more than one family) have one list under group_key "shared".
 * Items they added before sharing existed are moved there, and exact duplicates removed. Runs once, harmlessly after.
 */
async function mergeShared(client: NonNullable<ReturnType<typeof db>>, rows: Row[]) {
  const stray = rows.filter((r) => r.group_key !== SHARED_KEY);
  if (!stray.length) return rows;
  const seen = new Map<string, Row>();
  const dupes: string[] = [];
  for (const r of [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at))) {
    const k = dupKey(r);
    if (seen.has(k)) dupes.push(r.id);
    else seen.set(k, r);
  }
  const move = stray.filter((r) => !dupes.includes(r.id)).map((r) => r.id);
  if (move.length) {
    const { error } = await client.from(TABLE).update({ group_key: SHARED_KEY }).in('id', move);
    if (error) console.error('Wishlist merge (move) failed:', error.message);
  }
  if (dupes.length) {
    const { error } = await client.from(TABLE).delete().in('id', dupes);
    if (error) console.error('Wishlist merge (dedupe) failed:', error.message);
  }
  return [...seen.values()].map((r) => ({ ...r, group_key: SHARED_KEY }));
}

// GET ?group=<family code> -> all items for that family (shared people's lists included)
export async function GET(req: Request) {
  const client = db();
  if (!client) return notConfigured();
  const group = findGroup(new URL(req.url).searchParams.get('group'));
  if (!group) return bad('Unknown group', 404);

  const { data: own, error } = await client.from(TABLE).select('*').eq('group_key', group.key);
  if (error) return dbError('load', error);
  let items = ((own || []) as Row[]).filter((r) => !isShared(r.person));

  const sharedHere = group.names.filter(isShared);
  if (sharedHere.length) {
    const keys = [...new Set(sharedHere.flatMap((p) => keysFor(group, p)))];
    const { data: shared, error: e2 } = await client.from(TABLE).select('*').in('person', sharedHere).in('group_key', keys);
    if (e2) return dbError('load shared', e2);
    // only rows that really belong to each person (their own families or the shared list)
    const mine = ((shared || []) as Row[]).filter((r) => keysFor(group, r.person).includes(r.group_key));
    items = items.concat(await mergeShared(client, mine));
  }

  items.sort((a, b) => a.created_at.localeCompare(b.created_at));
  return NextResponse.json({ items });
}

// POST { group (the family code), person, url, title, image, price, store, notes }
export async function POST(req: Request) {
  const client = db();
  if (!client) return notConfigured();
  const b = await req.json().catch(() => ({}));
  const group = findGroup(b.group);
  if (!group || !group.names.includes(b.person)) return bad('Unknown group or person', 404);
  const f = fields(b);
  if (!f.title) return bad('Item needs a name');
  const unsafe = unsafeLink(f.url);
  if (unsafe) return unsafe;
  const { data, error } = await client
    .from(TABLE)
    .insert({ group_key: writeKey(group, b.person), person: b.person, ...f })
    .select()
    .single();
  if (error) return dbError('add', error);
  return NextResponse.json({ item: data });
}

// PATCH { id, group, person, ...fields } — only edits items under that person
export async function PATCH(req: Request) {
  const client = db();
  if (!client) return notConfigured();
  const b = await req.json().catch(() => ({}));
  const group = findGroup(b.group);
  if (!group || !group.names.includes(b.person) || typeof b.id !== 'string') return bad('Bad request');
  const f = fields(b);
  if (!f.title) return bad('Item needs a name');
  const unsafe = unsafeLink(f.url);
  if (unsafe) return unsafe;
  const { data, error } = await client
    .from(TABLE)
    .update({ ...f, group_key: writeKey(group, b.person) })
    .eq('id', b.id)
    .in('group_key', keysFor(group, b.person))
    .eq('person', b.person)
    .select()
    .single();
  if (error) return dbError('edit', error);
  return NextResponse.json({ item: data });
}

// DELETE ?id=&group=&person=
export async function DELETE(req: Request) {
  const client = db();
  if (!client) return notConfigured();
  const p = new URL(req.url).searchParams;
  const group = findGroup(p.get('group'));
  const person = p.get('person');
  const id = p.get('id');
  if (!group || !person || !group.names.includes(person) || !id) return bad('Bad request');
  const { error } = await client
    .from(TABLE)
    .delete()
    .eq('id', id)
    .in('group_key', keysFor(group, person))
    .eq('person', person);
  if (error) return dbError('remove', error);
  return NextResponse.json({ ok: true });
}
