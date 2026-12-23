import type { Metadata, Viewport } from 'next';

export const metadata: Metadata = {
  title: 'Global Amaravati Waiter',
  description: 'Independent installable Waiter Application for Global Amaravati.',
  manifest: '/waiter/manifest.webmanifest',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'default',
    title: 'Amaravati Waiter',
  },
  icons: {
    icon: [
      { url: '/icons/waiter-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/waiter-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: '/icons/waiter-apple-180.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0F513F',
};

export default function WaiterLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
