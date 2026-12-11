import { NextResponse } from 'next/server';
import { TABLE, clean, cleanUrl, db, findGroup } from '@/lib/wishlist';
import { previewProduct } from '@/lib/wishlist-product';

export const dynamic = 'force-dynamic';

const notConfigured = () => NextResponse.json({ configured: false }, { status: 503 });
const bad = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status });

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

async function validateProductUrl(input: unknown) {
  if (input === null || input === undefined || input === '') return null;
  const result = await previewProduct(input);
  if (result.ok || result.status === 502) return null;
  const body: { error: string } = await result.json();
  return bad(body.error, result.status);
}

// GET ?group=oregel -> all items for that family
export async function GET(req: Request) {
  const client = db();
  if (!client) return notConfigured();
  const group = findGroup(new URL(req.url).searchParams.get('group'));
  if (!group) return bad('Unknown group', 404);
  const { data, error } = await client
    .from(TABLE)
    .select('*')
    .eq('group_key', group.key)
    .order('created_at', { ascending: true });
  if (error) return bad(error.message, 500);
  return NextResponse.json({ items: data });
}

// POST { group, person, url, title, image, price, store, notes }
export async function POST(req: Request) {
  const client = db();
  if (!client) return notConfigured();
  const b = await req.json().catch(() => ({}));
  const group = findGroup(b.group);
  if (!group || !group.names.includes(b.person)) return bad('Unknown group or person', 404);
  const f = fields(b);
  if (!f.title) return bad('Item needs a name');
  const invalidUrl = await validateProductUrl(b.url);
  if (invalidUrl) return invalidUrl;
  const { data, error } = await client
    .from(TABLE)
    .insert({ group_key: group.key, person: b.person, ...f })
    .select()
    .single();
  if (error) return bad(error.message, 500);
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
  const invalidUrl = await validateProductUrl(b.url);
  if (invalidUrl) return invalidUrl;
  const { data, error } = await client
    .from(TABLE)
    .update(f)
    .eq('id', b.id)
    .eq('group_key', group.key)
    .eq('person', b.person)
    .select()
    .single();
  if (error) return bad(error.message, 500);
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
  const { error } = await client.from(TABLE).delete().eq('id', id).eq('group_key', group.key).eq('person', person);
  if (error) return bad(error.message, 500);
  return NextResponse.json({ ok: true });
}

