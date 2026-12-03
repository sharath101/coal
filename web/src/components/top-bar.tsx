'use client';

import { signOut, type MeView } from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FolderKanban,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MessagesSquare,
  Telescope,
  Users,
} from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { AiUseMeter } from '@/components/ai-use-meter';
import { NotificationBell } from '@/components/notification-bell';
import { PersonSwitcher } from '@/components/person-switcher';
import { api } from '@/lib/api';
import { canResearch } from '@/lib/roles';
import { cn } from '@/lib/utils';

/** The two pages per person, with the toggle between them (docs/dashboard.md). */
function PageToggle() {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const pages = [
    { href: '/dashboard', label: t('dashboard'), icon: LayoutDashboard },
    { href: '/workstation', label: t('workstation'), icon: MessagesSquare },
  ];
  const current = pages.findIndex(({ href }) => pathname.startsWith(href));
  return (
    <nav
      aria-label={t('pages')}
      className="relative grid w-full grid-cols-2 rounded-xl bg-secondary p-1 md:w-64"
    >
      {/* The white piece slides to the page I am on; on any other page there is none. */}
      <span
        aria-hidden
        className={cn(
          'absolute inset-y-1 left-1 w-[calc(50%-0.25rem)] rounded-[9px] bg-card shadow-pill transition-[translate,opacity] duration-300 ease-out-soft',
          current === 1 && 'translate-x-full',
          current === -1 && 'opacity-0',
        )}
      />
      {pages.map(({ href, label, icon: Icon }, index) => (
        <Link
          key={href}
          href={href}
          aria-current={index === current ? 'page' : undefined}
          className={cn(
            'relative flex h-9 items-center justify-center gap-2 rounded-[9px] px-3 text-[13.5px] font-semibold transition-colors duration-200 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30',
            index === current ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
          )}
        >
          <Icon className="size-4" aria-hidden />
          {label}
        </Link>
      ))}
    </nav>
  );
}

/** Where the work is: every project, and the tasks that are mine. */
function MainLinks({ roleKey, hasTeam }: { roleKey: string; hasTeam: boolean }) {
  const t = useTranslations('nav');
  const pathname = usePathname();
  const links = [
    { href: '/projects', label: t('projects'), icon: FolderKanban },
    { href: '/tasks', label: t('tasks'), icon: ListChecks },
    // Only for someone with people below them on the org chart (docs/my-team.md).
    ...(hasTeam ? [{ href: '/team', label: t('team'), icon: Users }] : []),
    // The people of steps C, 1 and 2 research what already exists.
    ...(canResearch(roleKey) ? [{ href: '/research', label: t('research'), icon: Telescope }] : []),
  ];
  return (
    <nav aria-label={t('main')} className="flex gap-0.5">
      {links.map(({ href, label, icon: Icon }) => (
        <Link
          key={href}
          href={href}
          aria-current={pathname.startsWith(href) ? 'page' : undefined}
          className={cn(
            'flex h-9 items-center gap-2 rounded-[9px] px-2 text-sm font-medium sm:px-3 text-muted-foreground transition-colors duration-200 outline-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30',
            pathname.startsWith(href) && 'bg-foreground/[0.06] text-foreground',
          )}
        >
          <Icon className="size-4" aria-hidden />
          <span className="hidden xl:inline">{label}</span>
          <span className="sr-only xl:hidden">{label}</span>
        </Link>
      ))}
    </nav>
  );
}

export function TopBar({ me }: { me: MeView }) {
  const t = useTranslations('nav');
  const tApp = useTranslations('app');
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
    <header className="flex min-h-16 print:hidden flex-wrap items-center gap-2 bg-card/85 px-3 py-2 shadow-[0_1px_0_rgb(14_26_43/0.07)] sm:gap-4 sm:px-7">
      <Link
        href="/dashboard"
        className="rounded-md font-heading text-base font-bold tracking-[0.12em] outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30 sm:text-[17px]"
      >
        {tApp('name')}
      </Link>
      <MainLinks roleKey={me.role.key} hasTeam={me.hasTeam} />
      {/* On a phone the toggle takes a row of its own, under the rest. */}
      <div className="order-last flex w-full justify-center md:order-none md:w-auto md:flex-1">
        <PageToggle />
      </div>
      <div className="ml-auto flex items-center gap-1 md:ml-0" aria-label={t('account')}>
        <AiUseMeter />
        <NotificationBell />
        {me.switcher ? (
          <PersonSwitcher me={me} />
        ) : (
          <Link
            href="/profile"
            className="flex items-center gap-2.5 rounded-xl py-1 pr-1.5 pl-1.5 text-sm lg:pr-3 transition-colors duration-200 outline-none hover:bg-foreground/[0.06] focus-visible:ring-[3px] focus-visible:ring-ring/30"
          >
            {/* The person's initial, as their picture. */}
            <span
              aria-hidden
              className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground font-heading text-[13px] font-bold text-background uppercase"
            >
              {me.name.trim().charAt(0)}
            </span>
            <span className="hidden min-w-0 max-w-[11rem] flex-col leading-tight lg:flex">
              <span className="truncate font-semibold">{me.name}</span>
              <span className="truncate text-xs text-muted-foreground">{me.position.title}</span>
            </span>
            <span className="sr-only">{t('profile')}</span>
          </Link>
        )}
        <Button
          variant="ghost"
          size="icon"
          title={t('signOut')}
          onClick={() => signOutMutation.mutate()}
          disabled={signOutMutation.isPending}
        >
          <LogOut className="size-4" aria-hidden />
          <span className="sr-only">{t('signOut')}</span>
        </Button>
      </div>
    </header>
  );
}
