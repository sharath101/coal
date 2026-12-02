'use client';

import { stepLabel } from '@coal/shared';
import { useTranslations } from 'next-intl';
import { TaskForm, type TaskFormStep } from '@/components/task-form';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';

/**
 * A task for myself, work for someone below me, or a request to anyone else. With `step`, it is
 * work given at that step of the project (P140).
 */
export function NewTaskDialog({
  open,
  onOpenChange,
  step,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  step?: TaskFormStep;
}) {
  const t = useTranslations('tasks');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogTitle className="text-lg font-semibold">
          {step ? t('newAtStepTitle', { step: stepLabel(step.stepKey) }) : t('newTitle')}
        </DialogTitle>
        <DialogDescription className="text-sm text-muted-foreground">
          {step ? t('newAtStepIntro') : t('newIntro')}
        </DialogDescription>
        {open && <TaskForm step={step} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}
