import type { Metadata } from 'next';
import { Inter, Manrope } from 'next/font/google';
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import { MadeUpDataNotice } from '@/components/made-up-data-notice';
import { Providers } from '@/components/providers';
import './globals.css';

/** The two faces of COAL (P144): Inter for text, Manrope for headings and large numbers. */
const inter = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' });
const manrope = Manrope({ subsets: ['latin'], variable: '--font-manrope', display: 'swap' });

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('app');
  return { title: t('name'), description: t('tagline') };
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${inter.variable} ${manrope.variable}`}>
      <body className="min-h-screen antialiased">
        <NextIntlClientProvider>
          <Providers>
            <MadeUpDataNotice />
            {children}
          </Providers>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
