export interface FolderSearchMatch {
  filePath: string;
  tabId?: string;
  lineNumber: number;
  column: number;
  matchLength: number;
  lineText: string;
  matchText: string;
}

export interface FolderSearchFileResult {
  filePath: string;
  content: string;
  eol: 'LF' | 'CRLF';
  encoding?: string;
  readOnly?: boolean;
  isOpen?: boolean;
  isDirty?: boolean;
}

export interface FolderReplacePreview {
  filePath: string;
  original: string;
  replacement: string;
  replacements: number;
  before: string;
  after: string;
  eol: 'LF' | 'CRLF';
  encoding?: string;
  selected: boolean;
  skipReason?: 'read-only' | 'unsaved' | 'external-change';
}

export function globToRegExp(pattern: string): RegExp {
  let source = '^';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        source += '.*';
        i++;
      } else {
        source += '[^/\\\\]*';
      }
    } else if (ch === '?') {
      source += '[^/\\\\]';
    } else {
      source += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  source += '$';
  return new RegExp(source, 'i');
}

export function matchesGlobList(filePath: string, include: string[], exclude: string[]): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  const relative = normalized.replace(/^\/+/, '');
  const name = normalized.split('/').pop() ?? normalized;
  const candidates = [normalized, relative, name];
  const segments = relative.split('/');
  for (let i = 0; i < segments.length; i++) {
    candidates.push(segments.slice(i).join('/'));
  }
  const matchesPattern = (pattern: string) => {
    const regex = globToRegExp(pattern);
    return candidates.some(candidate => regex.test(candidate));
  };
  const includePatterns = include.map(s => s.trim()).filter(Boolean);
  const excludePatterns = exclude.map(s => s.trim()).filter(Boolean);
  if (includePatterns.length > 0) {
    const included = includePatterns.some(matchesPattern);
    if (!included) return false;
  }
  return !excludePatterns.some(matchesPattern);
}

export function buildFolderReplacePreviews(
  files: FolderSearchFileResult[],
  replace: (content: string) => { content: string; replacements: number } | undefined,
): FolderReplacePreview[] {
  return files.flatMap(file => {
    const skipReason: FolderReplacePreview['skipReason'] = file.readOnly
      ? 'read-only'
      : file.isOpen && file.isDirty
        ? 'unsaved'
        : undefined;
    const text = file.content;
    const update = replace(text);
    if (!update) return [];
    const originalLines = text.split('\n');
    const changedLines = update.content.split('\n');
    const first = originalLines.findIndex((line, index) => line !== changedLines[index]);
    return [{
      filePath: file.filePath,
      original: text,
      replacement: update.content,
      before: originalLines[first] ?? '',
      after: changedLines[first] ?? '',
      replacements: update.replacements,
      eol: file.eol,
      encoding: file.encoding,
      selected: !skipReason,
      ...(skipReason ? { skipReason } : {}),
    }];
  });
}
