import { previewProduct } from '@/lib/wishlist-product';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  return previewProduct(new URL(req.url).searchParams.get('url'));
}
