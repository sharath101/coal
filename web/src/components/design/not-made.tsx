'use client';

import { isToFix, whatToFix, type Design } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { useTyped, useUpdatePart } from '@/lib/designs';

/**
 * Why a part that a person asked for could not be made, in words for them, and one press that asks the
 * assistant to put it right: what is wrong can be something they have no box for. What the assistant is
 * told to do about it (`help`) is never shown. `of`: whether they asked for other sizes, or for its threads.
 */
export function NotMade({
  design,
  of,
  onAsk,
}: {
  design: Design;
  of: 'sizes' | 'threads';
  /** Sends a message in the design's chat. */
  onAsk: (text: string) => void;
}) {
  const t = useTranslations('panel');
  const { update, forget } = useUpdatePart(design);
  const { forgetTyped } = useTyped(design);
  if (!update || (of === 'sizes') !== !!update.sizes) return null;
  if (!update.problems) return <ProblemMessage error={update.error} />;
  const { part, sizes, problems } = update;
  const said = new Set(problems.map((p) => (p.step ? `${p.step}: ${p.detail}` : p.detail)));
  const ask = () => {
    // Only what they want: the assistant sends the part itself, and hears from COAL what is wrong with it.
    onAsk(sizes ? t('part.fixIt', { sizes: whatToFix(part.sizes, sizes) }) : t('threads.fixIt'));
    // It is the assistant's now.
    forget();
    if (sizes) forgetTyped();
  };
  return (
    <>
      <ul role="alert" className="list-disc pl-5 text-sm text-destructive">
        {[...said].map((words) => (
          <li key={words}>{words}</li>
        ))}
      </ul>
      {isToFix(problems) && (
        <Button variant="outline" onClick={ask}>
          {t('build.askToFix')}
        </Button>
      )}
    </>
  );
}
