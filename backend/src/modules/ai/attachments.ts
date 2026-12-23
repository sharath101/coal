import {
  checkChatFile,
  chatFileKind,
  fileExtension,
  looksLikeImage,
  MAX_CHAT_FILES,
  type AttachmentText,
} from '@coal/shared';
import type { AppDeps } from '../../core/deps';
import type { Actor, RequestContext } from '../../core/http/context';
import { validationFailed } from '../../core/http/errors';
import {
  assertUsableEvidence,
  formatMegabytes,
  readFileBytes,
  scanStored,
  type FileRow,
} from '../files/service';
import { fileText } from '../files/text';
import type { ModelImage } from './provider';
import { attachedFileIds, type ChatRow, type MessageRow } from './service';

/** The most pictures the model is shown in one reply: the newest of the chat. */
export const MAX_IMAGES_SHOWN = 4;

const unusable = (message: string, path: string) => validationFailed(message, path);

/** Checks one file against the chat's rules: finished, the person's own, clean, a kind it can read, small enough. */
async function usableChatFile(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  id: string,
  path: string,
): Promise<{ row: FileRow; kind: 'document' | 'image' }> {
  const stored = await assertUsableEvidence(deps.db, ctx.orgId, actor, id, path);
  const row = await scanStored(deps, ctx, stored);
  if (row.scanStatus === 'infected') throw unusable('This file failed the virus scan.', path);
  const check = checkChatFile(row, deps.config.ai.uploadMaxBytes);
  if (!check.ok) {
    throw unusable(
      check.reason === 'size'
        ? `This file is larger than ${formatMegabytes(deps.config.ai.uploadMaxBytes)}.`
        : check.reason === 'type'
          ? 'The assistant can read PDF, Word, text and CSV files, and PNG, JPEG and WebP pictures.'
          : 'This file is empty.',
      path,
    );
  }
  return { row, kind: check.kind };
}

/** A picture, ready for the model: its bytes must be the picture its name says. */
async function imageOf(
  deps: AppDeps,
  row: FileRow,
  path: string | null,
): Promise<ModelImage | null> {
  const bytes = await readFileBytes(deps, row);
  if (!looksLikeImage(fileExtension(row.name), bytes)) {
    if (path)
      throw unusable(`This is not a real ${fileExtension(row.name).toUpperCase()} picture.`, path);
    return null;
  }
  return { name: row.name, mediaType: row.mimeType, data: bytes };
}

/**
 * The files on a new message, checked before anything is saved: the rows, and the pictures the
 * model will be shown with it.
 */
export async function checkChatFiles(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  ids: string[],
): Promise<{ files: FileRow[]; images: ModelImage[] }> {
  const files: FileRow[] = [];
  const images: ModelImage[] = [];
  for (const [i, id] of [...new Set(ids)].slice(0, MAX_CHAT_FILES).entries()) {
    const path = `fileIds.${i}`;
    const { row, kind } = await usableChatFile(deps, ctx, actor, id, path);
    files.push(row);
    if (kind === 'image') {
      const image = await imageOf(deps, row, path);
      if (image) images.push(image);
    }
  }
  return { files, images };
}

/** The most pages of a PDF the model looks at in a design chat: a longer one is read as words only. */
export const MAX_PAGES_SEEN = 30;
/** The newest files of a design chat whose words a size may rest on. */
const MAX_FILES_LOOKED_AT = 8;

/**
 * The documents of a chat about a design (docs/solidworks.md#starting-from-a-predicate). `shown`
 * are the PDFs of this message, for the model to look at page by page: a paper's views matter as
 * much as its words. `words` is the text of every document in the chat, which COAL checks a
 * "stated" size against; the model gets it only through its tools. `notes` say what was not shown.
 */
export async function designDocuments(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  chat: ChatRow,
  attached: FileRow[],
): Promise<{ shown: ModelImage[]; words: string; notes: string[] }> {
  const shown: ModelImage[] = [];
  const words: string[] = [];
  const notes: string[] = [];
  const ids = [...(await attachedFileIds(deps.db, chat.id)), ...attached.map((f) => f.id)];
  for (const id of [...new Set(ids)].slice(-MAX_FILES_LOOKED_AT)) {
    try {
      const { row, kind } = await usableChatFile(deps, ctx, actor, id, 'fileId');
      if (kind !== 'document') continue;
      const bytes = await readFileBytes(deps, row);
      const read = await fileText(bytes, row.name);
      words.push(read.text);
      if (fileExtension(row.name) !== 'pdf' || !attached.some((f) => f.id === id)) continue;
      if ((read.pages ?? 0) > MAX_PAGES_SEEN) {
        notes.push(
          `“${row.name}” has ${read.pages} pages, so only its words can be read (read_attachment). To see its views, the designer can attach just the pages that hold them, at most ${MAX_PAGES_SEEN}.`,
        );
      } else shown.push({ name: row.name, mediaType: row.mimeType, data: bytes });
    } catch {
      // Damaged, protected or no longer usable: read_attachment says so when it is asked for.
    }
  }
  return { shown, words: words.join('\n'), notes };
}

/** The ids of the files that are pictures, in the order the messages came. */
const pictureIds = (messages: MessageRow[]): string[] =>
  messages.flatMap((m) =>
    m.sender === 'user'
      ? m.parts.flatMap((p) =>
          p.type === 'file' && chatFileKind(p.name) === 'image' ? [p.fileId] : [],
        )
      : [],
  );

/**
 * The pictures of the earlier messages that the model is shown again: the person's own, still
 * usable, newest last. A picture that can no longer be read is left out without a fuss.
 */
export async function earlierImages(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  messages: MessageRow[],
): Promise<ModelImage[]> {
  const images: ModelImage[] = [];
  for (const id of [...new Set(pictureIds(messages))].slice(-MAX_IMAGES_SHOWN)) {
    try {
      const { row } = await usableChatFile(deps, ctx, actor, id, 'fileId');
      const image = await imageOf(deps, row, null);
      if (image) images.push(image);
    } catch {
      // Not usable any more: the message still says it was attached.
    }
  }
  return images;
}

/**
 * A document attached to a chat, as text for the assistant. Only a file attached to this very chat
 * is read, and only the person's own. The words are outside text: the caller says so to the model.
 */
export async function readChatDocument(
  deps: AppDeps,
  ctx: RequestContext,
  actor: Actor,
  chat: ChatRow,
  fileId: string,
): Promise<AttachmentText> {
  if (!(await attachedFileIds(deps.db, chat.id)).has(fileId)) {
    throw unusable('That file is not attached to this chat.', 'fileId');
  }
  const { row, kind } = await usableChatFile(deps, ctx, actor, fileId, 'fileId');
  if (kind === 'image') {
    throw unusable(
      'This is a picture: it is shown to you with the message, so there is no text to read.',
      'fileId',
    );
  }
  const read = await fileText(await readFileBytes(deps, row), row.name);
  return {
    file: { id: row.id, name: row.name, mimeType: row.mimeType, size: row.size },
    ...read,
  };
}
