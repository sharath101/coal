'use client';

import { stepLabel } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { DeviationDetails, DeviationPills } from '@/components/deviations-panel';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { useDeviations } from '@/lib/queries';

/**
 * One deviation, in a box over its project's page (P168): what it says, and Confirm and Correct for
 * whoever it waits for. The Dashboard's "To confirm", a notification and a citation open it.
 * Closing it leaves the Timeline tab, where the project's other deviations are.
 */
export function DeviationBox({
  projectId,
  deviationId,
  onClose,
}: {
  projectId: string;
  deviationId: string;
  onClose: () => void;
}) {
  const t = useTranslations('deviation');
  const list = useDeviations(projectId);
  const d = list.data?.find((item) => item.id === deviationId);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogTitle className="text-xl font-bold">
          {d?.stepKey ? t('boxTitle', { step: stepLabel(d.stepKey) }) : t('boxTitlePlain')}
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {d ? `${d.project.code} · ${d.project.name}` : ''}
        </DialogDescription>
        <ProblemMessage error={list.error} />
        {list.isPending && <p className="empty-note">{t('loading')}</p>}
        {list.isSuccess && !d && <p className="empty-note">{t('notFound')}</p>}
        {d && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <DeviationPills deviation={d} />
            </div>
            <DeviationDetails deviation={d} projectId={projectId} />
          </>
        )}
        <div>
          <Button variant="ghost" onClick={onClose}>
            {t('close')}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
