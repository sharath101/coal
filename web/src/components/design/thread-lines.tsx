'use client';

import { threadLines, type Design, type DesignProposal, type ThreadLine } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { NotMade } from '@/components/design/not-made';
import { Button } from '@/components/ui/button';
import { useBuilding } from '@/lib/building';
import { useUpdatePart } from '@/lib/designs';
import { useSolidWorks } from '@/lib/solidworks';

interface Threaded {
  design: Design;
  proposal: DesignProposal;
  /** Sends a message in the design's chat. */
  onAsk: (text: string) => void;
}

function useThreadLines({ design, proposal }: Omit<Threaded, 'onAsk'>) {
  const { bridge } = useSolidWorks();
  const { built } = useBuilding(design, proposal);
  return threadLines({ ...proposal, built }, bridge);
}

/**
 * What helps the threads of a part that are not cut yet. Of one from before COAL cut threads, or with some it had no
 * time left for, the same steps are sent again, and they are cut. One whose shape nobody told only the assistant can
 * have cut: to send the same steps again would do nothing.
 */
export function CutThreads({ design, proposal, onAsk }: Threaded) {
  const t = useTranslations('panel.threads');
  const { update, make } = useUpdatePart(design);
  const lines = useThreadLines({ design, proposal });
  const countOf = (...which: ThreadLine['line'][]) =>
    lines.reduce((n, l) => (which.includes(l.line) ? n + l.count : n), 0);
  const [unknown, wait] = [countOf('no_form'), countOf('before', 'late')];
  if (!design.can.write) return null;
  return (
    <>
      {unknown > 0 && (
        <Button variant="outline" onClick={() => onAsk(t('cutIt', { count: unknown }))}>
          {t('askToCut', { count: unknown })}
        </Button>
      )}
      {wait > 0 && (
        <>
          <Button variant="outline" disabled={!!update?.busy} onClick={() => void make(proposal)}>
            {t(update?.busy && !update.sizes ? 'cutting' : 'cut')}
          </Button>
          {update?.isSame && <p className="text-sm">{t('noMore', { count: wait })}</p>}
          <NotMade design={design} of="threads" onAsk={onAsk} />
        </>
      )}
    </>
  );
}

/** The lines about the threads of a proposal, under its Build button. */
export function ThreadLines({ design, proposal, onAsk }: Threaded) {
  const t = useTranslations('panel.threads');
  const lines = useThreadLines({ design, proposal });
  if (lines.length === 0) return null;
  return (
    <div className="grid gap-2 text-sm">
      {lines.map(({ line, hasMark, ...what }) => {
        const state = t(hasMark ? 'state.marked' : 'state.unmarked');
        const words = t(line, { ...what, state });
        return <p key={words}>{words}</p>;
      })}
      <CutThreads design={design} proposal={proposal} onAsk={onAsk} />
    </div>
  );
}
