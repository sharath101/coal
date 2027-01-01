'use client';

import {
  allPieces,
  bridgeFor,
  CUTS_FROM,
  DRAWS_FROM,
  FILES_FROM,
  forOlderAddIn,
  givePieces,
  partToBuild,
  SAMPLE_DESIGNS,
  sampleDrawings,
  SELF_TEST_DRAWING,
  selfTestDrawing,
  selfTestFaults,
  SHEETS_FROM,
  solveDesign,
  THREAD_WAYS,
  threadsCut,
  triedIn,
  type BridgeProgress,
} from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { Check, Loader2, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useDoing, Working } from '@/components/design/working';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useRemembered } from '@/lib/remembered';
import { askSolidWorks, AT_ONCE, useSolidWorks } from '@/lib/solidworks';

/** The test as it goes, or how it ended. It takes minutes, in which the box is closed and a design looked at. */
interface SelfTest {
  busy?: true;
  at?: BridgeProgress;
  results?: { name: string; problems: string[]; notes: string[] }[];
  /** The folder on this computer that has the log and what was kept of the parts. */
  kept?: string | null;
  /** Esc stopped it: the results are those it had by then. */
  stopped?: true;
  error?: unknown;
  /** What came of copying the log. It holds until the test gets further: then the log has more in it. */
  log?: { error?: unknown };
}

/**
 * Builds COAL's made-up sample parts in this SolidWorks and holds each to COAL's own build
 * (docs/solidworks.md#working-over-anydesk): one click says whether a new add-in, or a new
 * SolidWorks, can be trusted. The add-in's log is one click away when it can't.
 */
export function SelfTestDialog() {
  const t = useTranslations('panel.test');
  const tBuild = useTranslations('panel.build');
  const [open, setOpen] = useState(false);
  const [test, remember] = useRemembered<SelfTest>('self-test', {});
  const { busy, at } = test;
  const doing = useDoing();
  const { bridge, busy: isAtWork } = useSolidWorks();
  // An older add-in is tried on what it knows. Worked out only when the box is opened.
  const samples = useMemo(
    () =>
      (open ? SAMPLE_DESIGNS : []).flatMap((s) => {
        const solved = solveDesign(s.recipe);
        return solved.ok && bridgeFor(solved.steps) <= bridge
          ? [{ ...s, solid: solved.steps }]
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
      .catch((error: unknown) => [error instanceof Error && error.message ? error.message : t('faults.notMade')]); // prettier-ignore
    return { name: t('files'), problems, notes: [] };
  };
  const run = useMutation({
    ...AT_ONCE,
    mutationFn: async (): Promise<SelfTest> => {
      remember(() => ({ busy: true }));
      const [first] = drawings;
      const answer = await askSolidWorks(
        'selfTest',
        {
          progress: true,
          ways: THREAD_WAYS,
          parts: samples.map(({ key, name, recipe, solid, facts, everyWay, changes }) => ({
            key,
            name,
            ...partToBuild({ ...recipe, solid, facts }, bridge),
            ...(everyWay && { everyWay }),
            ...(changes && { changes }),
          })),
          ...(bridge >= SHEETS_FROM
            ? { drawings: drawings.map(({ of, plan }) => ({ of, plan })) }
            : first && { drawing: { of: first.of, plan: first.plan } }),
        },
        (progress) => remember(() => ({ busy: true, at: progress })),
      );
      const { results, kept = null, stopped } = answer;
      const parts = triedIn(samples, answer).map((s) => {
        const r = results.find((x) => x.key === s.key);
        const isOnlyMarked = bridge < CUTS_FROM && threadsCut(s.facts).length > 0;
        return {
          name: s.name,
          problems: selfTestFaults(s, r, bridge).map(({ say, ...what }) =>
            t(`faults.${say}`, what),
          ),
          notes: [...(r?.notes ?? []), ...(isOnlyMarked ? [t('onlyMarked')] : [])],
        };
      });
      // Every size of these drawings can be made, so whatever there is to say of one is a fault.
      const drawn = triedIn(drawings, answer).map(({ of, key }) => {
        const r = results.find((x) => x.key === key);
        const name = SAMPLE_DESIGNS.find((s) => s.key === of)?.name ?? of;
        const problems = r?.error ? [r.error] : (r?.notes ?? [t('faults.notMade')]);
        return { name: t('drawing', { name }), problems, notes: [] };
      });
      const files = bridge >= FILES_FROM && !stopped ? [await tryFiles()] : [];
      return { results: [...parts, ...drawn, ...files], kept, ...(stopped && { stopped }) };
    },
    onSuccess: (done) => remember(() => done),
    onError: (error) => remember(() => ({ error })),
  });
  const log = useMutation({
    ...AT_ONCE,
    mutationFn: async () => {
      const { text } = await askSolidWorks('log', {});
      await navigator.clipboard.writeText(text);
    },
    onSettled: (_, error) => remember((was) => ({ ...was, log: { error } })),
  });
  const wrong = test.results?.filter((r) => r.problems.length > 0).length ?? 0;
  // Nobody stops it without a reason, such as a thread that took too long.
  const isToSend = wrong > 0 || !!test.stopped;
  const isCutting = !!at && bridge >= CUTS_FROM && threadsCut(samples[at.done]?.facts ?? {}).length > 0; // prettier-ignore
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="justify-self-start"
        onClick={() => {
          // Another part can have been built since the log was copied.
          remember(({ log: _, ...was }) => was);
          setOpen(true);
        }}
      >
        {busy && !open && <Loader2 className="animate-spin" aria-hidden />}
        {t(busy && !open ? 'running' : 'button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t('text', { count: samples.length })}
          </DialogDescription>
          {busy && (
            <>
              <Working
                text={at ? `${doing(at)}${isCutting ? ` ${t('cutting')}` : ''}` : t('running')}
                at={at}
              />
              <p className="text-sm text-muted-foreground">
                {t(bridge >= CUTS_FROM ? 'leaveItOrStop' : 'leaveIt')}
              </p>
            </>
          )}
          {test.results && (
            <>
              <p className="text-sm font-semibold">
                {test.stopped
                  ? t('stopped', { count: test.results.length, wrong })
                  : wrong === 0
                    ? t('allRight', { count: test.results.length })
                    : t('someWrong', { count: wrong })}
              </p>
              {test.kept ? (
                <p className="text-sm wrap-anywhere">
                  {t(isToSend ? 'sendFolder' : 'kept', { folder: test.kept })}
                </p>
              ) : (
                isToSend && <p className="text-sm">{t('sendLog')}</p>
              )}
              <ul className="grid gap-2">
                {test.results.map((r) => (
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
                      <span key={p} className="text-xs text-bad-foreground first-letter:uppercase">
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
          {isAtWork && !busy && <p className="text-sm">{tBuild('busy')}</p>}
          {/* While it is at one long step SolidWorks can't even give that. */}
          {log.isPending && <p className="text-sm">{t('logWaits')}</p>}
          <ProblemMessage error={test.error ?? test.log?.error} />
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || isAtWork} onClick={() => run.mutate()}>
              {t(busy ? 'running' : 'run')}
            </Button>
            <Button variant="ghost" disabled={log.isPending} onClick={() => log.mutate()}>
              {t(test.log && !test.log.error ? 'copied' : 'copyLog')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
