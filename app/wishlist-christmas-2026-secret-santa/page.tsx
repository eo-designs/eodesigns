import type { Metadata } from 'next';
import WishlistApp from './WishlistApp';

// Unlisted page: not linked anywhere, and search engines are told not to index it.
export const metadata: Metadata = {
  title: 'Family Christmas Wish Lists 🎄',
  description: 'Our family wish lists.',
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  openGraph: { title: 'Family Christmas Wish Lists 🎄', description: 'Add your wish list!' },
};

export default function Page() {
  return <WishlistApp />;
}

