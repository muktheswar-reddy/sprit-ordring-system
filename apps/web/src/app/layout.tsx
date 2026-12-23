import type { Metadata, Viewport } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Global Amaravati — Restaurant Management & Smart QR Ordering',
  description:
    'Public application installation centre for Global Amaravati, Bengaluru — Owner Dashboard, Kitchen Display System, and Waiter Application.',
  icons: {
    icon: '/icons/app-192.png',
    apple: '/icons/app-192.png',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#0F513F',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#F8F7F2] text-[#18231F] antialiased">
        {children}
      </body>
    </html>
  );
}
