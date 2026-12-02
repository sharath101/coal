'use client';

import { Suspense } from 'react';
import { DashboardGreeting } from '@/components/widgets/dashboard-greeting';
import { DashboardWidgets } from '@/components/widgets/dashboard-widgets';
import { useMe } from '@/lib/queries';

/**
 * The Dashboard (docs/dashboard.md#the-page): a sentence that says what waits for me, then the
 * cards of my view: my work first, what I oversee, and a quiet row under them.
 */
export default function DashboardPage() {
  const { data: me } = useMe();
  if (!me) return null;

  return (
    <div className="mx-auto grid w-full max-w-[76rem] gap-6 px-4 pt-8 pb-16 sm:px-8 sm:pt-10">
      <DashboardGreeting name={me.name} />
      <Suspense fallback={null}>
        <DashboardWidgets />
      </Suspense>
    </div>
  );
}
