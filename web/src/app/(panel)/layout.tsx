'use client';

import { ApiError } from '@coal/shared';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, type ReactNode } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { useMe } from '@/lib/queries';

/**
 * COAL inside SolidWorks: a narrow page with no bar at the top (docs/solidworks.md#the-panel). It
 * is the website, signed in as on the website. The admin has it too, for test parts.
 */
export default function PanelLayout({ children }: { children: ReactNode }) {
  const t = useTranslations('app');
  const router = useRouter();
  const me = useMe();
  const signedOut = me.error instanceof ApiError && me.error.code === 'NOT_SIGNED_IN';

  useEffect(() => {
    if (signedOut) router.replace('/sign-in?next=/panel');
  }, [signedOut, router]);

  if (me.data) {
    return <main className="flex h-[calc(100dvh-2rem)] min-h-0 flex-col">{children}</main>;
  }
  return (
    <div className="p-4 text-sm text-muted-foreground">
      {me.error && !signedOut ? <ProblemMessage error={me.error} /> : t('loading')}
    </div>
  );
}
