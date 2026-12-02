'use client';

import type { RequestStatus, StepView, VersionStatus } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

const TONES = {
  neutral: 'bg-muted text-muted-foreground',
  active: 'bg-info text-info-foreground',
  waiting: 'bg-warning text-warning-foreground',
  good: 'bg-good text-good-foreground',
  bad: 'bg-bad text-bad-foreground',
} as const;

/** A short word in a soft tone. `dot` puts a small mark before it, for a state such as health. */
export function Pill({
  tone,
  dot = false,
  children,
}: {
  tone: keyof typeof TONES;
  dot?: boolean;
  children: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex h-6 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap',
        TONES[tone],
      )}
    >
      {dot && <span aria-hidden className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  );
}

const PROJECT_TONE = {
  active: 'active',
  on_hold: 'waiting',
  dropped: 'bad',
  completed: 'good',
  closed: 'good',
} as const;

export function ProjectStatusBadge({ status }: { status: keyof typeof PROJECT_TONE }) {
  const t = useTranslations('status');
  return <Pill tone={PROJECT_TONE[status]}>{t(status)}</Pill>;
}

const STEP_TONE = {
  locked: 'neutral',
  in_progress: 'active',
  in_review: 'waiting',
  returned: 'bad',
  approved: 'good',
  done: 'good',
  reset: 'neutral',
  cancelled: 'neutral',
} as const;

export function StepStatusBadge({ status }: { status: StepView['status'] }) {
  const t = useTranslations('stepStatus');
  return <Pill tone={STEP_TONE[status]}>{t(status)}</Pill>;
}

const DOCUMENT_TONE = {
  draft: 'neutral',
  in_review: 'waiting',
  returned: 'bad',
  approved: 'good',
  superseded: 'neutral',
} as const;

/** A document's or version's state; an approved one shows its revision letter. */
export function DocumentStatusBadge({
  status,
  rev,
}: {
  status: VersionStatus;
  rev?: string | null;
}) {
  const t = useTranslations('documentStatus');
  return (
    <Pill tone={DOCUMENT_TONE[status]}>
      {rev ? `${t(status)} · ${t('rev', { rev })}` : t(status)}
    </Pill>
  );
}

const REQUEST_TONE = {
  waiting: 'neutral',
  pending: 'waiting',
  signed: 'good',
  returned: 'bad',
  cancelled: 'neutral',
} as const;

export function RequestStatusBadge({ status }: { status: RequestStatus }) {
  const t = useTranslations('requestStatus');
  return <Pill tone={REQUEST_TONE[status]}>{t(status)}</Pill>;
}
