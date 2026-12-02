'use client';

import { ApiError } from '@coal/shared';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, type ReactNode } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { LiveUpdates } from '@/components/live-updates';
import { TopBar } from '@/components/top-bar';
import { useMe } from '@/lib/queries';

export default function AppLayout({ children }: { children: ReactNode }) {
  const t = useTranslations('app');
  const router = useRouter();
  const me = useMe();
  const signedOut = me.error instanceof ApiError && me.error.code === 'NOT_SIGNED_IN';
  // The admin has no working pages: theirs is the set-up area (docs/roles-and-access.md#the-admin).
  const admin = me.data?.role.key === 'admin';

  useEffect(() => {
    if (signedOut) router.replace('/sign-in');
    else if (admin) router.replace('/setup');
  }, [signedOut, admin, router]);

  if (me.data && !admin) {
    return (
      <div className="flex min-h-[calc(100vh-2rem)] flex-col">
        <LiveUpdates key={me.data.id} />
        <TopBar me={me.data} />
        <main className="flex flex-1 flex-col">{children}</main>
      </div>
    );
  }
  return (
    <div className="p-6 text-sm text-muted-foreground">
      {me.error && !signedOut ? <ProblemMessage error={me.error} /> : t('loading')}
    </div>
  );
}
