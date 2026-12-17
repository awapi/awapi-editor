import { DEFAULT_ENCODING, type EncodingKind } from '../../shared/encodings';
import { isRasterImagePath } from '../../shared/images';
import { inferLanguageFromFilename } from './languages';
import type { EolKind } from './lineEndings';

export interface DuplicatableTabSource {
  id: string;
  title: string;
  filePath: string | null;
  content: string;
  language?: string;
  eol?: EolKind;
  encoding?: EncodingKind;
  themeOverride?: 'light' | 'dark';
  csvViewMode?: 'grid' | 'text';
  imageViewMode?: 'preview' | 'code';
  readOnly?: boolean;
  gitDiff?: unknown;
  clipboardDiff?: unknown;
  paged?: unknown;
}

export interface DuplicatedTabData {
  id: string;
  title: string;
  filePath: null;
  content: string;
  isDirty: true;
  savedContent: undefined;
  language: string;
  eol: EolKind;
  encoding: EncodingKind;
  themeOverride?: 'light' | 'dark';
  csvViewMode?: 'grid' | 'text';
  imageViewMode?: 'preview' | 'code';
  readOnly: false;
  isPreview: false;
}

const COPY_SUFFIX_RE = /^(.*?)\s+\(copy(?:\s+\d+)?\)$/i;

/**
 * Returns true if the tab can be duplicated into an independent untitled text tab.
 * Diffs, paged files and binary raster images cannot be duplicated.
 * Text files, untitled buffers, and SVG tabs are allowed.
 */
export function canDuplicateTab(
  tab: Pick<DuplicatableTabSource, 'title' | 'filePath' | 'gitDiff' | 'clipboardDiff' | 'paged'> | null | undefined,
): boolean {
  if (!tab) return false;
  if (tab.gitDiff || tab.clipboardDiff || tab.paged) return false;
  if (isRasterImagePath(tab.filePath ?? tab.title)) return false;
  return true;
}

/**
 * Generates a unique title for a duplicated tab that does not collide with any
 * existing open tab title (case-insensitively), preserving any file extension:
 * - `notes.md` -> `notes (copy).md`, `notes (copy 2).md`, ...
 * - `Untitled` -> `Untitled (copy)`, `Untitled (copy 2)`, ...
 * - `.gitignore` -> `.gitignore (copy)`
 */
export function buildDuplicateTitle(
  sourceTitle: string,
  existingTitles: Iterable<string>,
): string {
  const trimmed = sourceTitle.trim() || 'Untitled';
  const dotIndex = trimmed.lastIndexOf('.');
  const hasExtension = dotIndex > 0 && dotIndex < trimmed.length - 1;
  const rawStem = hasExtension ? trimmed.slice(0, dotIndex) : trimmed;
  const ext = hasExtension ? trimmed.slice(dotIndex) : '';

  const copyMatch = COPY_SUFFIX_RE.exec(rawStem);
  const baseStem = copyMatch && copyMatch[1].trim() ? copyMatch[1] : rawStem;

  const taken = new Set(Array.from(existingTitles, t => t.toLowerCase()));

  const firstCandidate = `${baseStem} (copy)${ext}`;
  if (!taken.has(firstCandidate.toLowerCase())) {
    return firstCandidate;
  }

  let counter = 2;
  while (true) {
    const candidate = `${baseStem} (copy ${counter})${ext}`;
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
    counter += 1;
  }
}

/**
 * Builds an independent untitled copy of `source`, preserving its live text
 * (including unsaved edits), explicit/inferred language, encoding, line endings,
 * and view/theme overrides while detaching it from the original file path.
 */
export function buildDuplicateTab(
  source: DuplicatableTabSource,
  existingTitles: Iterable<string>,
  id: string,
): DuplicatedTabData {
  const language =
    source.language ?? inferLanguageFromFilename(source.filePath ?? source.title);

  return {
    id,
    title: buildDuplicateTitle(source.title, existingTitles),
    filePath: null,
    content: source.content,
    isDirty: true,
    savedContent: undefined,
    language,
    eol: source.eol ?? 'LF',
    encoding: source.encoding ?? DEFAULT_ENCODING,
    ...(source.themeOverride !== undefined ? { themeOverride: source.themeOverride } : {}),
    ...(source.csvViewMode !== undefined ? { csvViewMode: source.csvViewMode } : {}),
    ...(source.imageViewMode !== undefined ? { imageViewMode: source.imageViewMode } : {}),
    readOnly: false,
    isPreview: false,
  };
}
