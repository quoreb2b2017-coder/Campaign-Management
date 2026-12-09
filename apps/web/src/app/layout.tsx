import '@fontsource-variable/inter';
import './globals.css';
import type { Metadata } from 'next';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: { default: 'Leadsmatics', template: '%s · Leadsmatics' },
  description: 'Campaign management, distribution and lead operations for Quore B2B Marketing',
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
