'use client';

import { createTestPart } from '@coal/shared';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { DesignRows } from '@/components/design/design-rows';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { api } from '@/lib/api';
import { designKeys, useTestParts } from '@/lib/designs';

/**
 * The parts the admin made to try the design assistant (docs/designs.md#test-parts). One press
 * starts another: there is no project to choose and no name to think of.
 */
export function TestParts({ onOpen }: { onOpen: (id: string) => void }) {
  const t = useTranslations('setup.parts');
  const queryClient = useQueryClient();
  const tests = useTestParts();
  const make = useMutation({
    mutationFn: () => api(createTestPart),
    onSuccess: (design) => {
      void queryClient.invalidateQueries({ queryKey: designKeys.list(null) });
      onOpen(design.id);
    },
  });
  return (
    <div className="grid gap-4">
      <Button
        className="justify-self-start"
        disabled={make.isPending}
        onClick={() => make.mutate()}
      >
        <Plus aria-hidden />
        {t('new')}
      </Button>
      <ProblemMessage error={make.error ?? tests.error} />
      {tests.data &&
        (tests.data.length > 0 ? (
          <DesignRows items={tests.data} onOpen={onOpen} />
        ) : (
          <p className="empty-note">{t('none')}</p>
        ))}
    </div>
  );
}
