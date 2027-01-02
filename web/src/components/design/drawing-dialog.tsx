'use client';

import {
  ApiError,
  canForgetMarks,
  CUTS_FROM,
  drawingOf,
  DRAWS_FROM,
  forOlderAddIn,
  isCrowded,
  isOffPaper,
  lostMarks,
  PLAIN_SHEET,
  sheetFrom,
  SHEETS_FROM,
  textOf,
  withMark,
  withoutLost,
  type Design,
  type DrawingGap,
  type DrawingNotes,
  type DrawingPlan,
  type DrawingSize,
  type SheetForm,
} from '@coal/shared';
import { Loader2, ZoomIn, ZoomOut } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { DoubtOfPart } from '@/components/design/built-lines';
import { DrawingSheet } from '@/components/design/drawing-sheet';
import { SizeDialog, SizesDialog } from '@/components/design/drawing-size-dialog';
import { TitleDialog } from '@/components/design/drawing-title-dialog';
import { useDoing, Working } from '@/components/design/working';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/components/ui/select-class';
import { useWhichPart } from '@/lib/building';
import {
  useDrawingNotes,
  useMakeDrawing,
  usePartReading,
  useSheet,
  useTitle,
  type PartReading,
} from '@/lib/drawings';
import { useSolidWorks } from '@/lib/solidworks';
import { cn } from '@/lib/utils';

/** What is said where the page itself can't work a drawing out: the same as where the server can't. */
const NOT_DRAWN = new ApiError({
  type: 'about:blank',
  title: 'The drawing could not be worked out',
  status: 500,
  code: 'DRAWING_FAILED',
});

/** The sheet, whole or close up: its texts are small in SolidWorks' narrow panel. */
function Sheet({
  plan,
  reading,
  form,
  onSize,
}: {
  plan: DrawingPlan;
  reading: PartReading;
  form: SheetForm | null;
  onSize?: ((size: DrawingSize) => void) | undefined;
}) {
  const t = useTranslations('panel.drawing');
  const [close, setClose] = useState(false);
  const Zoom = close ? ZoomOut : ZoomIn;
  const { width, height } = plan.sheet;
  return (
    <div className="well relative p-2">
      {/* As wide as there is room for, and never so high that it doesn't fit on the screen whole. */}
      <div
        className="inlay mx-auto overflow-auto"
        style={{
          aspectRatio: `${width} / ${height}`,
          maxWidth: `calc(62vh * ${width / height})`,
        }}
      >
        <DrawingSheet
          plan={plan}
          seen={reading.seen}
          form={form}
          title={t('picture', { n: plan.scale[0], of: plan.scale[1] })}
          className={cn('block', close ? 'w-[250%]' : 'w-full')}
          {...(onSize && { onSize })}
        />
      </div>
      <Button
        size="icon-sm"
        variant="outline"
        className="absolute top-4 right-4"
        aria-label={t(close ? 'whole' : 'closer')}
        title={t(close ? 'whole' : 'closer')}
        onClick={() => setClose((was) => !was)}
      >
        <Zoom aria-hidden />
      </Button>
    </div>
  );
}

function useGapWords() {
  const t = useTranslations('panel.drawing.gaps');
  return (gap: DrawingGap): string => {
    if (gap.what === 'hole') return t('hole', { count: gap.count, diameter: gap.diameter });
    if (gap.what === 'angled')
      return t(gap.isBody ? 'angledBody' : 'angled', { count: gap.count, diameter: gap.diameter });
    if (gap.what === 'overall')
      return t('overall', { along: gap.along, size: gap.size.toFixed(2) });
    if (gap.what === 'threads' || gap.what === 'cuts' || gap.what === 'open') return t(gap.what);
    if (gap.what === 'threadForm')
      return t(gap.noCore ? 'threadCore' : 'threadForm', { name: gap.name });
    if (gap.what === 'thread' || gap.what === 'threadEnd') return t(gap.what, { name: gap.name });
    return t(gap.what, { count: gap.count });
  };
}

/**
 * Whether every size is on it, or what the designer still has to add. `left`: what this add-in can't
 * draw. `asBuilt`: it was worked out without the open part, so what is new on that is not on it. `onSeen`: they have
 * seen which of their marks are lost, and those are forgotten.
 */
function Said({
  plan,
  notes,
  left,
  asBuilt,
  onSeen,
}: {
  plan: DrawingPlan;
  notes: DrawingNotes;
  left: readonly DrawingSize[];
  asBuilt: boolean;
  onSeen?: (() => void) | undefined;
}) {
  const t = useTranslations('panel.drawing');
  const words = useGapWords();
  const lost = lostMarks(plan, notes.marks);
  // That the part is no solid is none of the drawing's sizes: it is mended on the part.
  const open = plan.gaps.find((gap) => gap.what === 'open');
  const toAdd = plan.gaps.filter((gap) => gap !== open);
  return (
    <div className="grid gap-1 text-sm">
      {open && <p className="font-semibold text-bad-foreground">{words(open)}</p>}
      {plan.proven
        ? left.length === 0 && <p className="text-good-foreground">{t('proven')}</p>
        : plan.gaps.length === 0 && <p className="font-semibold">{t('unsure')}</p>}
      {toAdd.length > 0 && (
        <>
          <p className="font-semibold">{t('toAdd')}</p>
          <ul className="list-disc pl-5">
            {toAdd.map((gap) => (
              <li key={words(gap)}>{words(gap)}</li>
            ))}
          </ul>
        </>
      )}
      {lost.length > 0 && (
        <>
          <p className="text-bad-foreground">
            {t('lost', {
              count: lost.length,
              sizes: lost.map((m) => textOf({ ...m, count: 1 })).join(', '),
            })}
          </p>
          {onSeen && (
            <Button size="sm" variant="outline" className="justify-self-start" onClick={onSeen}>
              {t('lostSeen', { count: lost.length })}
            </Button>
          )}
        </>
      )}
      {left.length > 0 && (
        <p className="text-bad-foreground">
          {t('leftOut', { count: left.length, sizes: left.map(textOf).join(', ') })}
        </p>
      )}
      {isOffPaper(plan) ? (
        <p className="text-bad-foreground">{t('offPaper')}</p>
      ) : (
        isCrowded(plan) && <p className="text-muted-foreground">{t('crowded')}</p>
      )}
      {asBuilt && <p>{t('asBuilt')}</p>}
    </div>
  );
}

/** Which sheet it is drawn on, what its title block says, and what is said of its sizes. */
function Choices({
  sheet,
  onSheet,
  onTitle,
  onSizes,
}: {
  sheet: ReturnType<typeof useSheet>;
  onSheet: (name: string | null) => void;
  onTitle: () => void;
  onSizes?: (() => void) | undefined;
}) {
  const t = useTranslations('panel.drawing');
  return (
    <div className="flex flex-wrap items-end gap-2">
      {sheet.names.length > 0 && (
        <div className="grid w-full gap-1.5 sm:w-auto sm:flex-1">
          <Label htmlFor="drawing-sheet">{t('sheet')}</Label>
          <select
            id="drawing-sheet"
            className={selectClass}
            value={sheet.name ?? ''}
            onChange={(event) => onSheet(event.target.value || null)}
          >
            <option value="">{t('plain')}</option>
            {sheet.names.map((name) => (
              <option key={name} value={name}>
                {sheet.isReal ? name : t('example')}
              </option>
            ))}
          </select>
        </div>
      )}
      {sheet.form && (
        <Button variant="outline" className="flex-1 sm:flex-none" onClick={onTitle}>
          {t('titleBlock')}
        </Button>
      )}
      {onSizes && (
        <Button variant="outline" className="flex-1 sm:flex-none" onClick={onSizes}>
          {t('tolerances')}
        </Button>
      )}
    </div>
  );
}

/**
 * Make drawing: COAL reads the part open in SolidWorks, shows its 2D drawing, and one press makes it
 * there. Both go on while the box is closed, and the button says so. Outside SolidWorks it is the
 * drawing of the last part COAL built, to look at.
 */
export function DrawingButton({ design }: { design: Design }) {
  const t = useTranslations('panel.drawing');
  const tPanel = useTranslations('panel');
  const solidworks = useSolidWorks();
  const whichPart = useWhichPart(design);
  const canMake = solidworks.bridge >= DRAWS_FROM;
  /** It draws on a plain sheet only, and knows no tolerances. */
  const isOlder = canMake && solidworks.bridge < SHEETS_FROM;
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [box, setBox] = useState<'title' | 'sizes' | null>(null);
  const [size, setSize] = useState<DrawingSize | null>(null);
  const doing = useDoing();

  const part = usePartReading(design);
  const sheet = useSheet(design, picked);
  const { own, title } = useTitle(design);
  const { notes, say, error: notKept } = useDrawingNotes(design);

  const { reading } = part;
  // What is drawn is the part in front in SolidWorks. In a browser it is COAL's own.
  const doubt = reading?.from === undefined ? null : whichPart(reading.from).doubt;
  const { drawn, make } = useMakeDrawing(design, reading);
  const marks = isOlder ? null : notes.marks;
  /** Of a row of threaded holes a COAL there from before it cut threads tells the first one alone. */
  const isOneForAll = canMake && solidworks.bridge < CUTS_FROM && !reading?.asBuilt;
  const { plan, broken = null } = useMemo((): { plan: DrawingPlan | null; broken?: ApiError } => {
    if (!open || !reading) return { plan: null };
    try {
      const plan = drawingOf(reading.shape, {
        seen: reading.seen,
        threads: reading.threads,
        isOneForAll,
        missing: reading.missing,
        marks: marks ?? [],
        sheet: sheet.form ? sheetFrom(sheet.form, title) : PLAIN_SHEET,
      });
      return { plan };
    } catch (error) {
      // A part that COAL's rules for a drawing don't know. Without this the whole panel goes blank over it.
      console.error(error);
      return { plan: null, broken: NOT_DRAWN };
    }
  }, [open, reading, isOneForAll, marks, sheet.form, title]);

  if (!design.can.write || (!canMake && !design.part)) return null;
  const left = plan && isOlder ? forOlderAddIn(plan).left : [];
  // What is chosen in SolidWorks is kept with the design, and the sheet is part of it from then on.
  const keep = (change: Pick<Partial<DrawingNotes>, 'title' | 'marks'>) =>
    sheet.isReal ? say(change, sheet.kept) : say(change);
  const onSheet = (name: string | null) => {
    if (!sheet.isReal) return setPicked(name);
    sheet.remember(name);
    say({}, name);
  };
  const making = drawn?.busy ? (drawn.at ? doing(drawn.at) : t('making')) : null;
  /** SolidWorks is at something else, such as the part itself: the drawing comes when that is done. */
  const waits = solidworks.waiting
    ? tPanel('waiting')
    : solidworks.busy
      ? tPanel('build.busy')
      : null;
  const inBackground = making ?? (part.busy ? t('buttonReading') : null);
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
          if (!drawn?.busy) void part.look();
        }}
      >
        {inBackground && !open && <Loader2 className="animate-spin" aria-hidden />}
        {!open && inBackground ? inBackground : t(drawn?.done ? 'buttonSee' : 'button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl">
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t(
              part.busy
                ? waits
                  ? 'textNone'
                  : 'textReading'
                : (part.error || broken) && !plan
                  ? 'textNone'
                  : canMake
                    ? 'text'
                    : solidworks.ready
                      ? 'textOlder'
                      : 'textElsewhere',
            )}
          </DialogDescription>
          {part.busy && <Working text={waits ?? t(`reading.${part.step}`)} />}
          {plan && reading && (
            <>
              <DoubtOfPart doubt={doubt} />
              {!isOlder && (
                <Choices
                  sheet={sheet}
                  onSheet={onSheet}
                  onTitle={() => setBox('title')}
                  onSizes={() => setBox('sizes')}
                />
              )}
              {sheet.busy && <Working text={t('readingSheet')} />}
              {sheet.missing && (
                <p className="text-sm text-bad-foreground">
                  {t('sheetMissing', { name: sheet.missing })}
                  {sheet.names.length > 0 && ` ${t('sheetPick')}`}
                </p>
              )}
              <Sheet
                plan={plan}
                reading={reading}
                form={sheet.form}
                onSize={isOlder ? undefined : setSize}
              />
              <Said
                plan={plan}
                notes={marks ? notes : { ...notes, marks: [] }}
                left={left}
                asBuilt={!!reading.asBuilt}
                onSeen={
                  canForgetMarks(part.isOpenPart && !reading.asBuilt, doubt)
                    ? () => keep({ marks: withoutLost(plan, notes.marks) })
                    : undefined
                }
              />
              {making && <Working text={making} at={drawn?.at} />}
              {making && (
                <p className="text-sm text-muted-foreground">
                  {t(isOlder ? 'leaveIt' : 'leaveItOrStop')}
                </p>
              )}
              {drawn?.done && (
                <div className="well grid gap-1 p-3 text-sm">
                  <p className="font-semibold">
                    {t('made', {
                      sizes: drawn.done.sizes,
                      of: plan.sizes.length - left.length,
                    })}
                  </p>
                  {drawn.done.notes.map((note) => (
                    <p key={note}>{note}</p>
                  ))}
                  <p className="text-muted-foreground">{t('after')}</p>
                </div>
              )}
              {canMake && !making && (
                <Button
                  variant={drawn?.done ? 'outline' : 'default'}
                  disabled={sheet.busy}
                  onClick={() => void make(plan)}
                >
                  {t(drawn?.done ? 'again' : 'make')}
                </Button>
              )}
              {!canMake && solidworks.ready && (
                <p className="text-sm text-bad-foreground">{t('needsNewer')}</p>
              )}
            </>
          )}
          <ProblemMessage error={part.error ?? broken ?? drawn?.error ?? sheet.error ?? notKept} />
          {part.error && !part.busy && (
            <Button variant="outline" onClick={() => void part.look()}>
              {t('tryAgain')}
            </Button>
          )}
        </DialogContent>
      </Dialog>
      {open && box === 'title' && sheet.form && (
        <TitleDialog
          form={sheet.form}
          own={own}
          title={title}
          onSay={(typed) => keep({ title: typed })}
          onClose={() => setBox(null)}
        />
      )}
      {open && box === 'sizes' && plan && (
        <SizesDialog plan={plan} onPick={setSize} onClose={() => setBox(null)} />
      )}
      {open && size && plan && (
        <SizeDialog
          key={size.key}
          size={size}
          onSay={(mark) => keep({ marks: withMark(plan, notes.marks, size, mark) })}
          onClose={() => setSize(null)}
        />
      )}
    </>
  );
}
