'use client';

import { FILES_FROM, signOut } from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { SelfTestDialog } from '@/components/design/self-test-dialog';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { useMe } from '@/lib/queries';
import { useSolidWorks } from '@/lib/solidworks';

/**
 * Under the panel's lists: whether SolidWorks is there, its test, and who is signed in. The panel
 * has no bar at the top, so this is where someone else can sign in on a shared computer.
 */
export function PanelFooter() {
  const t = useTranslations('panel');
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe();
  const solidworks = useSolidWorks();
  const leave = useMutation({
    mutationFn: () => api(signOut),
    onSettled: () => {
      queryClient.clear();
      router.replace('/sign-in?next=/panel');
    },
  });
  return (
    <footer className="mt-auto grid gap-2 pt-4 text-xs text-muted-foreground">
      {solidworks.outdated ? (
        <p className="text-bad-foreground">{t('outdated')}</p>
      ) : solidworks.ready ? (
        <>
          <p>
            {t('connected', {
              solidworks: solidworks.version?.solidworks ?? '',
              addIn: solidworks.version?.addIn ?? '',
            })}
          </p>
          {solidworks.older && (
            <p className="font-semibold text-foreground">
              {t(solidworks.bridge < FILES_FROM ? 'older.files' : 'older.threads')}
            </p>
          )}
          <SelfTestDialog />
        </>
      ) : (
        <p>{t(solidworks.waiting ? 'waiting' : 'notInSolidWorks')}</p>
      )}
      <p className="flex flex-wrap items-center gap-x-2">
        {t('signedInAs', { name: me.data?.name ?? '' })}
        <Button size="sm" variant="ghost" disabled={leave.isPending} onClick={() => leave.mutate()}>
          {t('signOut')}
        </Button>
      </p>
    </footer>
  );
}
