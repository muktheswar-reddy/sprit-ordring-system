import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Global Amaravati — Dine-In QR Ordering',
  description: 'Authentic Andhra & North Indian Kitchen, Bengaluru. Scan your bench QR to browse the menu and order.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-[#FBF8F2] text-[#17201C] antialiased">
        {children}
      </body>
    </html>
  );
}
