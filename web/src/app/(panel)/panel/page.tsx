'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { DesignList } from '@/components/design/design-list';
import { DesignView } from '@/components/design/design-view';

export default function PanelPage() {
  return (
    <Suspense fallback={null}>
      <Panel />
    </Suspense>
  );
}

/**
 * COAL's panel in SolidWorks (docs/solidworks.md#the-panel): the designs of a project, and one of
 * them with the assistant, the part and its versions. The address says which is open.
 */
function Panel() {
  const router = useRouter();
  const params = useSearchParams();
  const project = params.get('project');
  const design = params.get('design');
  const go = (next: { project?: string | null; design?: string | null }) => {
    const query = new URLSearchParams();
    if (next.project) query.set('project', next.project);
    if (next.design) query.set('design', next.design);
    router.replace(`/panel${query.size > 0 ? `?${query.toString()}` : ''}`);
  };
  return design ? (
    <DesignView key={design} id={design} onBack={() => go({ project })} />
  ) : (
    <DesignList
      projectId={project}
      onProject={(id) => go({ project: id })}
      onOpen={(id) => go({ project, design: id })}
    />
  );
}
