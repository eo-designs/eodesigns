import { NextResponse } from 'next/server';
import { findGroup } from '@/lib/wishlist';
import { previewProduct } from '@/lib/wishlist-product';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

// GET ?url=&group= -> product details. Needs a family code so strangers can't use our server to fetch pages.
export async function GET(req: Request) {
  const p = new URL(req.url).searchParams;
  if (!findGroup(p.get('group'))) return NextResponse.json({ error: 'Unknown group' }, { status: 404 });
  return previewProduct(p.get('url'));
}
