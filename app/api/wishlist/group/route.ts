import { NextResponse } from 'next/server';
import { db, findGroup } from '@/lib/wishlist';

export const dynamic = 'force-dynamic';

// GET ?code=oregel -> { key, label, names, configured }
export async function GET(req: Request) {
  const group = findGroup(new URL(req.url).searchParams.get('code'));
  if (!group) return NextResponse.json({ error: 'We don’t know that family code.' }, { status: 404 });
  return NextResponse.json({ ...group, configured: !!db() });
}
