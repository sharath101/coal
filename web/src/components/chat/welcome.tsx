'use client';

import {
  ArrowUpRight,
  Clock3,
  ListChecks,
  PenLine,
  Search,
  ShieldCheck,
  Sparkles,
  type LucideIcon,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';

/** A picture for each suggestion, in the order the suggestions come. */
const GENERAL: LucideIcon[] = [ListChecks, Clock3, PenLine];
const ABOUT_SOMETHING: LucideIcon[] = [Search, Clock3];

/**
 * What a new chat shows before anything is said (P145): the assistant's mark, a welcome by name,
 * a few questions to start from (each one sends itself on a click), and the promise the assistant
 * keeps. A chat opened about something asks what the person wants to know about it.
 */
export function Welcome({
  name,
  pinned,
  examples,
  onAsk,
}: {
  name: string;
  /** The chat is about a task, a document, a step, a project or a widget. */
  pinned: boolean;
  examples: string[];
  onAsk: (example: string) => void;
}) {
  const t = useTranslations('workstation.welcome');
  const icons = pinned ? ABOUT_SOMETHING : GENERAL;
  return (
    <div className="m-auto grid w-full max-w-2xl justify-items-center gap-9 py-8 text-center">
      <div className="grid justify-items-center gap-4">
        <span
          aria-hidden
          className="relative flex size-14 animate-pop items-center justify-center rounded-[18px] bg-primary text-primary-foreground shadow-button"
        >
          <span className="absolute inset-0 animate-halo rounded-[18px] bg-primary/50" />
          <Sparkles className="relative size-6" />
        </span>
        <h2 className="page-title animate-rise">
          {pinned ? t('titlePinned') : t('title', { name })}
        </h2>
        <p className="max-w-md animate-rise text-[15px] text-muted-foreground">{t('text')}</p>
      </div>

      <div className="grid w-full gap-3">
        <p className="group-label">{t('try')}</p>
        <ul className={cn('grid gap-3', examples.length > 2 ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
          {examples.map((example, i) => {
            const Icon = icons[i] ?? Sparkles;
            return (
              <li
                key={example}
                className="animate-rise"
                // Each card arrives a moment after the one before it.
                style={{ animationDelay: `${90 + i * 70}ms` }}
              >
                <button
                  type="button"
                  onClick={() => onAsk(example)}
                  className="group flex h-full w-full cursor-pointer flex-col items-start gap-3 rounded-2xl bg-background p-4 text-left transition-[background-color,box-shadow,translate] duration-300 ease-out-soft outline-none hover:-translate-y-0.5 hover:bg-card hover:shadow-card-hover focus-visible:ring-[3px] focus-visible:ring-ring/30 active:translate-y-0"
                >
                  <span className="flex w-full items-center justify-between">
                    <span className="flex size-9 items-center justify-center rounded-[11px] bg-card text-primary shadow-[0_0_0_1px_rgb(14_26_43/0.06)] transition-colors duration-300 group-hover:bg-info">
                      <Icon aria-hidden className="size-[18px]" />
                    </span>
                    <ArrowUpRight
                      aria-hidden
                      className="size-4 -translate-x-1 translate-y-1 text-primary opacity-0 transition-[opacity,translate] duration-300 ease-out-soft group-hover:translate-x-0 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-x-0 group-focus-visible:translate-y-0 group-focus-visible:opacity-100"
                    />
                  </span>
                  <span className="text-sm leading-snug font-semibold">{example}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      <p className="flex items-center gap-2 text-left text-[13px] text-muted-foreground">
        <ShieldCheck aria-hidden className="size-4 shrink-0 text-good-foreground" />
        {t('promise')}
      </p>
    </div>
  );
}

/** The assistant's mark beside each of its replies. */
export function AssistantMark() {
  return (
    <span
      aria-hidden
      className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-info text-primary"
    >
      <Sparkles className="size-4" />
    </span>
  );
}

/** Three dots that rise in turn while the assistant is working. */
export function WorkingDots() {
  return (
    <span aria-hidden className="inline-flex items-center gap-1">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="size-1.5 animate-dot rounded-full bg-primary"
          style={{ animationDelay: `${i * 160}ms` }}
        />
      ))}
    </span>
  );
}
