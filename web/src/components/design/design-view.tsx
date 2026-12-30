'use client';

import type { Design } from '@coal/shared';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Conversation, type Asked } from '@/components/chat/conversation';
import { BriefDialog } from '@/components/design/brief-dialog';
import { BuildButton, ProposalView } from '@/components/design/proposal-view';
import { VersionPanel } from '@/components/design/version-panel';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useDesign, useDesignChat, useRefreshDesign } from '@/lib/designs';
import { askSolidWorks, useSolidWorks } from '@/lib/solidworks';
import { useWide } from '@/lib/use-wide';
import { cn } from '@/lib/utils';

/** The last proposal in one line above the message box, so what was proposed is one press away. */
function LastProposal({
  design,
  onShow,
  onAsk,
}: {
  design: Design;
  onShow?: (() => void) | undefined;
  onAsk: (text: string) => void;
}) {
  const t = useTranslations('panel');
  const { proposal } = design;
  if (!proposal) return null;
  return (
    <div className="mx-4 mb-2 grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl bg-info p-3 text-sm">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate font-semibold">{proposal.title}</p>
        {proposal.kind === 'part' && onShow && (
          <Button size="sm" variant="outline" onClick={onShow}>
            {t('look')}
          </Button>
        )}
      </div>
      <BuildButton key={proposal.number} design={design} proposal={proposal} onAsk={onAsk} />
    </div>
  );
}

function Assistant({
  design,
  onShow,
  ask,
  onAsk,
}: {
  design: Design;
  /** Left out where the part is beside the chat already. */
  onShow?: (() => void) | undefined;
  /** What a button beside the chat asks for. */
  ask: Asked | null;
  onAsk: (text: string) => void;
}) {
  const chat = useDesignChat(design.id);
  const refresh = useRefreshDesign(design);
  const solidworks = useSolidWorks();
  const [made, setMade] = useState<string | null>(null);
  if (chat.isPending) return null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Conversation
        chatId={made ?? chat.data?.id ?? null}
        pin={{ ...(design.projectId && { projectId: design.projectId }), designId: design.id }}
        onClearPin={() => undefined}
        onChatCreated={setMade}
        selectedMessageId={null}
        onSelectMessage={() => undefined}
        onShowSources={() => undefined}
        ask={ask}
        above={<LastProposal design={design} onShow={onShow} onAsk={onAsk} />}
        onReplied={() => void refresh()}
        bridge={solidworks.told}
        {...(solidworks.ready && {
          // What is open and selected goes with each message, so "a hole here" means something.
          openPart: async () => (await askSolidWorks('openPart', {})).part ?? undefined,
        })}
      />
    </div>
  );
}

/**
 * One design: talk about it, look at the part, and its saved versions. In SolidWorks' narrow panel
 * they are three tabs; where there is room, the assistant stays on the left and the part or the
 * versions are beside it.
 */
export function DesignView({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useTranslations('panel');
  const design = useDesign(id);
  const wide = useWide();
  const [picked, setPicked] = useState('assistant');
  const [ask, setAsk] = useState<Asked | null>(null);
  const { data } = design;
  // Asked for from the part: the answer is written in the chat, so that is what comes into view.
  const onAsk = (text: string) => {
    setAsk((last) => ({ n: (last?.n ?? 0) + 1, text }));
    setPicked('assistant');
  };
  // Beside the chat there is always something to look at: the part, until the versions are picked.
  const tab = wide && picked === 'assistant' ? 'part' : picked;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center gap-2 px-3 pt-3">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={t('back')}
          title={t('back')}
          onClick={onBack}
        >
          <ArrowLeft aria-hidden />
        </Button>
        <h1 className="min-w-0 flex-1 truncate font-bold">{data?.name}</h1>
        {data && <BriefDialog design={data} />}
      </header>
      {design.error && (
        <div className="p-4">
          <ProblemMessage error={design.error} />
        </div>
      )}
      {data && (
        <Tabs
          value={tab}
          onValueChange={setPicked}
          className={cn(
            'flex min-h-0 flex-1 flex-col',
            wide && 'grid grid-cols-2 grid-rows-[auto_minmax(0,1fr)] gap-x-3 p-3',
          )}
        >
          <TabsList className={cn('m-3 mb-0 self-start', wide && 'col-start-2 justify-self-start')}>
            {!wide && <TabsTrigger value="assistant">{t('tabs.assistant')}</TabsTrigger>}
            <TabsTrigger value="part">{t('tabs.part')}</TabsTrigger>
            <TabsTrigger value="versions">{t('tabs.versions')}</TabsTrigger>
          </TabsList>
          {/* Kept in the page while another tab is looked at, so a reply goes on being written. */}
          <section
            aria-label={t('tabs.assistant')}
            className={cn(
              'flex min-h-0 flex-1 flex-col',
              !wide && tab !== 'assistant' && 'hidden',
              wide &&
                'col-start-1 row-span-2 row-start-1 overflow-hidden rounded-card bg-card shadow-card',
            )}
          >
            <Assistant
              design={data}
              onShow={wide ? undefined : () => setPicked('part')}
              ask={ask}
              onAsk={onAsk}
            />
          </section>
          {tab !== 'assistant' && (
            <section
              aria-label={t(tab === 'versions' ? 'tabs.versions' : 'tabs.part')}
              className={cn('min-h-0 flex-1 overflow-y-auto', wide && 'col-start-2 row-start-2')}
            >
              {tab === 'versions' ? (
                <VersionPanel design={data} />
              ) : (
                <ProposalView key={data.part?.number ?? 0} design={data} onAsk={onAsk} />
              )}
            </section>
          )}
        </Tabs>
      )}
    </div>
  );
}
