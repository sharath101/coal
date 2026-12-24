'use client';

import { RESEARCH_LIMITS, createChat, startResearch } from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Telescope } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { CertaintyPill, RESEARCH_TONE } from '@/components/research/report';
import { Pill } from '@/components/status-badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { queryKeys, useMe, useResearchRuns } from '@/lib/queries';
import { canResearch } from '@/lib/roles';

/**
 * Research (docs/research.md): the same question box as the Workstation's Research switch, and what
 * the person asked before. A question starts a chat, where the answer comes and can be asked about.
 */
export default function ResearchPage() {
  const t = useTranslations('research');
  const me = useMe();
  const runs = useResearchRuns();
  const items = runs.data ?? [];
  const mayAsk = !!me.data?.features.research && canResearch(me.data.role.key);

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-8 px-4 pt-8 pb-16 sm:px-8">
      <div className="grid gap-1">
        <h1 className="page-title">{t('title')}</h1>
        <p className="mt-1.5 max-w-2xl text-[15px] text-muted-foreground">{t('intro')}</p>
      </div>

      {mayAsk && <AskBox />}

      <section className="grid gap-3">
        <h2 className="section-title">{t('mineTitle')}</h2>
        <ProblemMessage error={runs.error} />
        {runs.isPending && <p className="text-sm text-muted-foreground">{t('loading')}</p>}
        {runs.isSuccess && items.length === 0 && <p className="empty-note">{t('none')}</p>}
        <ul className="grid gap-3">
          {items.map((run) => (
            <li key={run.id}>
              <Link href={`/research/${run.id}`} className="surface-link grid gap-1.5 p-5 text-sm">
                <span className="text-[15px] leading-snug font-semibold">{run.question}</span>
                <span className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  {run.verdict && run.certainty ? (
                    <>
                      <span className="font-medium text-foreground">{run.verdict}</span>
                      <CertaintyPill certainty={run.certainty} />
                    </>
                  ) : (
                    <Pill tone={RESEARCH_TONE[run.status]}>{t(`status.${run.status}`)}</Pill>
                  )}
                  <span className="text-xs">{formatDateTime(run.createdAt)}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

const EXAMPLES = ['one', 'two', 'three'] as const;

function AskBox() {
  const t = useTranslations('research');
  const tExamples = useTranslations('workstation.researchExamples');
  const id = useId();
  const router = useRouter();
  const queryClient = useQueryClient();
  const [question, setQuestion] = useState('');
  const ask = useMutation({
    mutationFn: async () => {
      const chat = await api(createChat, { body: { context: {} } });
      await api(startResearch, { body: { chatId: chat.id, question: question.trim() } });
      return chat.id;
    },
    onSuccess: (chatId) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.research });
      void queryClient.invalidateQueries({ queryKey: queryKeys.chats });
      router.push(`/workstation?chat=${chatId}`);
    },
  });
  // It stays busy until the page has moved to the chat.
  const busy = ask.isPending || ask.isSuccess;
  return (
    <form
      className="surface grid gap-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (question.trim().length >= 3 && !busy) ask.mutate();
      }}
    >
      <Label htmlFor={id} className="sr-only">
        {t('askLabel')}
      </Label>
      <Textarea
        id={id}
        value={question}
        rows={2}
        maxLength={RESEARCH_LIMITS.question}
        placeholder={t('askPlaceholder')}
        className="text-[15px]"
        onChange={(e) => setQuestion(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
      />
      <ProblemMessage error={ask.error} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={question.trim().length < 3 || busy}>
          {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Telescope aria-hidden />}
          {busy ? t('asking') : t('ask')}
        </Button>
        <p className="min-w-60 flex-1 text-xs text-muted-foreground">{t('askNote')}</p>
      </div>
      {!question && (
        <div className="grid gap-2">
          <p className="group-label">{t('examplesTitle')}</p>
          <ul className="flex flex-wrap gap-2">
            {EXAMPLES.map((key) => (
              <li key={key}>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-auto min-h-8 py-1.5 text-left whitespace-normal"
                  onClick={() => setQuestion(tExamples(key))}
                >
                  {tExamples(key)}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </form>
  );
}
