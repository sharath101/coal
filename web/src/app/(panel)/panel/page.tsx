'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { DesignList } from '@/components/design/design-list';
import { DesignView } from '@/components/design/design-view';
import { PanelFooter } from '@/components/design/panel-footer';
import { TestParts } from '@/components/design/test-parts';
import { useMe } from '@/lib/queries';

export default function PanelPage() {
  return (
    <Suspense fallback={null}>
      <Panel />
    </Suspense>
  );
}

/**
 * COAL's panel in SolidWorks (docs/designs.md#the-panel): the designs of a project, and one of them
 * with the assistant, the part and its versions. The address says which is open. The admin has no
 * projects: they get their test parts.
 */
function Panel() {
  const t = useTranslations('setup.parts');
  const router = useRouter();
  const me = useMe();
  const params = useSearchParams();
  const project = params.get('project');
  const design = params.get('design');
  const go = (next: { project?: string | null; design?: string | null }) => {
    const query = new URLSearchParams();
    if (next.project) query.set('project', next.project);
    if (next.design) query.set('design', next.design);
    router.replace(`/panel${query.size > 0 ? `?${query.toString()}` : ''}`);
  };
  if (design) return <DesignView key={design} id={design} onBack={() => go({ project })} />;
  if (me.data?.role.key === 'admin') {
    return (
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <h1 className="font-bold">{t('title')}</h1>
        <TestParts onOpen={(id) => go({ design: id })} />
        <PanelFooter />
      </div>
    );
  }
  return (
    <DesignList
      projectId={project}
      onProject={(id) => go({ project: id })}
      onOpen={(id) => go({ project, design: id })}
    />
  );
}
