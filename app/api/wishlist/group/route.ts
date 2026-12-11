import { NextResponse } from 'next/server';
import { db, familiesOf, findGroup, isShared } from '@/lib/wishlist';

export const dynamic = 'force-dynamic';

// GET ?code=<family code> -> { key, code, label, names, configured, shared: { <name>: [<family labels>] } }
export async function GET(req: Request) {
  const group = findGroup(new URL(req.url).searchParams.get('code'));
  if (!group) return NextResponse.json({ error: 'We don’t know that family code.' }, { status: 404 });
  const shared = Object.fromEntries(group.names.filter(isShared).map((n) => [n, familiesOf(n)]));
  return NextResponse.json({ ...group, shared, configured: !!db() });
}
