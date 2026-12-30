'use client';

import {
  fieldsOn,
  followsScale,
  linesIn,
  marksOfSize,
  SHEET_TEXT,
  sheetMarks,
  textBox,
  textOf,
  textWidth,
  type DrawingPlan,
  type DrawingSize,
  type SeenView,
  type SheetForm,
  type SheetMark,
  type SheetPoint,
} from '@coal/shared';
import { useId } from 'react';
import { cn } from '@/lib/utils';

const THICK = 0.4;
const THIN = 0.15;
/** SolidWorks tells how high the figures are; a font's own size is that much more. */
const FONT = 1.38;

const place = (n: number) => n.toFixed(2);

/** The views' own lines are in the part's millimetres, from its own middle point. */
function viewsOf(plan: DrawingPlan, seen: readonly SeenView[]) {
  return plan.views.map((view) => {
    const [n, of] = view.scale ?? plan.scale;
    const k = n / of;
    const along = (way: number[]) => view.middle.reduce((sum, c, i) => sum + c * way[i]!, 0);
    const [right, up] = [along(view.right), along(view.up)];
    const path = (points: SheetPoint[]) =>
      points
        .map(
          ([a, b], i) =>
            `${i === 0 ? 'M' : 'L'}${place(view.at[0] + (a - right) * k)} ${place(plan.sheet.height - view.at[1] - (b - up) * k)}`,
        )
        .join('');
    const { lines, hatched } = linesIn(view, seen);
    return {
      key: view.key,
      thin: !!view.shaded,
      lines: lines.map(path).join(''),
      hatched: hatched.map((face) => face.map((loop) => `${path(loop)}Z`).join('')),
    };
  });
}

function Mark({ mark, height }: { mark: SheetMark; height: number }) {
  if (mark.kind === 'text') {
    const { at, text, stack, tail, turned, high } = mark;
    const k = high / SHEET_TEXT;
    const [main, beside] = [
      textWidth(text) * k,
      stack ? (1.3 + Math.max(...stack.map(textWidth))) * k : 0,
    ];
    const left = -(main + beside + textWidth(tail ?? '') * k) / 2;
    /** As wide as in SolidWorks, whatever font the page has: that is the room it was given. */
    const wide = (words: string) =>
      ({ textLength: place(textWidth(words) * k), lengthAdjust: 'spacingAndGlyphs' }) as const;
    return (
      <g
        fill="currentColor"
        fontSize={high * FONT}
        transform={`translate(${place(at[0])} ${place(height - at[1])})${turned ? ' rotate(-90)' : ''} translate(0 ${place(-0.9 * k)})`}
      >
        {stack || tail ? (
          <>
            <text x={left} {...wide(text)}>
              {text}
            </text>
            {stack?.map((line, i) => (
              <text
                key={i}
                x={left + main + 1.3 * k}
                y={i === 0 ? -(SHEET_TEXT + 0.6) * k : 0}
                {...wide(line)}
              >
                {line}
              </text>
            ))}
            {tail && (
              <text x={left + main + beside} {...wide(tail)}>
                {tail}
              </text>
            )}
          </>
        ) : (
          <text x={left} {...wide(text)}>
            {text}
          </text>
        )}
      </g>
    );
  }
  if (mark.kind === 'arrow') {
    const { tip, way, long } = mark;
    const corner = (back: number, aside: number) =>
      `${place(tip[0] - way[0] * back - way[1] * aside)},${place(height - tip[1] + way[1] * back - way[0] * aside)}`;
    const half = long * 0.17;
    return (
      <polygon
        points={[corner(0, 0), corner(long, half), corner(long, -half)].join(' ')}
        fill="currentColor"
      />
    );
  }
  return (
    <line
      x1={mark.from[0]}
      y1={height - mark.from[1]}
      x2={mark.to[0]}
      y2={height - mark.to[1]}
      stroke="currentColor"
      strokeWidth={mark.kind === 'line' && mark.thick ? THICK : THIN}
      {...(mark.kind === 'middle' && { strokeDasharray: '6 1.2 1.2 1.2' })}
    />
  );
}

/** What is printed on the company's sheet, and what COAL writes in its title block. */
function Printed({ form, plan }: { form: SheetForm; plan: DrawingPlan }) {
  const { height } = form;
  const filled = fieldsOn(form).flatMap(({ into, box }) => {
    const own = plan.sheet.fill.find((f) => JSON.stringify(f.into) === JSON.stringify(into));
    return own ? [{ text: own.text, box, into }] : [];
  });
  // A note that is written over shows what is written, not what stood there.
  const gone = new Set(filled.flatMap(({ into }) => ('note' in into ? [into.note] : [])));
  const thin = THIN * 1.5;
  /** Words stand in their box as on the sheet: a line of it is higher than its letters. */
  const inBox = ([, low, , high]: SheetForm['words'][number]['box'], rows = 1, i = 0) => {
    const row = (high - low) / rows;
    return { y: height - high + row * (i + 0.85), fontSize: Math.min(row, 4) };
  };
  return (
    <>
      <g className="stroke-muted-foreground/60" strokeWidth={thin}>
        {form.lines.map(([a, b, c, d], i) => (
          <line key={i} x1={a} y1={height - b} x2={c} y2={height - d} />
        ))}
      </g>
      <g className="fill-muted-foreground">
        {form.words
          .filter((w) => !gone.has(w.id))
          .map(({ id, text, linked, box }) => {
            // SolidWorks writes the scale itself where a sheet asks for it.
            const says = followsScale(linked) ? plan.scale.join(':') : text;
            return says.split('\n').map((row, i, rows) => (
              <text
                key={`${id} ${i}`}
                x={box[0]}
                {...inBox(box, rows.length, i)}
                // As wide as it is printed, so that what stands beside it stands clear of it.
                {...(rows.length === 1 &&
                  row.length > 2 &&
                  says === text && {
                    textLength: place(box[2] - box[0]),
                    lengthAdjust: 'spacingAndGlyphs',
                  })}
              >
                {row}
              </text>
            ));
          })}
      </g>
      <g fill="currentColor" fontWeight={600}>
        {filled.map(({ text, box, into }) => (
          <text
            key={`${text} ${box[0]} ${box[1]}`}
            x={box[0]}
            {...('at' in into ? { y: height - box[1], fontSize: into.high * FONT } : inBox(box))}
          >
            {text}
          </text>
        ))}
      </g>
    </>
  );
}

/** COAL's own picture of a drawing, before SolidWorks makes it (docs/drawings.md). */
export function DrawingSheet({
  plan,
  seen,
  form,
  title,
  className,
  onSize,
}: {
  plan: DrawingPlan;
  /** The part from each side, as its reading gives it. */
  seen: readonly SeenView[];
  /** The company's sheet it is on; none on a plain one. */
  form?: SheetForm | null;
  title: string;
  className?: string;
  /** Makes each size a button. */
  onSize?: (size: DrawingSize) => void;
}) {
  const hatch = useId();
  const { width, height } = plan.sheet;
  const own = new Set(plan.sizes.map((s) => s.key));
  return (
    <svg
      role={onSize ? 'group' : 'img'}
      aria-label={title}
      viewBox={`0 0 ${width} ${height}`}
      className={className}
    >
      <defs>
        <pattern
          id={hatch}
          width={2.2}
          height={2.2}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1={0} y1={0} x2={0} y2={2.2} stroke="currentColor" strokeWidth={THIN * 2} />
        </pattern>
      </defs>
      {form ? (
        <Printed form={form} plan={plan} />
      ) : (
        <rect
          x={5}
          y={5}
          width={width - 10}
          height={height - 10}
          fill="none"
          className="stroke-border"
          strokeWidth={0.3}
        />
      )}
      {viewsOf(plan, seen).map((view) => (
        <g key={view.key}>
          {view.hatched.map((face, i) => (
            <path key={i} d={face} fill={`url(#${hatch})`} fillRule="evenodd" />
          ))}
          <path
            d={view.lines}
            fill="none"
            stroke="currentColor"
            strokeWidth={view.thin ? THICK / 2 : THICK}
            strokeLinecap="round"
          />
        </g>
      ))}
      {sheetMarks(plan)
        .filter((mark) => !own.has(mark.of))
        .map((mark, i) => (
          <Mark key={i} mark={mark} height={height} />
        ))}
      {plan.sizes.map((size) => {
        const marks = marksOfSize(plan, size);
        const drawn = marks.map((mark, i) => <Mark key={i} mark={mark} height={height} />);
        if (!onSize) return <g key={size.key}>{drawn}</g>;
        const text = marks.find((m) => m.kind === 'text')!;
        const [a, b, c, d] = textBox(text);
        const press = () => onSize(size);
        return (
          <g
            key={size.key}
            role="button"
            tabIndex={0}
            aria-label={textOf(size)}
            onClick={press}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' && e.key !== ' ') return;
              e.preventDefault();
              press();
            }}
            className={cn(
              'cursor-pointer outline-none hover:text-info-foreground focus-visible:text-info-foreground',
              '[&>rect]:hover:fill-info [&>rect]:focus-visible:fill-info',
            )}
          >
            {/* The whole text can be pressed, and a little round it: it is small on the screen. */}
            <rect
              x={a - 1.5}
              y={height - d - 1.5}
              width={c - a + 3}
              height={d - b + 3}
              rx={1.5}
              fill="transparent"
            />
            {drawn}
          </g>
        );
      })}
    </svg>
  );
}
