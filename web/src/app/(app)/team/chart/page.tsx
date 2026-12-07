'use client';

import { ChevronLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useEffect } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { OrgChart, WHOLE_CHART_ROLES } from '@/components/team/org-chart';
import { teamHref, usePeriod } from '@/components/team/period';
import { useMe, useTeamChart } from '@/lib/queries';

function Chart() {
  const t = useTranslations('team');
  const [period] = usePeriod();
  const chart = useTeamChart();
  return (
    <div className="mx-auto grid w-full max-w-[100rem] gap-6 px-4 pt-8 pb-16 sm:px-8 sm:pt-10">
      <header className="grid gap-3">
        <Link
          href={teamHref('/team', period)}
          className="-ml-1 flex w-fit items-center gap-1 rounded-md px-1 py-0.5 text-sm text-muted-foreground transition-colors duration-200 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/30"
        >
          <ChevronLeft className="size-4" aria-hidden />
          {t('back')}
        </Link>
        <div>
          <h1 className="page-title">{t('orgChart.title')}</h1>
          <p className="mt-1.5 text-[15px] text-muted-foreground">{t('orgChart.intro')}</p>
        </div>
      </header>
      <ProblemMessage error={chart.error} />
      {!chart.data && !chart.error && (
        <p className="text-sm text-muted-foreground">{t('loading')}</p>
      )}
      {chart.data && <OrgChart chart={chart.data} period={period} />}
    </div>
  );
}

/**
 * The whole org chart (docs/my-team.md#the-org-chart): for the VP and the Board, opened from My
 * team. Anyone else is taken back to My team.
 */
export default function TeamChartPage() {
  const { data: me } = useMe();
  const router = useRouter();
  const allowed = me ? WHOLE_CHART_ROLES.includes(me.role.key) : null;
  useEffect(() => {
    if (allowed === false) router.replace('/team');
  }, [allowed, router]);
  if (!allowed) return null;
  return (
    <Suspense fallback={null}>
      <Chart />
    </Suspense>
  );
}
