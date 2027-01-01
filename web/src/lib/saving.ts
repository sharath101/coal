import {
  completeUpload,
  saveDesignVersion,
  type BridgeAnswer,
  type Design,
  type FrontDoubt,
} from '@coal/shared';
import { api, isSignedOut } from './api';
import { useWhichPart } from './building';
import { folderOf, sendFile, useRefreshDesign } from './designs';
import { useRemembered } from './remembered';
import { askSolidWorks } from './solidworks';

/**
 * The add-in saved the open part, and made its STEP and the PDF of its drawing: each file goes to storage, and COAL
 * keeps them as a new version.
 */
async function keepFiles(
  design: Design,
  { files }: BridgeAnswer<'collect'>,
  { note, number }: { note: string; number: number | null },
  onStep: (done: number, of: number) => void,
) {
  const kept = [];
  for (const [i, file] of files.entries()) {
    onStep(i, files.length);
    const fileId = await sendFile(file);
    await api(completeUpload, { params: { id: fileId } });
    kept.push({ fileId, role: file.role });
  }
  return api(saveDesignVersion, {
    params: { id: design.id },
    body: { note, files: kept, ...(number !== null && { proposal: number }) },
  });
}

/** A version that is being saved, or that could not be. */
interface Saving {
  /** The box is open. */
  isOpen?: true;
  /** What they typed on what changed. */
  note: string;
  busy?: true;
  /** How many of its files are with COAL. */
  step?: { done: number; of: number };
  /** They were told this of the part in front. Pressed again, it is saved all the same. */
  doubt?: FrontDoubt;
  error?: unknown;
}

/**
 * Save to COAL. What is saved is the part in front in SolidWorks, whatever the panel shows, and a version is never
 * changed or removed: so they are told first when that is another part than the one that is shown. It goes on
 * when the box is closed or another tab is looked at, and that it could not be saved is still told then.
 */
export function useSaving(design: Design) {
  const refresh = useRefreshDesign(design);
  const whichPart = useWhichPart(design);
  const [saving, remember, now] = useRemembered<Saving>(`save ${design.id}`, { note: '' });
  const goesOn = (how: Pick<Saving, 'busy' | 'step' | 'error'>) =>
    remember(({ isOpen, note }) => ({ ...(isOpen && { isOpen }), note, ...how }));

  const save = async () => {
    const { note, doubt } = saving;
    goesOn({ busy: true });
    // Where none is open, SolidWorks says so when it is asked for the files. When it can't tell which one is in front,
    // that is saved all the same, and nothing is said of it.
    const front = await askSolidWorks('openPart', {}).then(
      ({ part }) => part && whichPart(part.builtFrom),
      () => null,
    );
    const isNew = !!front?.doubt && front.doubt !== doubt;
    if (isNew) return remember(() => ({ isOpen: true, note, doubt: front.doubt! }));
    const settle = async (answer: Promise<BridgeAnswer<'collect'>>) => {
      try {
        const made = await answer;
        const of = { note: now().note, number: front?.number ?? null };
        await keepFiles(design, made, of, (done, of) => goesOn({ busy: true, step: { done, of } }));
        await refresh();
        // The box closes, whoever opened it since: the version is in the list.
        remember(() => ({ note: '' }));
      } catch (error) {
        goesOn(isSignedOut(error) ? {} : { error });
      }
    };
    const late = (answer: Promise<BridgeAnswer<'collect'>>) => {
      // Pressed again meanwhile, that one goes on: its files are the newer ones.
      const goOn = () => {
        if (!now().busy) void settle(answer);
      };
      answer.then(goOn, goOn);
    };
    await settle(askSolidWorks('collect', folderOf(design), undefined, late));
  };
  return {
    saving,
    save,
    write: (note: string) => remember((was) => ({ ...was, note })),
    open: () => remember((was) => ({ ...was, isOpen: true })),
    /** What was said of the last try is read by then, and what is being saved goes on. */
    close: () => remember(({ isOpen: _, ...was }) => (was.busy ? was : { note: was.note })),
  };
}
