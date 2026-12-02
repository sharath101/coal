'use client';

import { Sparkles } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@/components/ui/button';
import { workstationHref, type Pin } from '@/lib/workstation';

/** "Ask AI": opens the Workstation with a new chat about this widget. */
export function AskAiButton({ widgetKey }: { widgetKey: NonNullable<Pin['widgetKey']> }) {
  const t = useTranslations('widgets');
  return (
    <Button asChild size="sm" variant="outline">
      <Link href={workstationHref({ widgetKey })}>
        <Sparkles aria-hidden className="text-primary" />
        {t('ask')}
      </Link>
    </Button>
  );
}
