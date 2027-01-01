'use client';

import { builtLine, threadsInShort, type Design, type DesignProposal } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { DoubtOfPart, PartStatus } from '@/components/design/built-lines';
import { CutThreads } from '@/components/design/thread-lines';
import { useBuilding } from '@/lib/building';
import { useSolidWorks } from '@/lib/solidworks';

/**
 * What is said of a part above the message box, in a line or two: in a low panel more would leave no room to
 * read the assistant. The part is one press away, and says the rest.
 */
export function PartInShort({
  design,
  proposal,
  onAsk,
}: {
  design: Design;
  proposal: DesignProposal;
  /** Sends a message in the design's chat. */
  onAsk: (text: string) => void;
}) {
  const t = useTranslations('panel');
  const { bridge } = useSolidWorks();
  const { built, unfit, outcome } = useBuilding(design, proposal);
  const threads = threadsInShort({ ...proposal, built }, bridge);
  const notes = (outcome.notes ?? built?.notes ?? []).length;
  const isWrong = !!built && builtLine(built) === 'wrong';
  return (
    <>
      <PartStatus>
        <DoubtOfPart doubt={unfit} />
        {isWrong ? (
          <p className="font-semibold text-bad-foreground">{t('part.cameWrong')}</p>
        ) : (
          (built || threads || notes > 0) && (
            <p>
              {built && <span className="text-good-foreground">{t('part.built')}</span>}{' '}
              {/* One reason to look at it is enough: both are read there. */}
              {threads
                ? t(`threads.${threads.line}`, { ...threads })
                : notes > 0 && t('build.notes', { count: notes })}
            </p>
          )
        )}
      </PartStatus>
      <CutThreads design={design} proposal={proposal} onAsk={onAsk} />
    </>
  );
}
