'use client';

import {
  FileText,
  Globe,
  Layers,
  PenLine,
  Search,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

/**
 * What the assistant is doing, by the tool it used (P146). Each kind has its own picture and its
 * own movement while it is under way, so a person can tell a look at COAL's records from a look
 * on the web without reading the line.
 */
export type ActivityKind = 'web' | 'search' | 'read' | 'write' | 'look';

const KINDS: Record<string, ActivityKind> = {
  ask_web: 'web',
  search: 'search',
  find_person: 'search',
  research: 'search',
  read_research: 'read',
  read_document: 'read',
  read_source: 'read',
  read_attachment: 'read',
  read_picture: 'read',
  read_sample: 'read',
  read_form: 'read',
  compare_versions: 'read',
  active_template: 'read',
  propose: 'write',
  revise_card: 'write',
  prepare_template: 'write',
  start_draft: 'write',
  save_draft: 'write',
  start_form: 'write',
  fill_form: 'write',
  create_my_task: 'write',
  preview_project: 'write',
};

/** A tool this page has not heard of is a look at COAL's records. */
export const kindOf = (tool: string): ActivityKind => KINDS[tool] ?? 'look';

const ICONS: Record<ActivityKind, LucideIcon> = {
  web: Globe,
  search: Search,
  read: FileText,
  write: PenLine,
  look: Layers,
};

/** How each picture moves while its step is under way. */
const MOVES: Record<ActivityKind, string> = {
  web: 'animate-breathe',
  search: 'animate-sweep',
  read: 'animate-breathe',
  write: 'animate-write',
  look: 'animate-breathe',
};

type State = 'start' | 'done' | 'error';

export interface LiveStep {
  id: string;
  tool: string;
  label: string;
  state: State;
}

/**
 * The assistant's mark beside each of its replies. While a reply is being made a light runs
 * round its edge and the star twinkles: the first sign that it is working.
 */
export function AssistantMark({ active = false }: { active?: boolean }) {
  return (
    <span
      aria-hidden
      className="relative mt-0.5 flex size-8 shrink-0 overflow-hidden rounded-[10px] bg-info p-[2px]"
    >
      {active && (
        <span className="absolute -inset-full animate-orbit bg-[conic-gradient(from_0deg,transparent_0_50%,var(--primary)_88%,transparent_100%)]" />
      )}
      <span className="relative flex size-full items-center justify-center rounded-[8px] bg-info text-primary">
        <Sparkles className={cn('size-4', active && 'animate-twinkle')} />
      </span>
    </span>
  );
}

/** Three dots that rise in turn, after the words that say what is going on. */
function Dots() {
  return (
    <span aria-hidden className="inline-flex translate-y-[3px] gap-[3px]">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="size-1 animate-dot rounded-full bg-primary"
          style={{ animationDelay: `${i * 160}ms` }}
        />
      ))}
    </span>
  );
}

/** The few short words a chip carries for a tool; a tool with none keeps the server's line. */
function useStepName() {
  const t = useTranslations('workstation.activity.tools');
  return (step: { tool: string; label: string }) =>
    t.has(step.tool as never) ? t(step.tool as never) : step.label;
}

interface Chip {
  key: string;
  kind: ActivityKind;
  name: string;
  count: number;
  state: State;
  /** The server's own lines, shown when the pointer rests on the chip. */
  lines: string[];
}

/** One chip for each place the assistant looked: the same place twice is one chip with a count. */
function chipsOf(steps: Omit<LiveStep, 'id'>[], nameOf: ReturnType<typeof useStepName>): Chip[] {
  const chips = new Map<string, Chip>();
  for (const step of steps) {
    const kind = kindOf(step.tool);
    const name = nameOf(step);
    const key = `${kind}:${name}`;
    const chip = chips.get(key);
    if (!chip) {
      chips.set(key, { key, kind, name, count: 1, state: step.state, lines: [step.label] });
      continue;
    }
    chip.count += 1;
    chip.lines.push(step.label);
    // Still running if any of them is; wrong only if none is running and one failed.
    if (step.state === 'start' || (step.state === 'error' && chip.state !== 'start')) {
      chip.state = step.state;
    }
  }
  return [...chips.values()];
}

/**
 * The places the assistant looked, as a row of chips. A chip arrives as its step starts: tinted,
 * its picture moving and a light passing over it. When the step is done it settles to grey.
 */
function StepChips({ steps }: { steps: Omit<LiveStep, 'id'>[] }) {
  const t = useTranslations('workstation.activity');
  const nameOf = useStepName();
  const chips = chipsOf(steps, nameOf);
  return (
    <ul className="flex flex-wrap gap-1.5">
      {chips.map((chip) => {
        const Icon = chip.state === 'error' ? X : ICONS[chip.kind];
        const running = chip.state === 'start';
        return (
          <li
            key={chip.key}
            title={chip.lines.join('\n')}
            className={cn(
              'relative inline-flex min-h-7 animate-pop items-center gap-1.5 overflow-hidden rounded-[14px] py-1 pr-2.5 pl-1 text-xs font-medium transition-colors duration-500',
              running && 'bg-info text-info-foreground',
              chip.state === 'done' && 'bg-background text-foreground/80',
              chip.state === 'error' && 'bg-bad text-bad-foreground',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'flex size-5 shrink-0 items-center justify-center rounded-full transition-colors duration-500',
                running && 'bg-primary text-primary-foreground',
                chip.state === 'done' && 'bg-info text-primary',
                chip.state === 'error' && 'bg-card',
              )}
            >
              <Icon className={cn('size-3', running && MOVES[chip.kind])} />
            </span>
            {chip.name}
            {chip.count > 1 && (
              <span className="text-muted-foreground">{t('times', { count: chip.count })}</span>
            )}
            {running && (
              <span
                aria-hidden
                className="pointer-events-none absolute inset-y-0 left-0 w-1/2 animate-slide bg-[linear-gradient(100deg,transparent,rgb(255_255_255/0.7),transparent)]"
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** What the words beside the mark say, from what is running now. */
function phaseOf(steps: LiveStep[]) {
  const running = steps.findLast((s) => s.state === 'start');
  if (!running) return steps.length > 0 ? 'writing' : 'thinking';
  if (running.tool === 'research') return 'research';
  const kind = kindOf(running.tool);
  return kind === 'web'
    ? 'web'
    : kind === 'read'
      ? 'reading'
      : kind === 'write'
        ? 'preparing'
        : 'looking';
}

/**
 * A reply as it is being made, before its words arrive: a line that says what the assistant is
 * doing now, the places it has looked as chips, and pale lines where the answer will be. A look
 * on the web has a box of its own, with a bar that keeps moving, because it takes longest and is
 * the one thing that leaves COAL. Once the words come, only the chips stay above them.
 */
export function LiveActivity({ steps, writing }: { steps: LiveStep[]; writing: boolean }) {
  const t = useTranslations('workstation.activity');
  const tWeb = useTranslations('workstation.web');
  const phase = phaseOf(steps);
  const onWeb = steps.filter((s) => s.state === 'start' && kindOf(s.tool) === 'web');
  const waiting = !writing && phase !== 'web';
  if (writing && steps.length === 0) return null;
  return (
    <div className="grid gap-3">
      {waiting && (
        <p className="flex h-8 items-center gap-2 text-[15px] font-medium" role="status">
          <span key={phase} className="text-shimmer animate-rise">
            {t(`phase.${phase}`)}
          </span>
          <Dots />
        </p>
      )}
      {steps.length > 0 && (
        <div className={cn(!waiting && 'pt-1')}>
          <StepChips steps={steps} />
        </div>
      )}
      {onWeb.map((step) => (
        <div key={step.id} className="grid animate-rise gap-3 rounded-2xl bg-info/60 p-3.5">
          <div className="flex items-start gap-3">
            <span
              aria-hidden
              className="relative flex size-7 shrink-0 items-center justify-center rounded-[9px] bg-info text-primary"
            >
              {/* A ring that spreads from the globe, and a dot that circles it. */}
              <span className="absolute inset-0 animate-halo rounded-[9px] bg-primary/40" />
              <span className="absolute -inset-1 animate-orbit">
                <span className="absolute top-0 left-1/2 size-1.5 -translate-x-1/2 rounded-full bg-primary" />
              </span>
              <Globe className="relative size-3.5" />
            </span>
            <div className="grid min-w-0 flex-1 gap-0.5">
              <span className="text-[13px] font-semibold text-info-foreground">
                {tWeb('looking')}
              </span>
              <span className="text-shimmer text-[13px] leading-5">{step.label}</span>
            </div>
          </div>
          <span aria-hidden className="block h-1 overflow-hidden rounded-full bg-primary/15">
            <span className="block h-full w-1/3 animate-slide rounded-full bg-primary" />
          </span>
        </div>
      ))}
      {waiting && (
        <div aria-hidden className="grid gap-2.5 pt-1">
          <span className="skeleton-line h-3 w-[92%]" />
          <span className="skeleton-line h-3 w-[78%]" style={{ animationDelay: '120ms' }} />
          <span className="skeleton-line h-3 w-[54%]" style={{ animationDelay: '240ms' }} />
        </div>
      )}
    </div>
  );
}

/** What a finished reply looked through: the same chips, at rest, over its words. */
export function ActivityLines({
  items,
}: {
  items: { tool: string; label: string; ok: boolean }[];
}) {
  const t = useTranslations('workstation.activity');
  if (items.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
      <span className="text-xs font-medium text-muted-foreground">{t('through')}</span>
      <StepChips
        steps={items.map((item) => ({
          tool: item.tool,
          label: item.label,
          state: item.ok ? 'done' : 'error',
        }))}
      />
    </div>
  );
}

/**
 * Every step of a reply in the order it happened, each with its picture and the server's own
 * line: the full account, beside the sources.
 */
export function StepList({ items }: { items: { tool: string; label: string; ok: boolean }[] }) {
  return (
    <ul className="grid text-[13px] text-muted-foreground">
      {items.map((item, i) => {
        const kind = kindOf(item.tool);
        const Icon = item.ok ? ICONS[kind] : X;
        const last = i === items.length - 1;
        return (
          <li key={i} className={cn('relative flex items-start gap-2.5', !last && 'pb-2.5')}>
            {!last && (
              <span aria-hidden className="absolute top-6 bottom-0 left-[11.5px] w-px bg-input" />
            )}
            <span
              aria-hidden
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-full bg-card shadow-[0_0_0_1px_var(--border)]',
                kind === 'web' && 'text-primary',
                !item.ok && 'bg-bad text-bad-foreground shadow-none',
              )}
            >
              <Icon className="size-3" />
            </span>
            <span className={cn('min-w-0 pt-0.5 leading-5', !item.ok && 'text-bad-foreground')}>
              {item.label}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
