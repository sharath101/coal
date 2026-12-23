'use client';

import type { Chat } from '@coal/shared';
import { MessageSquare, MessageSquarePlus, Plus, Smartphone } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { flatten, useChats, useProjects, useTasks } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { workstationHref, type Pin } from '@/lib/workstation';

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid min-w-0 grid-cols-1 gap-2">
      <h2 className="px-2.5 group-label">{title}</h2>
      {children}
    </section>
  );
}

function ChatLink({ chat, active }: { chat: Chat; active: boolean }) {
  const t = useTranslations('workstation');
  const phone = chat.channel === 'whatsapp';
  const Icon = phone ? Smartphone : MessageSquare;
  return (
    <li>
      <Link
        href={`/workstation?chat=${chat.id}`}
        {...(phone && { title: t('fromWhatsApp') })}
        aria-current={active ? 'page' : undefined}
        className={cn(
          'group flex items-center gap-2 rounded-[10px] px-2.5 py-2 text-sm transition-[background-color,box-shadow] duration-200 outline-none hover:bg-foreground/[0.06] focus-visible:ring-[3px] focus-visible:ring-ring/30',
          active && 'bg-card font-semibold shadow-pill hover:bg-card',
        )}
      >
        <Icon
          aria-hidden
          className={cn(
            'size-3.5 shrink-0 transition-colors duration-200',
            active ? 'text-primary' : 'text-muted-foreground/70 group-hover:text-foreground',
          )}
        />
        <span className="truncate">{chat.title || t('untitled')}</span>
      </Link>
    </li>
  );
}

/**
 * The left-hand pane: my tasks (each opens a chat about it), a space for each project with its
 * chats, and general chats (docs/workstation-and-ai.md#the-workstation).
 */
export function ChatList({ activeId }: { activeId: string | null }) {
  const t = useTranslations('workstation');
  const chats = useChats().data ?? [];
  const tasks = flatten(useTasks('mine', 'active').data?.pages).slice(0, 6);
  const projects = flatten(useProjects('').data?.pages);
  const known = new Set(projects.map((p) => p.id));
  const byProject = new Map<string, Chat[]>();
  const general: Chat[] = [];
  for (const chat of chats) {
    const id = chat.context.projectId;
    // A project that isn't among those listed here keeps its chats with the general ones.
    if (id && known.has(id)) byProject.set(id, [...(byProject.get(id) ?? []), chat]);
    else general.push(chat);
  }
  // Projects with chats first, then the rest, a few of them.
  const shown = [
    ...projects.filter((p) => byProject.has(p.id)),
    ...projects.filter((p) => !byProject.has(p.id)).slice(0, 4),
  ];

  return (
    <div className="grid min-w-0 grid-cols-1 content-start gap-6">
      <Button asChild className="w-full">
        <Link href="/workstation">
          <MessageSquarePlus aria-hidden />
          {t('newChat')}
        </Link>
      </Button>

      <Section title={t('myTasks')}>
        {tasks.length === 0 ? (
          <p className="px-2.5 text-sm text-muted-foreground">{t('noTasks')}</p>
        ) : (
          <ul className="grid grid-cols-1 gap-0.5">
            {tasks.map((task) => (
              <li key={task.id}>
                <Link
                  href={workstationHref({
                    taskId: task.id,
                    ...(task.subject?.type === 'project' && { projectId: task.subject.id }),
                  } satisfies Pin)}
                  title={t('askAboutTask')}
                  className="group flex items-center gap-2.5 rounded-[10px] px-2.5 py-2 text-sm transition-colors duration-200 outline-none hover:bg-foreground/[0.06] focus-visible:ring-[3px] focus-visible:ring-ring/30"
                >
                  <span
                    aria-hidden
                    className="size-1.5 shrink-0 rounded-full bg-muted-foreground/50 transition-colors duration-200 group-hover:bg-primary"
                  />
                  <span className="truncate">{task.title}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <Link
          href="/tasks"
          className="px-2.5 text-xs font-medium text-muted-foreground underline-offset-4 transition-colors duration-200 hover:text-primary hover:underline"
        >
          {t('allTasks')}
        </Link>
      </Section>

      <Section title={t('projects')}>
        {shown.length === 0 ? (
          <p className="px-2.5 text-sm text-muted-foreground">{t('noProjects')}</p>
        ) : (
          <ul className="grid grid-cols-1 gap-3">
            {shown.map((p) => (
              <li key={p.id} className="grid min-w-0 grid-cols-1 gap-0.5">
                <div className="flex items-center justify-between gap-1 pr-1 pl-2.5">
                  <Link
                    href={`/projects/${p.id}`}
                    className="min-w-0 flex-1 truncate text-sm font-semibold underline-offset-4 transition-colors duration-200 hover:text-primary hover:underline"
                    title={`${p.code} · ${p.name}`}
                  >
                    {p.code} · {p.name}
                  </Link>
                  <Button asChild size="icon-xs" variant="ghost" className="shrink-0">
                    <Link
                      href={workstationHref({ projectId: p.id })}
                      aria-label={t('newChatAbout', { code: p.code })}
                      title={t('newChatAbout', { code: p.code })}
                    >
                      <Plus aria-hidden />
                    </Link>
                  </Button>
                </div>
                <ul className="grid grid-cols-1 gap-0.5">
                  {(byProject.get(p.id) ?? []).map((c) => (
                    <ChatLink key={c.id} chat={c} active={c.id === activeId} />
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        )}
        <Link
          href="/projects"
          className="px-2.5 text-xs font-medium text-muted-foreground underline-offset-4 transition-colors duration-200 hover:text-primary hover:underline"
        >
          {t('allProjects')}
        </Link>
      </Section>

      <Section title={t('generalChats')}>
        {general.length === 0 ? (
          <p className="px-2.5 text-sm text-muted-foreground">{t('noChats')}</p>
        ) : (
          <ul className="grid grid-cols-1 gap-0.5">
            {general.map((c) => (
              <ChatLink key={c.id} chat={c} active={c.id === activeId} />
            ))}
          </ul>
        )}
      </Section>
    </div>
  );
}
