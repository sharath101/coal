'use client';

import {
  bridgeFor,
  confirmDesignSizes,
  getProposalLinks,
  justMissed,
  mm,
  needsConfirming,
  proposeDesign,
  reportDesignBuild,
  reportDesignRefusal,
  sizesToBuild,
  titleWithoutSizes,
  type Design,
  type DesignProposal,
} from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { DrawingButton } from '@/components/design/drawing-dialog';
import { SizeTable } from '@/components/design/size-table';
import { ModelFrame } from '@/components/model-frame';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { api } from '@/lib/api';
import { useRefreshDesign } from '@/lib/designs';
import { useReadAhead } from '@/lib/drawings';
import { useOpenLink } from '@/lib/open-link';
import { askSolidWorks, SolidWorksError, useSolidWorks } from '@/lib/solidworks';

/**
 * Build a proposal in SolidWorks. A whole part opens in a new window and is held to COAL's own
 * build; a change goes onto the open part, and one press takes all of it back. What SolidWorks
 * refuses is told to COAL, and one press asks the assistant to put it right.
 */
export function BuildButton({
  design,
  proposal,
  onAsk,
}: {
  design: Design;
  proposal: DesignProposal;
  /** Sends a message in the design's chat. */
  onAsk: (text: string) => void;
}) {
  const t = useTranslations('panel.build');
  const solidworks = useSolidWorks();
  const refresh = useRefreshDesign(design);
  const readAhead = useReadAhead(design);
  const [undone, setUndone] = useState(false);
  const params = { id: design.id, n: proposal.number };
  const build = useMutation({
    mutationFn: async () => {
      setUndone(false);
      if (proposal.kind === 'change') {
        await askSolidWorks('change', { steps: proposal.solid, dimensions: proposal.dimensions });
        return [];
      }
      const { facts, notes } = await askSolidWorks('build', {
        name: design.name,
        designId: design.id,
        proposal: proposal.number,
        steps: proposal.solid,
        volumes: proposal.facts?.volumes ?? [],
        centres: proposal.facts?.centres ?? [],
        sizes: sizesToBuild(proposal.sizes),
      });
      await api(reportDesignBuild, { params, body: { facts } });
      await refresh();
      return notes;
    },
    // Its drawing is asked for next, as often as not: the part is read for it in the meantime.
    onSuccess: () => (proposal.kind === 'part' ? readAhead() : undefined),
    onError: async (error) => {
      if (!(error instanceof SolidWorksError) || error.reason !== 'failed' || !error.message)
        return;
      // The designer reads it either way: that it couldn't be kept is no second problem for them.
      await api(reportDesignRefusal, { params, body: { what: error.message.slice(0, 600) } })
        .then(refresh)
        .catch(() => undefined);
    },
  });
  const undo = useMutation({
    mutationFn: () => askSolidWorks('undo', {}),
    onSuccess: () => {
      setUndone(true);
      build.reset();
    },
  });
  if (!design.can.write || !solidworks.ready) return null;
  const change = proposal.kind === 'change';
  const needsNewer = bridgeFor(proposal.solid) > solidworks.bridge;
  // Also when it was refused before this page was opened.
  const refused = build.isPending || build.isSuccess ? null : proposal.refused;
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap gap-2">
        <Button
          className="flex-1"
          disabled={build.isPending || needsNewer}
          onClick={() => build.mutate()}
        >
          {build.isPending
            ? t('building')
            : change
              ? t('doIt')
              : proposal.built
                ? t('again')
                : t('build')}
        </Button>
        {change && build.isSuccess && (
          <Button variant="outline" disabled={undo.isPending} onClick={() => undo.mutate()}>
            {t('undo')}
          </Button>
        )}
      </div>
      {needsNewer && <p className="text-sm text-bad-foreground">{t('needsNewer')}</p>}
      {change && build.isSuccess && <p className="text-xs text-good-foreground">{t('done')}</p>}
      {build.data?.map((note) => (
        <p key={note} className="text-xs text-muted-foreground">
          {note}
        </p>
      ))}
      {undone && <p className="text-xs text-muted-foreground">{t('undone')}</p>}
      <ProblemMessage
        error={build.error ?? undo.error ?? (refused && new SolidWorksError(refused.what))}
      />
      {refused && (
        <Button
          variant="outline"
          onClick={() => {
            build.reset();
            onAsk(t('fixIt', { what: refused.what }));
          }}
        >
          {t('askToFix')}
        </Button>
      )}
    </div>
  );
}

/** The steps in words, for a designer who wants to see how it is made. */
function StepsDialog({ proposal }: { proposal: DesignProposal }) {
  const t = useTranslations('panel.steps');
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
            {t('text')}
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

/** What the assistant proposed last: the part in 3D, its sizes to change or confirm, and Build. */
export function ProposalView({ design, onAsk }: { design: Design; onAsk: (text: string) => void }) {
  const t = useTranslations('panel.part');
  const refresh = useRefreshDesign(design);
  const proposal = design.part;
  const [typed, setTyped] = useState<Record<string, string>>({});
  const { open: openLink, pending: opening, error: openError } = useOpenLink();

  const update = useMutation({
    mutationFn: async (p: DesignProposal) => {
      const sizes = p.sizes.map((s) =>
        typed[s.name] === undefined ? s : { ...s, value: Number(typed[s.name]!.replace(',', '.')) },
      );
      return api(proposeDesign, {
        params: { id: design.id },
        body: {
          kind: 'part',
          title: titleWithoutSizes(p.title, design.name),
          sizes,
          steps: p.steps,
          leftOut: p.leftOut,
        },
      });
    },
    onSuccess: async (result) => {
      if (!result.proposal) return;
      setTyped({});
      await refresh();
    },
  });
  const confirm = useMutation({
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
  const changed = proposal.sizes.some(
    (s) => typed[s.name] !== undefined && typed[s.name] !== String(s.value ?? ''),
  );
  const unreadable = Object.values(typed).some(
    (v) => !v.trim() || !Number.isFinite(Number(v.replace(',', '.'))),
  );
  const open = proposal.sizes.filter(needsConfirming).length;
  const built = proposal.built;
  return (
    <div className="grid gap-4 p-4">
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
          justMissed(proposal.sizes, proposal.facts).map((m) => (
            <p key={m.name} className="text-sm text-warning-foreground">
              {t('justMissed', { name: m.name, value: mm(m.value), is: mm(m.is) })}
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
      <BuildButton
        key={`build-${proposal.number}`}
        design={design}
        proposal={proposal}
        onAsk={onAsk}
      />
      {built && (
        <div className="grid gap-1 text-sm">
          {built.differences.length === 0 ? (
            <p className="text-good-foreground">{t('agrees')}</p>
          ) : (
            <>
              <p className="font-semibold text-bad-foreground">{t('differs')}</p>
              <ul className="list-disc pl-5 text-bad-foreground">
                {built.differences.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>
            </>
          )}
        </div>
      )}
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
      <section className="surface grid gap-3 p-4">
        <h3 className="section-title">{t('sizes')}</h3>
        <SizeTable
          sizes={proposal.sizes}
          {...(design.can.write && {
            values: typed,
            onChange: (name: string, value: string) =>
              setTyped((all) => ({ ...all, [name]: value })),
          })}
        />
        {changed && (
          <Button disabled={update.isPending || unreadable} onClick={() => update.mutate(proposal)}>
            {update.isPending ? t('updating') : t('update')}
          </Button>
        )}
        {unreadable && changed && <p className="text-sm text-destructive">{t('notANumber')}</p>}
        {update.data && !update.data.proposal && (
          <ul role="alert" className="list-disc pl-5 text-sm text-destructive">
            {update.data.problems.map((p) => (
              <li key={p.detail}>{p.step ? `${p.step}: ${p.detail}` : p.detail}</li>
            ))}
          </ul>
        )}
        {open > 0 && !changed && design.can.write && (
          <Button
            variant="outline"
            disabled={confirm.isPending}
            onClick={() => confirm.mutate(proposal)}
          >
            {t('confirm', { count: open })}
          </Button>
        )}
        <ProblemMessage error={update.error ?? confirm.error} />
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
