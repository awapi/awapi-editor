import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import LargeFileView from './LargeFileView';
import { ThemeProvider } from './theme/ThemeContext';
import { PAGE_BYTES, type FilePage } from '../../shared/largeFile';

const file = { size: PAGE_BYTES * 3, mtimeMs: 1, encoding: 'utf-8' as const };
const pages = ['first\nab', 'cd middle', 'last\n'];
const page = (index: number) => ({ start: index * PAGE_BYTES, end: (index + 1) * PAGE_BYTES, text: pages[index] });

function setup() {
  const readLargePage = vi.fn(async (_path: string, _file: typeof file, index: number) => page(index));
  vi.stubGlobal('electronAPI', { readLargePage });
  render(<ThemeProvider><LargeFileView path="/log" file={file} findRequest={0} /></ThemeProvider>);
  return readLargePage;
}
afterEach(() => vi.unstubAllGlobals());

it('jumps to the ends without scanning and finds text across pages', async () => {
  const read = setup();
  await screen.findByText('first ab');
  fireEvent.click(screen.getByLabelText('Last lines'));
  await screen.findByText('last');
  expect(read.mock.calls.map(call => call[2])).toEqual([0, 2]);
  fireEvent.click(screen.getByLabelText('First lines'));
  await screen.findByText('first ab');
  fireEvent.change(screen.getByLabelText('Search entire file'), { target: { value: 'abcd' } });
  fireEvent.click(screen.getByText('Find'));
  expect((await screen.findByText('abcd')).tagName).toBe('MARK');
  fireEvent.click(screen.getByText('Next'));
  await screen.findByText(/No more matches/);
});

it('stops requesting pages after cancellation and discards late responses', async () => {
  const read = setup();
  await screen.findByText('first ab');
  let finish!: (data: FilePage) => void;
  read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.change(screen.getByLabelText('Search entire file'), { target: { value: 'missing' } });
  fireEvent.click(screen.getByText('Find'));
  expect(screen.getByRole('progressbar')).toBeTruthy();
  fireEvent.click(screen.getByText('Cancel'));
  await act(async () => finish(page(1)));
  expect(read).toHaveBeenCalledTimes(2);
  expect(screen.getByText('first ab')).toBeTruthy();
  expect(screen.getByText('Cancelled')).toBeTruthy();
});

it('surfaces changed-file errors without replacing the visible page', async () => {
  const read = setup();
  await screen.findByText('first ab');
  read.mockRejectedValueOnce(new Error('File changed'));
  fireEvent.click(screen.getByLabelText('Next page'));
  expect(await screen.findByText('File changed')).toBeTruthy();
  expect(screen.getByText('first ab')).toBeTruthy();
});
