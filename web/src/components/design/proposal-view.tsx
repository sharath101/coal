'use client';

import {
  bridgeFor,
  buildWaits,
  confirmDesignSizes,
  cutsThreads,
  getProposalLinks,
  justMissed,
  mm,
  needsConfirming,
  threadNotices,
  threadsAt,
  withTyped,
  type BridgeProgress,
  type Design,
  type DesignProposal,
} from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useLayoutEffect, useRef, useState } from 'react';
import { BuiltLines } from '@/components/design/built-lines';
import { DrawingButton } from '@/components/design/drawing-dialog';
import { NotMade } from '@/components/design/not-made';
import { SizeTable } from '@/components/design/size-table';
import { ThreadLines } from '@/components/design/thread-lines';
import { useDoing, Working } from '@/components/design/working';
import { ModelFrame } from '@/components/model-frame';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { useBuilding } from '@/lib/building';
import { useRefreshDesign, useTyped, useUpdatePart } from '@/lib/designs';
import { useOpenLink } from '@/lib/open-link';
import { AT_ONCE, errorFrom, useSolidWorks } from '@/lib/solidworks';

/**
 * Build a proposal in SolidWorks. A whole part opens in a new window and is held to COAL's own
 * build; a change goes onto the open part, and one press takes all of it back. What SolidWorks
 * refuses is told to COAL, and one press asks the assistant to put it right.
 */
export function BuildButton({
  design,
  proposal,
  onAsk,
  isBeside = false,
}: {
  design: Design;
  proposal: DesignProposal;
  /** Sends a message in the design's chat. */
  onAsk: (text: string) => void;
  /** The part stands beside it, with a button of its own: what came of it is said there. */
  isBeside?: boolean;
}) {
  const t = useTranslations('panel.build');
  const tPanel = useTranslations('panel');
  const solidworks = useSolidWorks();
  const { at, outcome, unfit, build, undo, tellAgain } = useBuilding(design, proposal);
  const { notes, undone, untold, error } = outcome;
  const { update } = useUpdatePart(design);
  const { typed } = useTyped(design);
  const doing = useDoing();
  if (!design.can.write) return null;
  // SolidWorks is at one long step, and the page was loaded again meanwhile.
  if (solidworks.waiting) return <p className="text-sm">{tPanel('waiting')}</p>;
  if (!solidworks.ready) return null;
  const change = proposal.kind === 'change';
  const needsNewer = bridgeFor(proposal.solid) > solidworks.bridge;
  const waits = buildWaits(proposal.kind, {
    isBusy: !!at || solidworks.busy,
    isMaking: !!update?.busy,
    isTyped: withTyped(design.part?.sizes ?? [], typed).isChanged,
  });
  // Also when it was refused before this page was opened.
  const kept = at || notes || error ? null : proposal.refused;
  const refused = kept && errorFrom({ error: kept.what });
  const inWords = (part: DesignProposal, progress: BridgeProgress) => {
    // Its threads are made when all the steps are.
    const nth = progress.done - part.solid.length;
    if (nth < 0) return doing(progress);
    const { line, ...which } = threadsAt(part, nth);
    return t(line, which);
  };
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          className="flex-1"
          variant={untold ? 'outline' : 'default'}
          disabled={waits !== null || needsNewer}
          onClick={() => void build()}
        >
          {at && !notes
            ? t('building')
            : change
              ? t('doIt')
              : proposal.built || notes || unfit
                ? t('again')
                : t('build')}
        </Button>
        {change && notes && (
          <Button variant="outline" disabled={waits !== null} onClick={() => void undo()}>
            {t('undo')}
          </Button>
        )}
      </div>
      {/* Why it can't be pressed is said at each of the two: the other can be out of view. */}
      {needsNewer && <p className="text-sm text-bad-foreground">{t('needsNewer')}</p>}
      {waits && !at && <p className="text-sm">{t(waits)}</p>}
      {!isBeside && (
        <>
          {at?.isChecking && <Working text={t('checking')} />}
          {at?.progress && (
            <>
              <Working at={at.progress} text={inWords(at.proposal, at.progress)} />
              <p className="text-xs text-muted-foreground">{t('leaveIt')}</p>
            </>
          )}
          {at && at.proposal.number < proposal.number && <p className="text-sm">{t('atOlder')}</p>}
          {change && notes && <p className="text-xs text-good-foreground">{t('done')}</p>}
          {change &&
            notes?.map((note) => (
              <p key={note} className="text-xs text-muted-foreground">
                {note}
              </p>
            ))}
          {undone && <p className="text-xs text-muted-foreground">{t('undone')}</p>}
          <ProblemMessage error={error ?? refused} />
          {refused?.reason === 'failed' && (
            // The assistant reads what SolidWorks said where COAL keeps it: those are no words of the designer's.
            <Button variant="outline" onClick={() => onAsk(t('fixIt'))}>
              {t('askToFix')}
            </Button>
          )}
          {untold && (
            <>
              <p className="text-sm">{t('untold')}</p>
              <Button onClick={() => void tellAgain()}>{t('checkNow')}</Button>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** The steps in words, for a designer who wants to see how it is made. */
function StepsDialog({ proposal }: { proposal: DesignProposal }) {
  const t = useTranslations('panel.steps');
  const { bridge } = useSolidWorks();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>
        {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t(cutsThreads(proposal.facts, bridge) ? 'textThreads' : 'text')}
          </DialogDescription>
          <ol className="grid list-decimal gap-2 pl-5 text-sm">
            {proposal.words.map((words, i) => (
              <li key={i}>{words}</li>
            ))}
          </ol>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** The keyboard was at the sizes of a part when the next one took its place. */
let wasAtSizes = false;
/**
 * The heading of the sizes takes the keyboard when the button that was pressed goes away: from there it is one step to
 * the first of them, and not a way from the top of the page. It stays there when the part is made anew from them.
 */
function useSizesHeading() {
  const heading = useRef<HTMLHeadingElement>(null);
  const goThere = () => heading.current?.focus({ preventScroll: true });
  useLayoutEffect(() => {
    const own = heading.current;
    if (wasAtSizes) own?.focus({ preventScroll: true });
    wasAtSizes = false;
    return () => {
      wasAtSizes = !!own && own === document.activeElement;
      // That is for the one which takes its place now, and for none that is opened later.
      queueMicrotask(() => (wasAtSizes = false));
    };
  }, []);
  return { heading, goThere };
}

/** What the assistant proposed last: the part in 3D, its sizes to change or confirm, and Build. */
export function ProposalView({ design, onAsk }: { design: Design; onAsk: (text: string) => void }) {
  const t = useTranslations('panel.part');
  const refresh = useRefreshDesign(design);
  const proposal = design.part;
  const { typed, type, forgetTyped } = useTyped(design);
  const { open: openLink, pending: opening, error: openError } = useOpenLink();

  const { update, make, forget } = useUpdatePart(design);
  const { heading, goThere } = useSizesHeading();
  const confirm = useMutation({
    ...AT_ONCE,
    mutationFn: (p: DesignProposal) =>
      api(confirmDesignSizes, {
        params: { id: design.id, n: p.number },
        body: { names: p.sizes.filter(needsConfirming).map((s) => s.name) },
      }),
    onSuccess: refresh,
  });

  if (!proposal) {
    return (
      <div className="grid gap-4 p-4">
        <p className="empty-note">{t('none')}</p>
        {/* A part drawn by hand has a drawing too. */}
        <DrawingButton design={design} />
      </div>
    );
  }
  const { isChanged, sizes, noNumbers } = withTyped(proposal.sizes, typed);
  const open = proposal.sizes.filter(needsConfirming).length;
  return (
    <div className="grid grid-cols-1 gap-4 p-4">
      <div>
        <h2 className="font-semibold">{proposal.title}</h2>
        {proposal.facts && (
          <p className="text-sm text-muted-foreground">
            {t('size', {
              x: mm(proposal.facts.sizeMm.x),
              y: mm(proposal.facts.sizeMm.y),
              z: mm(proposal.facts.sizeMm.z),
            })}
          </p>
        )}
        {proposal.facts &&
          [
            ...justMissed(proposal.sizes, proposal.facts, proposal.solid).map((m) =>
              t('justMissed', { name: m.name, value: mm(m.value), is: mm(m.is) }),
            ),
            ...threadNotices(proposal.sizes, proposal.solid, proposal.facts),
          ].map((words) => (
            <p key={words} className="text-sm text-warning-foreground">
              {words}
            </p>
          ))}
      </div>
      <ModelFrame
        key={proposal.number}
        cacheKey={`design:${design.id}:${proposal.number}`}
        title={proposal.title}
        getUrl={async () =>
          (await api(getProposalLinks, { params: { id: design.id, n: proposal.number } })).view
            ?.url ?? null
        }
        className="h-80"
      />
      <BuildButton design={design} proposal={proposal} onAsk={onAsk} />
      <BuiltLines design={design} proposal={proposal} />
      <ThreadLines design={design} proposal={proposal} onAsk={onAsk} />
      <DrawingButton design={design} />
      {proposal.leftOut.length > 0 && (
        <div className="well grid gap-1 p-3 text-sm">
          <p className="font-semibold">{t('leftOut')}</p>
          <ul className="list-disc pl-5">
            {proposal.leftOut.map((what) => (
              <li key={what}>{what}</li>
            ))}
          </ul>
        </div>
      )}
      <section className="surface grid grid-cols-1 gap-3 p-4">
        <h3
          ref={heading}
          tabIndex={-1}
          className="section-title justify-self-start rounded-md outline-none focus-visible:ring-[3px] focus-visible:ring-ring/30"
        >
          {t('sizes')}
        </h3>
        <SizeTable
          sizes={proposal.sizes}
          cores={proposal.solid.flatMap((s) => s.names['form.core'] ?? [])}
          {...(design.can.write && { typed, noNumbers, isLocked: !!update?.busy, onChange: type })}
        />
        {isChanged && (
          <div className="flex flex-wrap gap-2">
            <Button
              className="flex-1"
              disabled={!!update?.busy || !sizes}
              onClick={() => {
                if (sizes) void make(proposal, sizes);
                goThere();
              }}
            >
              {update?.busy && update.sizes ? t('updating') : t('update')}
            </Button>
            <Button
              variant="outline"
              disabled={!!update?.busy}
              onClick={() => {
                forgetTyped();
                if (update?.sizes) forget();
                goThere();
              }}
            >
              {t('cancel')}
            </Button>
          </div>
        )}
        {noNumbers.length > 0 && (
          <p className="text-sm text-destructive">
            {t('notANumber', { count: noNumbers.length, names: noNumbers.join('”, “') })}
          </p>
        )}
        <NotMade design={design} of="sizes" onAsk={onAsk} />
        {open > 0 && !isChanged && design.can.write && (
          <Button
            variant="outline"
            disabled={confirm.isPending}
            onClick={() => confirm.mutate(proposal)}
          >
            {t('confirm', { count: open })}
          </Button>
        )}
        <ProblemMessage error={confirm.error} />
      </section>
      <div className="flex flex-wrap gap-2">
        <StepsDialog proposal={proposal} />
        <Button
          size="sm"
          variant="ghost"
          disabled={opening}
          onClick={() =>
            openLink(
              async () =>
                (await api(getProposalLinks, { params: { id: design.id, n: proposal.number } }))
                  .step?.url ?? null,
              { download: true },
            )
          }
        >
          {t('downloadStep')}
        </Button>
      </div>
      <ProblemMessage error={openError} />
    </div>
  );
}
