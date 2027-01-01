'use client';

import { ArrowLeft } from 'lucide-react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense } from 'react';
import { DesignView } from '@/components/design/design-view';
import { TestParts } from '@/components/design/test-parts';
import { useSignInAgain } from '@/lib/queries';

export default function TestPartsPage() {
  return (
    <Suspense fallback={null}>
      <Parts />
    </Suspense>
  );
}

/**
 * Test parts (docs/designs.md#test-parts): the admin tries the design assistant on any part, with
 * no project. An open part is the panel designers have in SolidWorks, side by side where there is
 * room: the assistant on the left, the part on the right.
 */
function Parts() {
  const t = useTranslations('setup.parts');
  const router = useRouter();
  const design = useSearchParams().get('design');
  useSignInAgain();
  if (design) {
    return (
      <div className="flex min-h-[80dvh] flex-1 flex-col lg:h-[calc(100dvh-6rem)] lg:min-h-0 lg:flex-none">
        <DesignView key={design} id={design} onBack={() => router.replace('/setup/parts')} />
      </div>
    );
  }
  return (
    <div className="mx-auto grid w-full max-w-[60rem] content-start gap-6 px-4 pt-8 pb-16 sm:px-8 sm:pt-10">
      <div className="grid gap-2">
        <Link
          href="/setup"
          className="flex w-fit items-center gap-1.5 text-sm font-semibold text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft aria-hidden className="size-4" />
          {t('back')}
        </Link>
        <h1 className="page-title">{t('title')}</h1>
        <p className="max-w-[64ch] text-base text-muted-foreground">{t('intro')}</p>
      </div>
      <TestParts onOpen={(id) => router.replace(`/setup/parts?design=${id}`)} />
    </div>
  );
}
