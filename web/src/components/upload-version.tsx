'use client';

import { saveVersion, type DocumentDetail } from '@coal/shared';
import { useMutation } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ProblemMessage } from '@/components/problem-message';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { ACCEPT_ALL, uploadFile } from '@/lib/upload';

/**
 * An uploaded document has no form: a new version is a new file. Shown in a box over the document's
 * box (P163), which gives the title and says that saving makes a new version.
 */
export function UploadVersion({
  doc,
  onChanged,
  onCancel,
}: {
  doc: DocumentDetail;
  onChanged: (doc: DocumentDetail) => void;
  onCancel: () => void;
}) {
  const t = useTranslations('document');
  const [file, setFile] = useState<File | null>(null);
  const [note, setNote] = useState('');
  const [inputKey, setInputKey] = useState(0);

  const upload = useMutation({
    mutationFn: async (chosen: File) => {
      const stored = await uploadFile(chosen);
      return api(saveVersion, { params: { id: doc.id }, body: { fileId: stored.id, note } });
    },
    onSuccess: (updated) => {
      setFile(null);
      setNote('');
      setInputKey((k) => k + 1);
      onChanged(updated);
    },
  });

  return (
    <form
      className="grid gap-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        if (file) upload.mutate(file);
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="new-version-file">{t('newFile')}</Label>
        <Input
          key={inputKey}
          id="new-version-file"
          type="file"
          accept={ACCEPT_ALL}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
        />
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor="new-version-note">{t('note')}</Label>
        <Input
          id="new-version-note"
          value={note}
          maxLength={500}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
      <ProblemMessage error={upload.error} />
      <div className="flex gap-2">
        <Button type="submit" disabled={!file || upload.isPending}>
          {upload.isPending ? t('saving') : t('uploadSave')}
        </Button>
        <Button type="button" variant="ghost" disabled={upload.isPending} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  );
}
