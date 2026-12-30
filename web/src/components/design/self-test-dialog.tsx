'use client';

import {
  allPieces,
  bridgeFor,
  buildDifferences,
  DRAWS_FROM,
  FILES_FROM,
  forOlderAddIn,
  givePieces,
  SAMPLE_DESIGNS,
  sampleDrawings,
  SELF_TEST_DRAWING,
  selfTestDrawing,
  SHEETS_FROM,
  sizesToBuild,
  solveDesign,
} from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { Check, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { askSolidWorks, useSolidWorks } from '@/lib/solidworks';

/**
 * Builds COAL's made-up sample parts in this SolidWorks and holds each to COAL's own build
 * (docs/solidworks.md#working-over-anydesk): one click says whether a new add-in, or a new
 * SolidWorks, can be trusted. The add-in's log is one click away when it can't.
 */
export function SelfTestDialog() {
  const t = useTranslations('panel.test');
  const [open, setOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const { bridge } = useSolidWorks();
  // An older add-in is tried on what it knows. Worked out only when the box is opened.
  const samples = useMemo(
    () =>
      (open ? SAMPLE_DESIGNS : []).flatMap((s) => {
        const solved = solveDesign(s.recipe);
        return solved.ok && bridgeFor(solved.steps) <= bridge
          ? [{ ...s, steps: solved.steps }]
          : [];
      }),
    [open, bridge],
  );
  /** An older add-in draws one of them, as far as it can. */
  const drawings = useMemo(() => {
    const all = open ? sampleDrawings() : [];
    if (bridge >= SHEETS_FROM) return all.map((d) => ({ ...d, key: selfTestDrawing(d.of) }));
    return bridge >= DRAWS_FROM
      ? all.slice(0, 1).map((d) => ({ of: d.of, plan: forOlderAddIn(d.plan).plan, key: SELF_TEST_DRAWING })) // prettier-ignore
      : [];
  }, [open, bridge]);
  /** Whether a file gets to the add-in and back as it was: that is how parts reach COAL, and come from there. */
  const tryFiles = async () => {
    const sent = Uint8Array.from({ length: 2_000_000 }, (_, i) => (i * 31 + (i >> 9)) & 255);
    const problems = await givePieces(sent, (key, data) => askSolidWorks('give', { key, data }))
      .then((key) => allPieces((from) => askSolidWorks('piece', { key, from })))
      .then(async (pieces) => new Uint8Array(await new Blob(pieces).arrayBuffer()))
      .then((back) => (back.length === sent.length && back.every((b, i) => b === sent[i]) ? [] : [t('filesWrong')])) // prettier-ignore
      .catch((error: unknown) => [error instanceof Error && error.message ? error.message : t('notRun')]); // prettier-ignore
    return { name: t('files'), problems, notes: [] };
  };
  const run = useMutation({
    mutationFn: async () => {
      const [first] = drawings;
      const { results } = await askSolidWorks('selfTest', {
        parts: samples.map((s) => ({
          key: s.key,
          name: s.name,
          steps: s.steps,
          volumes: s.facts.volumes,
          centres: s.facts.centres ?? [],
          sizes: sizesToBuild(s.recipe.sizes),
        })),
        ...(bridge >= SHEETS_FROM
          ? { drawings: drawings.map(({ of, plan }) => ({ of, plan })) }
          : first && { drawing: { of: first.of, plan: first.plan } }),
      });
      const parts = samples.map((s) => {
        const r = results.find((x) => x.key === s.key);
        return {
          name: s.name,
          problems: r?.facts ? buildDifferences(s.facts, r.facts) : [r?.error || t('notRun')],
          notes: r?.notes ?? [],
        };
      });
      // Every size of these drawings can be made, so whatever there is to say of one is a fault.
      const drawn = drawings.map(({ of, key }) => {
        const r = results.find((x) => x.key === key);
        const name = SAMPLE_DESIGNS.find((s) => s.key === of)?.name ?? of;
        const problems = r?.error ? [r.error] : (r?.notes ?? [t('notRun')]);
        return { name: t('drawing', { name }), problems, notes: [] };
      });
      return [...parts, ...drawn, ...(bridge >= FILES_FROM ? [await tryFiles()] : [])];
    },
  });
  const log = useMutation({
    mutationFn: async () => {
      const { text } = await askSolidWorks('log', {});
      await navigator.clipboard.writeText(text);
      setCopied(true);
    },
  });
  const wrong = run.data?.filter((r) => r.problems.length > 0).length ?? 0;
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="justify-self-start"
        onClick={() => setOpen(true)}
      >
        {t('button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t('text', { count: samples.length })}
          </DialogDescription>
          {run.data && (
            <>
              <p className="text-sm font-semibold">
                {wrong === 0
                  ? t('allRight', { count: run.data.length })
                  : t('someWrong', { count: wrong })}
              </p>
              <ul className="grid gap-2">
                {run.data.map((r) => (
                  <li key={r.name} className="well grid gap-1 p-3 text-sm">
                    <span className="flex items-center gap-2 font-medium">
                      {r.problems.length === 0 ? (
                        <Check className="size-4 text-good-foreground" aria-label={t('right')} />
                      ) : (
                        <X className="size-4 text-bad-foreground" aria-label={t('wrong')} />
                      )}
                      {r.name}
                    </span>
                    {r.problems.map((p) => (
                      <span key={p} className="text-xs text-bad-foreground">
                        {p}
                      </span>
                    ))}
                    {r.notes.map((note) => (
                      <span key={note} className="text-xs text-muted-foreground">
                        {note}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            </>
          )}
          <ProblemMessage error={run.error ?? log.error} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={run.isPending} onClick={() => run.mutate()}>
              {run.isPending ? t('running') : t('run')}
            </Button>
            <Button variant="ghost" disabled={log.isPending} onClick={() => log.mutate()}>
              {copied ? t('copied') : t('copyLog')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
