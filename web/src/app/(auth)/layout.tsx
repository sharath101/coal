import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

export default function AuthLayout({ children }: { children: ReactNode }) {
  const t = useTranslations('app');
  return (
    <main className="flex min-h-[calc(100vh-2rem)] flex-col items-center justify-center gap-6 p-6">
      <div className="text-center">
        <h1 className="text-3xl font-bold tracking-[0.14em]">{t('name')}</h1>
        <p className="mt-1.5 text-[15px] text-muted-foreground">{t('tagline')}</p>
      </div>
      <div className="w-full max-w-sm animate-rise">{children}</div>
    </main>
  );
}
