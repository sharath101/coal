'use client';

import {
  drawingOf,
  DRAWS_FROM,
  forOlderAddIn,
  isCrowded,
  lostMarks,
  PLAIN_SHEET,
  sheetFrom,
  SHEETS_FROM,
  textOf,
  type BridgeProgress,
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
import { DrawingSheet } from '@/components/design/drawing-sheet';
import { SizeDialog, SizesDialog, withMark } from '@/components/design/drawing-size-dialog';
import { TitleDialog } from '@/components/design/drawing-title-dialog';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { selectClass } from '@/components/ui/select-class';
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

/** What is being done and how far it is, or only that it goes on, where nobody can say how far. */
function Working({ text, at }: { text: string; at?: { done: number; of: number } | null }) {
  const share = at && at.of > 0 ? Math.min(1, at.done / at.of) : null;
  return (
    <div className="grid gap-2" role="status">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Loader2 className="size-4 shrink-0 animate-spin text-primary" aria-hidden />
        {text}
      </p>
      <span className="relative block h-1.5 overflow-hidden rounded-full bg-muted">
        <span
          className={cn(
            'absolute inset-y-0 left-0 rounded-full bg-primary',
            share === null ? 'w-1/2 animate-slide' : 'transition-[width] duration-300',
          )}
          style={share === null ? undefined : { width: `${share * 100}%` }}
        />
      </span>
    </div>
  );
}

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
    if (gap.what === 'overall') return t('overall', { along: gap.along });
    if (gap.what === 'threads' || gap.what === 'cuts') return t(gap.what);
    if (gap.what === 'threadEnd') return t('threadEnd', { name: gap.name });
    return t(gap.what, { count: gap.count });
  };
}

/**
 * Whether every size is on it, or what the designer still has to add. `left`: what this add-in can't
 * draw. `asBuilt`: it was worked out without the open part, so nothing is said of what is new on that.
 */
function Said({
  plan,
  notes,
  left,
  asBuilt,
}: {
  plan: DrawingPlan;
  notes: DrawingNotes;
  left: readonly DrawingSize[];
  asBuilt: boolean;
}) {
  const t = useTranslations('panel.drawing');
  const words = useGapWords();
  const lost = lostMarks(plan, notes.marks);
  return (
    <div className="grid gap-1 text-sm">
      {plan.proven ? (
        left.length === 0 && (
          <p className={asBuilt ? 'font-semibold' : 'text-good-foreground'}>
            {t(asBuilt ? 'provenAsBuilt' : 'proven')}
          </p>
        )
      ) : plan.gaps.length === 0 ? (
        <p className="font-semibold">{t('unsure')}</p>
      ) : (
        <>
          <p className="font-semibold">{t('toAdd')}</p>
          <ul className="list-disc pl-5">
            {plan.gaps.map((gap) => (
              <li key={words(gap)}>{words(gap)}</li>
            ))}
          </ul>
        </>
      )}
      {lost.length > 0 && (
        <p className="text-bad-foreground">
          {t('lost', {
            count: lost.length,
            sizes: lost.map((m) => textOf({ ...m, count: 1 })).join(', '),
          })}
        </p>
      )}
      {left.length > 0 && (
        <p className="text-bad-foreground">
          {t('leftOut', { count: left.length, sizes: left.map(textOf).join(', ') })}
        </p>
      )}
      {isCrowded(plan) && <p className="text-muted-foreground">{t('crowded')}</p>}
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
  const solidworks = useSolidWorks();
  const canMake = solidworks.bridge >= DRAWS_FROM;
  /** It draws on a plain sheet only, and knows no tolerances. */
  const isOlder = canMake && solidworks.bridge < SHEETS_FROM;
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [box, setBox] = useState<'title' | 'sizes' | null>(null);
  const [size, setSize] = useState<DrawingSize | null>(null);
  const [at, setAt] = useState<BridgeProgress | null>(null);

  const part = usePartReading(design);
  const sheet = useSheet(design, picked);
  const { own, title } = useTitle(design);
  const { notes, say, error: notKept } = useDrawingNotes(design);
  const make = useMakeDrawing(design, setAt);

  const { reading } = part;
  const marks = isOlder ? null : notes.marks;
  const plan = useMemo(
    () =>
      open && reading
        ? drawingOf(reading.shape, {
            seen: reading.seen,
            threads: reading.threads,
            marks: marks ?? [],
            sheet: sheet.form ? sheetFrom(sheet.form, title) : PLAIN_SHEET,
          })
        : null,
    [open, reading, marks, sheet.form, title],
  );

  if (!design.can.write || (!canMake && !design.part)) return null;
  const left = plan && isOlder ? forOlderAddIn(plan).left : [];
  // What is chosen in SolidWorks is kept with the design; the sheet shown is part of it from then on.
  const keep = (change: Partial<DrawingNotes>) =>
    say({ ...(sheet.isReal && { sheet: sheet.name }), ...change });
  const onSheet = (name: string | null) => {
    if (!sheet.isReal) return setPicked(name);
    sheet.remember(name);
    keep({ sheet: name });
  };
  const making = make.isPending
    ? at
      ? t(`doing.${at.doing}`, { n: Math.min(at.done + 1, at.of), of: at.of })
      : t('making')
    : null;
  const inBackground = making ?? (part.busy ? t('buttonReading') : null);
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setOpen(true);
          if (!make.isPending) part.look();
        }}
      >
        {inBackground && !open && <Loader2 className="animate-spin" aria-hidden />}
        {!open && inBackground ? inBackground : t(make.data ? 'buttonSee' : 'button')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-4xl">
          <DialogTitle className="text-xl font-bold">{t('title')}</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            {t(
              part.busy
                ? 'textReading'
                : canMake
                  ? 'text'
                  : solidworks.ready
                    ? 'textOlder'
                    : 'textElsewhere',
            )}
          </DialogDescription>
          {part.busy && <Working text={t(`reading.${part.step}`)} />}
          {plan && reading && (
            <>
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
                </p>
              )}
              {reading.asBuilt && <p className="well p-3 text-sm font-medium">{t('asBuilt')}</p>}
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
              />
              {making && <Working text={making} at={at} />}
              {making && <p className="text-sm text-muted-foreground">{t('leaveIt')}</p>}
              {make.data && !making && (
                <div className="well grid gap-1 p-3 text-sm">
                  <p className="font-semibold">
                    {t('made', {
                      sizes: make.data.sizes,
                      of: plan.sizes.length - left.length,
                    })}
                  </p>
                  {make.data.notes.map((note) => (
                    <p key={note}>{note}</p>
                  ))}
                  <p className="text-muted-foreground">{t('after')}</p>
                </div>
              )}
              {canMake && !making && (
                <Button
                  variant={make.data ? 'outline' : 'default'}
                  disabled={sheet.busy}
                  onClick={() => {
                    setAt(null);
                    make.mutate(plan);
                  }}
                >
                  {t(make.data ? 'again' : 'make')}
                </Button>
              )}
              {!canMake && solidworks.ready && (
                <p className="text-sm text-bad-foreground">{t('needsNewer')}</p>
              )}
            </>
          )}
          <ProblemMessage error={part.error ?? make.error ?? sheet.error ?? notKept} />
          {part.error && !part.busy && (
            <Button variant="outline" onClick={part.look}>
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
      {open && size && (
        <SizeDialog
          key={size.key}
          size={size}
          onSay={(mark) => keep({ marks: withMark(notes.marks, size, mark) })}
          onClose={() => setSize(null)}
        />
      )}
    </>
  );
}
