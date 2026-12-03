'use client';

import type { MeasurePeriod, TeamReport, TeamView } from '@coal/shared';
import { AlertTriangle } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Stat, useMeasureText } from '@/components/team/measure';
import { teamHref } from '@/components/team/period';
import { Button } from '@/components/ui/button';
import { useTeam } from '@/lib/queries';

const positionOf = (
  person: TeamReport['person'],
  withLine: (title: string, line: string) => string,
) =>
  person.productLine
    ? withLine(person.position.title, person.productLine.name)
    : person.position.title;

/** How many people the attention list shows before it is asked for all of them. */
const ATTENTION_FIRST = 6;

/** The person's initial, as their picture. */
function Initial({ name }: { name: string }) {
  return (
    <span
      aria-hidden
      className="flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground font-heading text-sm font-bold text-background uppercase"
    >
      {name.trim().charAt(0)}
    </span>
  );
}

/** One person who reports to the head of the team: their numbers, and their own team's in a line. */
function MemberCard({ member, period }: { member: TeamReport; period: MeasurePeriod }) {
  const t = useTranslations('team');
  const text = useMeasureText();
  const { person, now, period: m, team } = member;
  const onTime = text.onTime(m);
  const sentBack = text.sentBack(m);
  const signing = text.signing(m);
  return (
    <li>
      <Link
        href={teamHref(`/team/${person.id}`, period)}
        aria-label={t('members.open', { name: person.name })}
        className="surface-link grid h-full content-start gap-4 p-5"
      >
        <div className="flex items-center gap-3">
          <Initial name={person.name} />
          <div className="min-w-0">
            <p className="truncate text-base leading-tight font-bold">{person.name}</p>
            <p className="truncate text-[13px] text-muted-foreground">
              {positionOf(person, (title, line) => t('person.positionOfLine', { title, line }))}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-3.5">
          <Stat size="sm" label={text.t('onTime')} value={onTime.value} basis={onTime.basis} />
          <Stat
            size="sm"
            label={text.t('lateNow')}
            value={String(now.late)}
            danger={now.late > 0}
            basis={text.lateNow(now).basis}
          />
          <Stat
            size="sm"
            label={text.t('sentBack')}
            value={sentBack.value}
            basis={sentBack.basis}
          />
          <Stat size="sm" label={text.t('signing')} value={signing.value} basis={signing.basis} />
        </div>
        {team && (
          <p className="well px-3.5 py-2.5 text-[13px] text-muted-foreground">
            <span className="font-semibold text-foreground">{t('members.theirTeam')}</span>{' '}
            {t('members.teamLine', { people: team.people, late: team.now.late })}
          </p>
        )}
      </Link>
    </li>
  );
}

/** Everyone below the head of the team together: pooled, with the period before to compare. */
function Whole({
  totals,
  period,
  name,
}: {
  totals: NonNullable<TeamView['totals']>;
  period: MeasurePeriod;
  name: string | null;
}) {
  const t = useTranslations('team');
  const text = useMeasureText();
  const onTime = text.onTime(totals.period);
  const sentBack = text.sentBack(totals.period);
  const signing = text.signing(totals.period);
  const { signatures } = totals.now;
  return (
    <section className="surface grid gap-5 p-5 sm:p-6" aria-labelledby="team-whole">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="team-whole" className="section-title">
          {name ? t('whole.of', { name }) : t('whole.mine')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t('whole.people', { count: totals.people })}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-5">
        <Stat
          label={text.t('onTime')}
          value={onTime.value}
          basis={onTime.basis}
          change={text.onTimeChange(
            totals.period,
            totals.previous,
            period,
            t(`periodBefore.${period}`),
          )}
        />
        <Stat
          label={text.t('lateNow')}
          value={String(totals.now.late)}
          danger={totals.now.late > 0}
          basis={
            totals.now.late > 0
              ? text.t('latePeople', { count: totals.withLateWork, total: totals.people })
              : text.t('lateNone')
          }
        />
        <Stat label={text.t('sentBack')} value={sentBack.value} basis={sentBack.basis} />
        <Stat label={text.t('signing')} value={signing.value} basis={signing.basis} />
        <Stat
          label={text.t('signaturesLate')}
          value={String(signatures.late)}
          danger={signatures.late > 0}
          basis={
            signatures.waiting > 0
              ? text.t('signaturesLateBasis', { waiting: signatures.waiting })
              : text.t('signaturesNone')
          }
        />
      </div>
      {totals.mostLoaded && totals.people > 1 && (
        <p className="text-[13px] text-muted-foreground">
          {t('whole.mostLoaded', {
            name: totals.mostLoaded.person.name,
            count: totals.mostLoaded.open,
          })}
        </p>
      )}
    </section>
  );
}

/** The people anywhere below with late work or late signatures, the longest late first. */
function Attention({
  rows,
  period,
  name,
}: {
  rows: TeamView['attention'];
  period: MeasurePeriod;
  name: string | null;
}) {
  const t = useTranslations('team');
  // A few at first: the worst are on top, and the rest are one press away.
  const [all, setAll] = useState(false);
  if (rows.length === 0) return null;
  const shown = all ? rows : rows.slice(0, ATTENTION_FIRST);
  return (
    <section className="surface grid gap-4 p-5 sm:p-6" aria-labelledby="team-attention">
      <div className="grid gap-1">
        <h2 id="team-attention" className="section-title flex items-center gap-2">
          <AlertTriangle className="size-[18px] text-bad-foreground" aria-hidden />
          {t('attention.title')}
        </h2>
        <p className="text-sm text-muted-foreground">
          {name ? t('attention.introOf', { name }) : t('attention.intro')}
        </p>
      </div>
      <ul className="grid gap-2 lg:grid-cols-2">
        {shown.map((row) => (
          <li key={row.person.id}>
            <Link
              href={teamHref(`/team/${row.person.id}`, period)}
              className="well flex items-start justify-between gap-3 px-4 py-3 transition-colors duration-200 outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/30"
            >
              <span className="grid min-w-0 gap-0.5">
                <span className="truncate text-[15px] font-semibold">{row.person.name}</span>
                <span className="truncate text-[13px] text-muted-foreground">
                  {[
                    positionOf(row.person, (title, line) =>
                      t('person.positionOfLine', { title, line }),
                    ),
                    ...(row.through.length > 0
                      ? [
                          t('attention.through', {
                            names: row.through[row.through.length - 1]?.name ?? '',
                          }),
                        ]
                      : []),
                  ].join(' · ')}
                </span>
              </span>
              <span className="shrink-0 text-right text-[13px] leading-snug font-medium text-bad-foreground">
                {row.lateTasks > 0 && (
                  <span className="block">
                    {[
                      t('attention.tasks', { count: row.lateTasks }),
                      t('attention.oldest', { days: row.oldestLateDays }),
                    ].join(', ')}
                  </span>
                )}
                {row.lateSignatures > 0 && (
                  <span className="block">
                    {t('attention.signatures', { count: row.lateSignatures })}
                  </span>
                )}
              </span>
            </Link>
          </li>
        ))}
      </ul>
      {rows.length > ATTENTION_FIRST && (
        <div>
          <Button variant="secondary" size="sm" onClick={() => setAll(!all)}>
            {all ? t('attention.fewer') : t('attention.all', { count: rows.length })}
          </Button>
        </div>
      )}
    </section>
  );
}

/**
 * A team (docs/my-team.md): everyone below its head in one line, who needs attention, the people
 * who report to the head, and the seats still open. `of` is the head; null is me. Opening one of
 * the people is how the page goes down the chart.
 */
export function TeamSection({ of, period }: { of: string | null; period: MeasurePeriod }) {
  const t = useTranslations('team');
  const team = useTeam(of, period);
  if (team.error) return <ProblemMessage error={team.error} />;
  if (!team.data) return <p className="text-sm text-muted-foreground">{t('loading')}</p>;
  const { data } = team;
  const name = of ? data.of.name : null;
  return (
    <div className="grid gap-6">
      {data.totals && <Whole totals={data.totals} period={period} name={name} />}
      <Attention rows={data.attention} period={period} name={name} />
      <section className="grid gap-3" aria-labelledby="team-members">
        <h2 id="team-members" className="section-title">
          {name ? t('members.of', { name }) : t('members.mine')}
        </h2>
        {data.members.length === 0 ? (
          <p className="empty-note">{name ? t('members.noneOf', { name }) : t('members.none')}</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {data.members.map((member) => (
              <MemberCard key={member.person.id} member={member} period={period} />
            ))}
          </ul>
        )}
      </section>
      {data.openSeats.length > 0 && (
        <p className="text-sm text-muted-foreground print:hidden">
          <span className="font-semibold text-foreground">{t('seats.title')}</span>{' '}
          {data.openSeats
            .map((seat) =>
              seat.productLine
                ? t('seats.seatOfLine', {
                    title: seat.position.title,
                    line: seat.productLine.name,
                    count: seat.open,
                  })
                : t('seats.seat', { title: seat.position.title, count: seat.open }),
            )
            .join(' · ')}
        </p>
      )}
    </div>
  );
}
