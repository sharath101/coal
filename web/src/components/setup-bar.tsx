'use client';

import { signOut, type MeView } from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LogOut, Settings2 } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Avatar, PersonSwitcher } from '@/components/person-switcher';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';

/**
 * The bar of the set-up area: where I am, who I am, and the way out. While the demo's switching
 * is on, the admin's circle also lists everyone to switch to (P113).
 */
export function SetupBar({ me }: { me: MeView }) {
  const t = useTranslations('setup');
  const tApp = useTranslations('app');
  const tNav = useTranslations('nav');
  const router = useRouter();
  const queryClient = useQueryClient();
  const signOutMutation = useMutation({
    mutationFn: () => api(signOut),
    onSettled: () => {
      queryClient.clear();
      router.replace('/sign-in');
    },
  });

  return (
    <header className="flex min-h-16 flex-wrap items-center gap-3 bg-card/85 px-3 py-2 shadow-[0_1px_0_rgb(14_26_43/0.07)] sm:gap-4 sm:px-7">
      <Link
        href="/setup"
        className="flex items-center gap-3 rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
      >
        <span className="font-heading text-base font-bold tracking-[0.12em] sm:text-[17px]">
          {tApp('name')}
        </span>
        <span className="flex h-7 items-center gap-1.5 rounded-full bg-info px-2.5 text-xs font-semibold text-info-foreground">
          <Settings2 aria-hidden className="size-3.5" />
          {t('title')}
        </span>
      </Link>
      <div className="ml-auto flex items-center gap-1" aria-label={tNav('account')}>
        {me.switcher ? (
          <PersonSwitcher me={me} />
        ) : (
          <span className="flex items-center gap-2.5 py-1 pr-1.5 pl-1.5 text-sm lg:pr-3">
            <Avatar name={me.name} />
            <span className="hidden font-semibold lg:block">{me.name}</span>
          </span>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={tNav('signOut')}
          title={tNav('signOut')}
          disabled={signOutMutation.isPending}
          onClick={() => signOutMutation.mutate()}
        >
          <LogOut aria-hidden />
        </Button>
      </div>
    </header>
  );
}
