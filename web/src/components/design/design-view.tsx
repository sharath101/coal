'use client';

import type { Design } from '@coal/shared';
import { ArrowLeft } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Conversation } from '@/components/chat/conversation';
import { BriefDialog } from '@/components/design/brief-dialog';
import { BuildButton, ProposalView } from '@/components/design/proposal-view';
import { VersionPanel } from '@/components/design/version-panel';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useDesign, useRefreshDesign } from '@/lib/designs';
import { useChats } from '@/lib/queries';
import { askSolidWorks, useSolidWorks } from '@/lib/solidworks';

/** The last proposal in one line above the message box, so what was proposed is one press away. */
function LastProposal({ design, onShow }: { design: Design; onShow: () => void }) {
  const t = useTranslations('panel');
  const { proposal } = design;
  if (!proposal) return null;
  return (
    <div className="mx-4 mb-2 grid grid-cols-[minmax(0,1fr)] gap-2 rounded-xl bg-info p-3 text-sm">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate font-semibold">{proposal.title}</p>
        {proposal.kind === 'part' && (
          <Button size="sm" variant="outline" onClick={onShow}>
            {t('look')}
          </Button>
        )}
      </div>
      <BuildButton key={proposal.number} design={design} proposal={proposal} />
    </div>
  );
}

function Assistant({ design, onShow }: { design: Design; onShow: () => void }) {
  const chats = useChats();
  const refresh = useRefreshDesign(design);
  const solidworks = useSolidWorks();
  const [made, setMade] = useState<string | null>(null);
  // Each person has one chat with the assistant about a design: the newest.
  const own = chats.data?.find((c) => c.context.designId === design.id)?.id ?? null;
  const chatId = made ?? own;
  if (chats.isPending) return null;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <Conversation
        chatId={chatId}
        pin={{ projectId: design.projectId, designId: design.id }}
        onClearPin={() => undefined}
        onChatCreated={setMade}
        selectedMessageId={null}
        onSelectMessage={() => undefined}
        onShowSources={() => undefined}
        above={<LastProposal design={design} onShow={onShow} />}
        onReplied={() => void refresh()}
        {...(solidworks.ready && {
          // What is open and selected goes with each message, so "a hole here" means something.
          openPart: async () => (await askSolidWorks('openPart', {})).part ?? undefined,
        })}
      />
    </div>
  );
}

/** One design: talk about it, look at the part, and its saved versions. */
export function DesignView({ id, onBack }: { id: string; onBack: () => void }) {
  const t = useTranslations('panel');
  const design = useDesign(id);
  const [tab, setTab] = useState('assistant');
  const { data } = design;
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
        <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
          <TabsList className="m-3 mb-0 self-start">
            <TabsTrigger value="assistant">{t('tabs.assistant')}</TabsTrigger>
            <TabsTrigger value="part">{t('tabs.part')}</TabsTrigger>
            <TabsTrigger value="versions">{t('tabs.versions')}</TabsTrigger>
          </TabsList>
          {/* Kept in the page while another part is looked at, so a reply goes on being written. */}
          <TabsContent
            value="assistant"
            forceMount
            className="flex min-h-0 flex-1 flex-col data-[state=inactive]:hidden"
          >
            <Assistant design={data} onShow={() => setTab('part')} />
          </TabsContent>
          <TabsContent value="part" className="min-h-0 flex-1 overflow-y-auto">
            <ProposalView key={data.part?.number ?? 0} design={data} />
          </TabsContent>
          <TabsContent value="versions" className="min-h-0 flex-1 overflow-y-auto">
            <VersionPanel design={data} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
