'use client';

import { ApiError } from '@coal/shared';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, type ReactNode } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { SetupBar } from '@/components/setup-bar';
import { useMe } from '@/lib/queries';

/**
 * The set-up area, for the admin only (docs/roles-and-access.md#the-admin). It has its own bar and
 * none of the working pages' parts: the admin has no tasks, no messages and no projects to see.
 * Sending others away is a convenience: the backend refuses them whatever the website does.
 */
export default function SetupLayout({ children }: { children: ReactNode }) {
  const t = useTranslations('app');
  const router = useRouter();
  const me = useMe();
  const signedOut = me.error instanceof ApiError && me.error.code === 'NOT_SIGNED_IN';
  const notAdmin = !!me.data && me.data.role.key !== 'admin';

  useEffect(() => {
    if (signedOut) router.replace('/sign-in');
    else if (notAdmin) router.replace('/dashboard');
  }, [signedOut, notAdmin, router]);

  if (me.data && !notAdmin) {
    return (
      <div className="flex min-h-[calc(100vh-2rem)] flex-col">
        <SetupBar me={me.data} />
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
