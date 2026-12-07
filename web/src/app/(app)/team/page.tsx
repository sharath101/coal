'use client';

import { Network } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useEffect } from 'react';
import { WHOLE_CHART_ROLES } from '@/components/team/org-chart';
import { PeriodPicker, teamHref, usePeriod } from '@/components/team/period';
import { TeamSection } from '@/components/team/team-section';
import { Button } from '@/components/ui/button';
import { useMe } from '@/lib/queries';

function MyTeam({ wholeChart }: { wholeChart: boolean }) {
  const t = useTranslations('team');
  const [period, setPeriod] = usePeriod();
  return (
    <div className="mx-auto grid w-full max-w-[76rem] gap-6 px-4 pt-8 pb-16 sm:px-8 sm:pt-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="page-title">{t('title')}</h1>
          <p className="mt-1.5 text-[15px] text-muted-foreground">{t('intro')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {wholeChart && (
            <Button asChild variant="outline">
              <Link href={teamHref('/team/chart', period)}>
                <Network aria-hidden />
                {t('orgChart.open')}
              </Link>
            </Button>
          )}
          <PeriodPicker period={period} onChange={setPeriod} />
        </div>
      </header>
      <TeamSection of={null} period={period} />
    </div>
  );
}

/**
 * My team (docs/my-team.md): the people below me on the org chart and how their work is going.
 * Someone with nobody below them has no team to show, and is taken to their own record.
 */
export default function TeamPage() {
  const { data: me } = useMe();
  const router = useRouter();
  const noTeam = me && !me.hasTeam;
  useEffect(() => {
    if (noTeam) router.replace(`/team/${me.id}`);
  }, [noTeam, me, router]);
  if (!me || noTeam) return null;
  return (
    <Suspense fallback={null}>
      <MyTeam wholeChart={WHOLE_CHART_ROLES.includes(me.role.key)} />
    </Suspense>
  );
}
