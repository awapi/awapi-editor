import { describe, expect, it } from 'vitest';
import { buildFolderReplacePreviews, matchesGlobList } from './folderSearch';

describe('folderSearch', () => {
  it('matches include and exclude globs by full path and basename', () => {
    expect(matchesGlobList('/repo/src/app.ts', ['*.ts'], [])).toBe(true);
    expect(matchesGlobList('/repo/src/app.ts', ['src/**'], [])).toBe(true);
    expect(matchesGlobList('/repo/src/app.ts', ['*.ts'], ['app.ts'])).toBe(false);
  });

  it('builds replacement previews and skips locked or unsaved files', () => {
    const previews = buildFolderReplacePreviews([
      { filePath: '/repo/a.ts', content: 'header\nhello hello', eol: 'LF', encoding: 'utf-8' },
      { filePath: '/repo/b.ts', content: 'hello', eol: 'LF', encoding: 'utf-8', readOnly: true, isOpen: true },
      { filePath: '/repo/c.ts', content: 'none', eol: 'LF', encoding: 'utf-8' },
    ], text => text.includes('hello') ? {
      content: text.replace(/hello/g, 'hi'), replacements: text.match(/hello/g)!.length,
    } : undefined);
    expect(previews).toHaveLength(2);
    expect(previews[0]).toMatchObject({ replacements: 2, before: 'hello hello', after: 'hi hi', replacement: 'header\nhi hi', selected: true });
    expect(previews[1]).toMatchObject({ replacements: 1, skipReason: 'read-only', selected: false });
  });
});
