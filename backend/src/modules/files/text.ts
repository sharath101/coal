import { fileExtension } from '@coal/shared';
import { getDocumentProxy } from 'unpdf';
import { validationFailed } from '../../core/http/errors';
import { DocxError } from '../templates/docx';
import { indexDocx, outlineOf } from '../templates/sample-docx';

/**
 * A stored document as text, for the assistant: a PDF, a Word file, or plain text. Used for a file
 * attached to a chat and for a file kept as a source of a project (P142). The words are outside
 * text: whoever shows them to the model says so.
 */

/** The most characters of one document the assistant is shown. */
export const MAX_TEXT_CHARS = 40_000;
/** The most pages of a PDF that are read. */
const MAX_PDF_PAGES = 60;
const PDF_TIMEOUT_MS = 20_000;

const unusable = (message: string, path: string) => validationFailed(message, path);

function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(unusable(message, 'fileId')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

interface ReadText {
  text: string;
  pages: number | null;
  notes: string[];
}

async function pdfText(bytes: Buffer): Promise<ReadText> {
  const read = async (): Promise<ReadText> => {
    let doc;
    try {
      doc = await getDocumentProxy(new Uint8Array(bytes));
    } catch {
      throw unusable('This PDF cannot be opened. It may be damaged or protected.', 'fileId');
    }
    const pages = Math.min(doc.numPages, MAX_PDF_PAGES);
    const out: string[] = [];
    for (let n = 1; n <= pages; n += 1) {
      const content = await (await doc.getPage(n)).getTextContent();
      const words = content.items.flatMap((item) =>
        'str' in item ? [item.str + (item.hasEOL ? '\n' : ' ')] : [],
      );
      out.push(
        `--- page ${n} ---\n${words
          .join('')
          .replace(/[ \t]+\n/g, '\n')
          .trim()}`,
      );
    }
    const notes: string[] = [];
    if (doc.numPages > pages) {
      notes.push(`This PDF has ${doc.numPages} pages: only the first ${pages} are read.`);
    }
    const characters = out
      .join('')
      .replace(/--- page \d+ ---/g, '')
      .trim().length;
    if (characters < 40 * pages) {
      notes.push(
        'This PDF has little or no text: it looks like a scan or a photo, so it cannot be read here. The person can attach photos of the pages as pictures instead.',
      );
    }
    return { text: out.join('\n\n'), pages: doc.numPages, notes };
  };
  return withTimeout(read(), PDF_TIMEOUT_MS, 'Reading this PDF took too long.');
}

function wordText(bytes: Buffer): ReadText {
  try {
    const { parts, notes } = outlineOf(indexDocx(bytes));
    return {
      text: parts
        .map((p) => p.text)
        .filter(Boolean)
        .join('\n'),
      pages: null,
      notes,
    };
  } catch (error) {
    if (error instanceof DocxError) throw unusable(error.problems.join(' '), 'fileId');
    throw unusable('This Word file cannot be read.', 'fileId');
  }
}

function plainText(bytes: Buffer): ReadText {
  const text = new TextDecoder('utf-8').decode(bytes).replace(/^\uFEFF/, '');
  const notes =
    (text.match(/\uFFFD/g)?.length ?? 0) > 20
      ? ['The file does not look like plain text: some characters could not be read.']
      : [];
  return { text, pages: null, notes };
}

export interface FileText {
  text: string;
  /** Pages of a PDF. */
  pages: number | null;
  /** The text was cut at the limit: the rest is not shown. */
  truncated: boolean;
  /** Said when the file reads poorly, such as a scan with no text. */
  notes: string[];
}

/** The words of a document, by the kind its name says, cut at the limit. */
export async function fileText(bytes: Buffer, name: string): Promise<FileText> {
  const extension = fileExtension(name);
  const read =
    extension === 'pdf'
      ? await pdfText(bytes)
      : extension === 'docx'
        ? wordText(bytes)
        : plainText(bytes);
  const truncated = read.text.length > MAX_TEXT_CHARS;
  return {
    text: truncated ? read.text.slice(0, MAX_TEXT_CHARS) : read.text,
    pages: read.pages,
    truncated,
    notes: truncated
      ? [...read.notes, `The text is long: only the first ${MAX_TEXT_CHARS} characters are shown.`]
      : read.notes,
  };
}
