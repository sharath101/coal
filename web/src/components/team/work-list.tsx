'use client';

import { stepLabel, type MeasurePeriod, type WORK_LISTS, type WorkItem } from '@coal/shared';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { ProblemMessage } from '@/components/problem-message';
import { Pill } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatDate } from '@/lib/format';
import { useTeamWork } from '@/lib/queries';

export type WorkListKey = (typeof WORK_LISTS)[number];

/** What a row is called: its own words where the viewer may read them, otherwise what kind of thing it is. */
function useItemName() {
  const t = useTranslations('team.item');
  return (item: WorkItem): string => {
    if (item.title) return item.title;
    if ((item.what === 'work' || item.what === 'request') && item.givenBy) {
      return t(item.what === 'work' ? 'workBy' : 'requestBy', { name: item.givenBy.name });
    }
    return t(item.what);
  };
}

function Row({ item }: { item: WorkItem }) {
  const t = useTranslations('team.item');
  const tReason = useTranslations('deviation.reasons');
  const name = useItemName();
  const where = item.project
    ? item.stepKey
      ? t('where', { code: item.project.code, step: stepLabel(item.stepKey) })
      : item.project.code
    : null;
  const dates = [
    item.doneOn
      ? t('done', { date: formatDate(item.doneOn) })
      : item.dueOn
        ? null
        : item.askedOn && t('asked', { date: formatDate(item.askedOn) }),
    item.dueOn ? t('due', { date: formatDate(item.dueOn) }) : !item.doneOn && t('noDate'),
  ].filter((text): text is string => !!text);
  const cause = item.delay
    ? item.delay.themselves
      ? t('causeThemselves')
      : item.delay.cause.name
        ? t('cause', { name: item.delay.cause.name })
        : item.delay.cause.role
          ? t('cause', { name: item.delay.cause.role.name })
          : item.delay.cause.type === 'person'
            ? t('causePerson')
            : null
    : null;
  return (
    <li className="inlay grid gap-2 p-3.5 sm:grid-cols-[1fr_auto] sm:items-start">
      <div className="grid min-w-0 gap-1">
        <p className="text-[15px] leading-snug font-semibold">{name(item)}</p>
        <p className="text-[13px] text-muted-foreground">
          {[
            where,
            item.title && item.givenBy ? t('givenBy', { name: item.givenBy.name }) : null,
            ...dates,
          ]
            .filter(Boolean)
            .join(' · ')}
        </p>
        {(item.delay || item.lateReason) && (
          <p className="text-[13px] text-muted-foreground">
            {[
              item.delay && tReason(item.delay.reasonCode),
              cause,
              item.delay?.confirmed && t('confirmed'),
              item.lateReason && t('lateReason', { reason: item.lateReason }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
        {item.daysLate > 0 && <Pill tone="bad">{t('daysLate', { days: item.daysLate })}</Pill>}
        {item.withSigner && <Pill tone="waiting">{t('withSigner')}</Pill>}
        {item.outcome && item.outcome !== 'signed' && <Pill tone="waiting">{t(item.outcome)}</Pill>}
        {item.link && (
          <Button variant="ghost" size="sm" asChild>
            <Link href={item.link}>{t('openStep')}</Link>
          </Button>
        )}
      </div>
    </li>
  );
}

/**
 * The rows behind one number of a person's record, over the page (P152: every number opens what
 * it counts). Fetched when it opens.
 */
export function WorkListDialog({
  personId,
  personName,
  period,
  list,
  onClose,
}: {
  personId: string;
  personName: string;
  period: MeasurePeriod;
  list: WorkListKey | null;
  onClose: () => void;
}) {
  const t = useTranslations('team.lists');
  const tTeam = useTranslations('team');
  const work = useTeamWork(personId, period, list);
  const items = work.data?.items ?? [];
  return (
    <Dialog open={list !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent size="panel">
        <header className="flex items-start justify-between gap-4 bg-card px-5 py-4 shadow-[0_1px_0_rgb(14_26_43/0.07)] sm:px-7">
          <div className="grid gap-1">
            <DialogTitle className="section-title">
              {list ? t('of', { list: t(list), name: personName }) : ''}
            </DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              {t('intro')}
            </DialogDescription>
          </div>
          <DialogClose asChild>
            <Button variant="secondary" size="sm">
              {t('close')}
            </Button>
          </DialogClose>
        </header>
        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-7">
          <ProblemMessage error={work.error} />
          {work.isPending && list && (
            <p className="text-sm text-muted-foreground">{tTeam('loading')}</p>
          )}
          {work.data && items.length === 0 && <p className="empty-note">{t('none')}</p>}
          <ul className="grid gap-2.5">
            {items.map((item) => (
              <Row key={`${item.what}-${item.id}`} item={item} />
            ))}
          </ul>
          {work.data && work.data.total > items.length && (
            <p className="mt-3 text-sm text-muted-foreground">
              {t('more', { shown: items.length, total: work.data.total })}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
