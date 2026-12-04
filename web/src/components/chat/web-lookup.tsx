'use client';

import { documentHref, type ActionDetail, type WebRef } from '@coal/shared';
import { ArrowUpRight, ChevronRight, Globe, Search } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Pill } from '@/components/status-badge';
import { cn } from '@/lib/utils';

export const isWebAddress = (url: string) => /^https?:\/\//i.test(url);

/**
 * A page on the public web: it opens in a new tab and is told nothing about COAL (no referrer). Only
 * addresses the web assistant's tools returned get here, and only web addresses are links.
 */
export function WebLink({
  href,
  className,
  label,
  children,
}: {
  href: string;
  className?: string;
  label?: string;
  children: ReactNode;
}) {
  if (!isWebAddress(href)) return <span className={className}>{children}</span>;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      referrerPolicy="no-referrer"
      className={className}
      aria-label={label}
    >
      {children}
    </a>
  );
}

/**
 * A look on the web, under the reply (docs/workstation-and-ai.md#looking-things-up-on-the-web):
 * exactly what left COAL, what the web assistant searched for, and the pages it used.
 */
export function WebLookupView({ lookup }: { lookup: WebRef }) {
  const t = useTranslations('workstation.web');
  return (
    <details className="group/web well text-[13px]">
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl p-3 transition-colors duration-200 outline-none select-none hover:bg-accent/70 focus-visible:ring-[3px] focus-visible:ring-ring/30">
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-[10px] bg-info text-primary"
        >
          <Globe className="size-4" />
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex flex-wrap items-center gap-2 font-semibold">
            {t('heading')}
            {lookup.status !== 'done' && (
              <Pill tone={lookup.status === 'failed' ? 'bad' : 'waiting'}>
                {t(`status.${lookup.status}`)}
              </Pill>
            )}
          </span>
          <span className="truncate text-muted-foreground">{lookup.question}</span>
        </span>
        <span className="hidden shrink-0 text-xs text-muted-foreground sm:inline">
          {t('summary', { searches: lookup.searches.length, pages: lookup.pages.length })}
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-[rotate] duration-200 group-open/web:rotate-90"
        />
      </summary>
      <div className="grid gap-4 border-t px-3.5 py-3.5">
        <section className="grid gap-1.5">
          <h4 className="group-label">{t('sent')}</h4>
          <p className="text-xs text-muted-foreground">{t('sentNote')}</p>
          <div className="inlay grid gap-1 p-3">
            <p className="font-medium">{lookup.question}</p>
            {lookup.lookFor.length > 0 && (
              <ul className="grid list-disc gap-0.5 pl-4 text-muted-foreground marker:text-primary/60">
                {lookup.lookFor.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            )}
            {lookup.sites.length > 0 && (
              <p className="text-muted-foreground">
                {t('sites', { sites: lookup.sites.join(', ') })}
              </p>
            )}
          </div>
        </section>
        <section className="grid gap-1.5">
          <h4 className="group-label">{t('searches')}</h4>
          {lookup.searches.length === 0 ? (
            <p className="text-muted-foreground">{t('noSearches')}</p>
          ) : (
            <ul className="flex flex-wrap gap-1.5">
              {lookup.searches.map((search) => (
                <li
                  key={search}
                  className="inline-flex items-center gap-1.5 rounded-full bg-card py-1 pr-3 pl-2 text-xs shadow-[0_0_0_1px_var(--border)]"
                >
                  <Search aria-hidden className="size-3 text-muted-foreground" />
                  {search}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="grid gap-1.5">
          <h4 className="group-label">{t('pages')}</h4>
          {lookup.pages.length === 0 ? (
            <p className="text-muted-foreground">{t('noPages')}</p>
          ) : (
            <ul className="grid gap-1.5">
              {lookup.pages.map((page) => (
                <li key={page.url}>
                  <WebLink
                    href={page.url}
                    className="group/page inlay flex items-center gap-3 p-2.5 transition-shadow duration-200 outline-none hover:shadow-[0_0_0_1px_rgb(14_26_43/0.16),0_4px_12px_-6px_rgb(14_26_43/0.2)] focus-visible:ring-[3px] focus-visible:ring-ring/30"
                  >
                    {/* The first letter of the site, as its picture. */}
                    <span
                      aria-hidden
                      className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-background font-heading text-xs font-bold text-muted-foreground uppercase"
                    >
                      {(page.site || page.title).replace(/^www\./, '').charAt(0)}
                    </span>
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate font-medium">{page.title}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {[page.site, page.date, page.read ? t('readInFull') : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </span>
                    <ArrowUpRight
                      aria-hidden
                      className="size-3.5 shrink-0 text-primary opacity-0 transition-opacity duration-200 group-hover/page:opacity-100 group-focus-visible/page:opacity-100"
                    />
                  </WebLink>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </details>
  );
}

type FillDetail = Extract<ActionDetail, { kind: 'fill' }>;

/** What a card that fills a form will put into it: each part, the words it has now, and exactly what goes in. */
export function FillDetailView({ detail }: { detail: FillDetail }) {
  const t = useTranslations('workstation.card.fill');
  return (
    <div className="well grid gap-3 p-3.5">
      <p className="text-xs text-muted-foreground">
        <Link
          href={documentHref(detail.projectId, detail.documentId)}
          className="font-medium text-foreground underline-offset-2 hover:underline"
        >
          {detail.number} · {detail.title}
        </Link>{' '}
        {t('version', { version: detail.versionNo })}
      </p>
      <ol className="grid gap-3">
        {detail.fills.map((fill, i) => (
          <li key={i} className="grid gap-1">
            <span className="text-xs font-medium text-muted-foreground">
              {fill.where.startsWith('table')
                ? t('partAt', { where: fill.where })
                : fill.where
                  ? t('inText')
                  : t('part', { part: fill.part })}
            </span>
            {fill.was && fill.mode === 'replace' && (
              <p className="text-xs text-muted-foreground line-through">{fill.was}</p>
            )}
            <p
              className={cn(
                'rounded-lg border border-transparent bg-card px-2.5 py-1.5 whitespace-pre-line shadow-[0_0_0_1px_var(--border)]',
                fill.mode !== 'replace' && 'border-dashed border-input shadow-none',
              )}
            >
              {fill.text}
            </p>
            {fill.mode !== 'replace' && (
              <span className="text-xs text-muted-foreground">{t(`mode.${fill.mode}`)}</span>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
