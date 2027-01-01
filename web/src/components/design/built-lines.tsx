'use client';

import {
  builtLine,
  notCutInSolidWorks,
  type Design,
  type DesignProposal,
  type FrontDoubt,
} from '@coal/shared';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useBuilding } from '@/lib/building';
import { cn } from '@/lib/utils';

/**
 * What is said of the part in SolidWorks. It is always on the page, also with nothing in it: only what comes into
 * a place that was there before is read out to somebody who can't see it.
 */
export function PartStatus({ children }: { children: ReactNode }) {
  return (
    <div role="status" className="contents">
      {children}
    </div>
  );
}

/**
 * That the part in SolidWorks is not the one they mean, or not to be used as it is: it is from before the last change,
 * it came out wrong, or COAL didn't make it (`own`).
 */
export function DoubtOfPart({ doubt }: { doubt: FrontDoubt | null | undefined }) {
  const t = useTranslations('panel.build');
  if (!doubt) return null;
  const isWrong = doubt === 'wrong' || doubt === 'olderWrong';
  return (
    <p className={cn('text-sm', isWrong && 'font-semibold text-bad-foreground')}>{t(doubt)}</p>
  );
}

/** How the part that is shown came out in SolidWorks, under its Build button, and what SolidWorks says of it. */
export function BuiltLines({ design, proposal }: { design: Design; proposal: DesignProposal }) {
  const t = useTranslations('panel.part');
  const { built, unfit, outcome } = useBuilding(design, proposal);
  // COAL keeps them with the part. Until it does, this page has them.
  const notes = outcome.notes ?? built?.notes ?? [];
  const line = built && builtLine(built);
  return (
    <PartStatus>
      <DoubtOfPart doubt={unfit} />
      {(line || notes.length > 0) && (
        <div className="grid gap-1 text-sm">
          {line === 'wrong' && (
            <div className="grid gap-1 text-bad-foreground">
              <p className="font-semibold">{t('differs')}</p>
              <ul className="list-disc pl-5">
                {built?.differences.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </div>
          )}
          {line === 'butThreads' && (
            <p>{t('agreesBut', { ...notCutInSolidWorks({ ...proposal, built }) })}</p>
          )}
          {line === 'right' && <p className="text-good-foreground">{t('agrees')}</p>}
          {notes.map((note) => (
            <p key={note} className="text-xs text-muted-foreground">
              {note}
            </p>
          ))}
        </div>
      )}
    </PartStatus>
  );
}
