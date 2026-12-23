import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: 'Global Amaravati Kitchen — KDS',
  description: 'Independent installable Kitchen Display System for Global Amaravati.',
  manifest: '/kitchen/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Amaravati Kitchen',
  },
  icons: {
    icon: [
      { url: '/icons/kitchen-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/kitchen-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: '/icons/kitchen-apple-180.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0F513F',
};

export default function KitchenLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
