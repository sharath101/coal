'use client';

import type { ChatMessage } from '@coal/shared';
import { BookOpenText, ExternalLink, Globe } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { WebLink } from '@/components/chat/web-lookup';

const TYPES = [
  'project',
  'task',
  'document',
  'deviation',
  'timeline',
  'template',
  'person',
  'widget',
  'sample',
  'attachment',
  'source',
] as const;
const isKnownType = (type: string): type is (typeof TYPES)[number] =>
  (TYPES as readonly string[]).includes(type);

/**
 * The right-hand pane: the records the selected reply rests on, with the passage each gave, and
 * what the assistant looked at (docs/workstation-and-ai.md#the-workstation).
 */
export function SourcesPane({
  message,
  preview,
}: {
  message: ChatMessage | undefined;
  /** A PDF to look at (a template's sample, or a draft), shown above the sources. */
  preview?: { title: string; node: ReactNode } | undefined;
}) {
  const t = useTranslations('workstation.sources');
  const citations = (message?.parts ?? []).flatMap((p) => (p.type === 'text' ? p.citations : []));
  const records = citations.filter((c) => c.type !== 'web');
  const fromWeb = citations.filter((c) => c.type === 'web');
  const looked = (message?.parts ?? []).flatMap((p) => (p.type === 'activity' ? p.items : []));

  if (!preview && (!message || (citations.length === 0 && looked.length === 0))) {
    return (
      <div className="m-auto grid max-w-52 justify-items-center gap-3 py-8 text-center">
        <span
          aria-hidden
          className="surface flex size-11 items-center justify-center text-muted-foreground"
        >
          <BookOpenText className="size-5" />
        </span>
        <p className="text-sm text-muted-foreground">{t('empty')}</p>
      </div>
    );
  }
  return (
    <div className="grid gap-5">
      {preview && (
        <section className="grid gap-2">
          <h3 className="group-label">{t('preview')}</h3>
          <p className="text-sm font-medium">{preview.title}</p>
          {preview.node}
        </section>
      )}
      <section className="grid gap-2">
        <h3 className="group-label">{t('title')}</h3>
        {records.length === 0 && fromWeb.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('none')}</p>
        ) : records.length > 0 ? (
          <ol className="grid gap-2">
            {records.map((c) => (
              <li
                key={c.ref}
                className="surface grid animate-rise gap-1 p-3.5 text-sm transition-shadow duration-300 ease-out-soft hover:shadow-card-hover"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="flex items-start gap-2">
                    <span className="mt-0.5 inline-flex size-[18px] shrink-0 items-center justify-center rounded-full bg-info text-[10px] font-semibold text-info-foreground">
                      {c.ref.slice(1)}
                    </span>
                    <span className="font-medium">{c.label}</span>
                  </span>
                  {c.link && (
                    <Link
                      href={c.link}
                      className="shrink-0 text-muted-foreground transition-colors duration-200 hover:text-primary"
                      aria-label={t('open', { label: c.label })}
                    >
                      <ExternalLink className="size-3.5" aria-hidden />
                    </Link>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">
                  {isKnownType(c.type) ? t(`types.${c.type}`) : c.type}
                </p>
                {c.passage && <p className="text-xs">{c.passage}</p>}
              </li>
            ))}
          </ol>
        ) : null}
      </section>
      {fromWeb.length > 0 && (
        <section className="grid gap-2">
          <h3 className="flex items-center gap-1.5 group-label">
            <Globe className="size-3.5" aria-hidden />
            {t('fromWeb')}
          </h3>
          <p className="text-xs text-muted-foreground">{t('fromWebNote')}</p>
          <ol className="grid gap-2">
            {fromWeb.map((c) => (
              <li
                key={c.ref}
                className="surface grid animate-rise gap-1 p-3.5 text-sm transition-shadow duration-300 ease-out-soft hover:shadow-card-hover"
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="flex items-start gap-2">
                    <span className="mt-0.5 inline-flex size-[18px] shrink-0 items-center justify-center rounded-full bg-info text-[10px] font-semibold text-info-foreground ring-1 ring-primary/40">
                      {c.ref.slice(1)}
                    </span>
                    <span className="font-medium">{c.label}</span>
                  </span>
                  <WebLink
                    href={c.link}
                    className="shrink-0 text-muted-foreground transition-colors duration-200 hover:text-primary"
                    label={t('openWeb', { label: c.label })}
                  >
                    <ExternalLink className="size-3.5" aria-hidden />
                  </WebLink>
                </div>
                {c.passage && <p className="text-xs text-muted-foreground">{c.passage}</p>}
              </li>
            ))}
          </ol>
        </section>
      )}
      {looked.length > 0 && (
        <section className="grid gap-2">
          <h3 className="group-label">{t('looked')}</h3>
          <ul className="grid gap-0.5 text-xs text-muted-foreground">
            {looked.map((item, i) => (
              <li key={i}>{item.label}</li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
