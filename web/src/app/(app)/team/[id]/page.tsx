'use client';

import { useParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { usePeriod } from '@/components/team/period';
import { PersonRecord } from '@/components/team/person-record';
import { TeamCrumbs } from '@/components/team/team-crumbs';
import { TeamSection } from '@/components/team/team-section';
import { useMe, useTeamPerson } from '@/lib/queries';

function Person() {
  const t = useTranslations('team');
  const { id } = useParams<{ id: string }>();
  const { data: me } = useMe();
  const [period, setPeriod] = usePeriod();
  const record = useTeamPerson(id, period);
  if (!me) return null;
  return (
    <div className="mx-auto grid w-full max-w-[76rem] gap-6 px-4 pt-8 pb-16 sm:px-8 sm:pt-10">
      <ProblemMessage error={record.error} />
      {!record.data && !record.error && (
        <p className="text-sm text-muted-foreground">{t('loading')}</p>
      )}
      {record.data && (
        <>
          <TeamCrumbs chain={record.data.chain} meId={me.id} period={period} />
          <PersonRecord record={record.data} period={period} onPeriod={setPeriod} />
          {record.data.hasTeam && (
            <section className="mt-4 grid gap-4 print:hidden" aria-labelledby="their-team">
              <h2 id="their-team" className="font-heading text-2xl leading-tight font-bold">
                {t('person.theirTeam', { name: record.data.person.name })}
              </h2>
              <TeamSection of={record.data.person.id} period={period} />
            </section>
          )}
        </>
      )}
    </div>
  );
}

/**
 * A person's record (docs/my-team.md), and under it their own team when they manage people:
 * opening one of those people is how My team goes down the org chart. Theirs to open, and
 * anyone's above them.
 */
export default function TeamPersonPage() {
  return (
    <Suspense fallback={null}>
      <Person />
    </Suspense>
  );
}
