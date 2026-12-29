'use client';

import {
  SHEET_ARROW,
  sheetMarks,
  type DrawingLines,
  type DrawingPlan,
  type SheetMark,
  type SheetPoint,
} from '@coal/shared';
import { useId } from 'react';

const THICK = 0.4;
const THIN = 0.15;
const BORDER = 5;

const place = (n: number) => n.toFixed(2);

/** The views' own lines are in the part's millimetres, from its own middle point. */
function viewsOf(plan: DrawingPlan, lines: DrawingLines) {
  const k = plan.scale[0] / plan.scale[1];
  return plan.views.map((view, i) => {
    const along = (way: number[]) => view.middle.reduce((sum, c, n) => sum + c * way[n]!, 0);
    const [right, up] = [along(view.right), along(view.up)];
    const path = (points: SheetPoint[]) =>
      points
        .map(
          ([a, b], n) =>
            `${n === 0 ? 'M' : 'L'}${place(view.at[0] + (a - right) * k)} ${place(plan.sheet.height - view.at[1] - (b - up) * k)}`,
        )
        .join('');
    const drawn = lines[i];
    return {
      key: view.key,
      lines: (drawn?.lines ?? []).map(path).join(''),
      hatched: (drawn?.hatched ?? []).map((face) => face.map((loop) => `${path(loop)}Z`).join('')),
    };
  });
}

function Mark({ mark, height }: { mark: SheetMark; height: number }) {
  if (mark.kind === 'text') {
    const [x, y] = [mark.at[0], height - mark.at[1]];
    return (
      <text
        textAnchor="middle"
        fill="currentColor"
        transform={`translate(${place(x)} ${place(y)})${mark.turned ? ' rotate(-90)' : ''} translate(0 -0.9)`}
      >
        {mark.text}
      </text>
    );
  }
  if (mark.kind === 'arrow') {
    const { tip, way } = mark;
    const corner = (back: number, aside: number) =>
      `${place(tip[0] - way[0] * back - way[1] * aside)},${place(height - tip[1] + way[1] * back - way[0] * aside)}`;
    return (
      <polygon
        points={[corner(0, 0), corner(SHEET_ARROW, 0.6), corner(SHEET_ARROW, -0.6)].join(' ')}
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

/** COAL's own picture of a drawing, before SolidWorks makes it (docs/drawings.md). */
export function DrawingSheet({
  plan,
  lines,
  title,
  className,
}: {
  plan: DrawingPlan;
  lines: DrawingLines;
  title: string;
  className?: string;
}) {
  const hatch = useId();
  const { width, height } = plan.sheet;
  return (
    <svg
      role="img"
      aria-label={title}
      viewBox={`0 0 ${width} ${height}`}
      fontSize={4}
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
      <rect
        x={BORDER}
        y={BORDER}
        width={width - 2 * BORDER}
        height={height - 2 * BORDER}
        fill="none"
        className="stroke-border"
        strokeWidth={0.3}
      />
      {viewsOf(plan, lines).map((view) => (
        <g key={view.key}>
          {view.hatched.map((face, i) => (
            <path key={i} d={face} fill={`url(#${hatch})`} fillRule="evenodd" />
          ))}
          <path
            d={view.lines}
            fill="none"
            stroke="currentColor"
            strokeWidth={THICK}
            strokeLinecap="round"
          />
        </g>
      ))}
      {sheetMarks(plan).map((mark, i) => (
        <Mark key={i} mark={mark} height={height} />
      ))}
    </svg>
  );
}
