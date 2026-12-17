import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from './theme/ThemeContext';
import LogViewer from './LogViewer';

const worker = vi.hoisted(() => ({ postMessage: vi.fn(), terminate: vi.fn() }));
vi.mock('./logFilter.worker?worker', () => ({
  default: class { postMessage = worker.postMessage; terminate = worker.terminate; },
}));

function chunk(text: string, offset: number) {
  return { bytes: new TextEncoder().encode(text), cursor: { offset, identity: '1', checkpoint: '' }, clipped: false };
}

describe('LogViewer', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('stops a stuck regex and prevents extraction until the filter is corrected', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('electronAPI', { readLogChunk: vi.fn().mockResolvedValue(chunk('error', 5)) });
    render(<ThemeProvider><LogViewer path="/app.log" encoding="utf-8" findRequest={0}
      onExtract={vi.fn()} onExit={vi.fn()} /></ThemeProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    fireEvent.change(screen.getByLabelText('Include'), { target: { value: 'err' } });
    fireEvent.click(screen.getByLabelText('Regex'));
    expect(worker.postMessage).toHaveBeenCalledWith({ lines: ['error'], include: 'err', exclude: '' });
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(screen.getByRole('alert').textContent).toContain('timed out');
    expect(screen.getByText('Extract matches').hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByLabelText('Regex'));
    expect(screen.getByText('Extract matches').hasAttribute('disabled')).toBe(false);
  });

  it('pauses polling, resumes at the same cursor, and extracts only matching rows', async () => {
    vi.useFakeTimers();
    const first = chunk('WARN first\nERR', 14);
    const readLogChunk = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(chunk('OR second\n', 24));
    vi.stubGlobal('electronAPI', { readLogChunk });
    const extract = vi.fn();
    const { unmount } = render(<ThemeProvider><LogViewer path="/app.log" encoding="utf-8" findRequest={0}
      onExtract={extract} onExit={vi.fn()} /></ThemeProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const viewport = screen.getByLabelText('Log lines');
    expect(viewport.textContent).toBe('WARN first\nERR\n');
    Object.defineProperty(viewport, 'scrollHeight', { value: 450 });
    fireEvent.click(screen.getByText('Pause'));
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(readLogChunk).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByText('Resume'));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(readLogChunk).toHaveBeenLastCalledWith('/app.log', first.cursor);
    expect(viewport.scrollTop).toBe(450);
    expect(viewport.textContent).toBe('WARN first\nERROR second\n');
    expect(viewport.lastElementChild?.getAttribute('data-level')).toBe('error');
    fireEvent.click(screen.getByLabelText('Auto-scroll'));
    viewport.scrollTop = 10;
    fireEvent.change(screen.getByLabelText('Exclude'), { target: { value: 'WARN' } });
    expect(viewport.scrollTop).toBe(10);
    fireEvent.click(screen.getByText('Extract matches'));
    expect(extract).toHaveBeenCalledWith('ERROR second');
    unmount();
    await vi.advanceTimersByTimeAsync(1000);
    expect(readLogChunk).toHaveBeenCalledTimes(2);
  });
});
