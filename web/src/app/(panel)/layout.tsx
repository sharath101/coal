'use client';

import { ApiError } from '@coal/shared';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, type ReactNode } from 'react';
import { useMe, useSignInAgain } from '@/lib/queries';

/**
 * COAL inside SolidWorks: a narrow page with no bar at the top (docs/solidworks.md#the-panel). It
 * is the website, signed in as on the website. The admin has it too, for test parts.
 */
export default function PanelLayout({ children }: { children: ReactNode }) {
  const t = useTranslations();
  const router = useRouter();
  // It has no address bar either. While COAL is away, such as while it is updated, it asks again by itself.
  const me = useMe(5_000);
  useSignInAgain();
  const signedOut = me.error instanceof ApiError && me.error.code === 'NOT_SIGNED_IN';

  // Signed in again they are back at the design that was open: what this page remembers of it is still there.
  useEffect(() => {
    const here = encodeURIComponent(`/panel${window.location.search}`);
    if (signedOut) router.replace(`/sign-in?next=${here}`);
  }, [signedOut, router]);

  if (me.data) {
    return <main className="flex h-[calc(100dvh-2rem)] min-h-0 flex-col">{children}</main>;
  }
  return (
    <div className="p-4 text-sm text-muted-foreground" role="status">
      {me.errorUpdateCount > 0 && !signedOut ? t('panel.away') : t('app.loading')}
    </div>
  );
}
