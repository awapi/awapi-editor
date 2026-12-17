import React from 'react';
import { describe, it, vi, expect, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import WorkspacePicker from './WorkspacePicker';
import { ThemeProvider } from './theme/ThemeContext';

const first = { id: 'a', name: 'First' };
const second = { id: 'b', name: 'Second' };
const list = { activeId: 'a', items: [first, second] };

async function openPicker() {
  const manage = vi.fn().mockResolvedValue(list);
  vi.stubGlobal('electronAPI', { manageWorkspaces: manage });
  const onSwitch = vi.fn();
  render(<ThemeProvider><WorkspacePicker ready onSwitch={onSwitch} /></ThemeProvider>);
  await screen.findByText('Second');
  const picker = screen.getByRole('button', { name: 'Manage workspaces' });
  expect(picker.getAttribute('aria-haspopup')).toBe('dialog');
  fireEvent.click(picker);
  return { manage, onSwitch, picker };
}

describe('WorkspacePicker', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('opens the attached list and switches directly from a workspace row', async () => {
    const { picker, onSwitch } = await openPicker();
    // JSDOM doesn't implement native popover toggling.
    expect(picker.getAttribute('popovertarget')).toBe(screen.getByRole('dialog', { hidden: true }).id);
    expect(screen.getByLabelText('Delete First').hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByText('Second'));
    await waitFor(() => expect(onSwitch).toHaveBeenCalledWith('a', 'b'));
  });

  it('cancels a rename without switching or modifying any workspace', async () => {
    const { manage, onSwitch } = await openPicker();
    fireEvent.click(screen.getByLabelText('Rename Second'));
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByText('Second')).toBeTruthy();
    expect(manage).toHaveBeenCalledTimes(1);
    expect(onSwitch).not.toHaveBeenCalled();
  });

  it('creates, renames and confirms deletion of an inactive workspace', async () => {
    const { manage } = await openPicker();
    const third = { id: 'c', name: 'Third' };
    manage.mockResolvedValueOnce({ ...list, items: [...list.items, third] });
    fireEvent.click(screen.getByText('New workspace'));
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'Third' } });
    fireEvent.click(screen.getByText('Create'));
    await screen.findByText('Third');
    expect(manage).toHaveBeenLastCalledWith({ action: 'create', name: 'Third' });
    manage.mockResolvedValueOnce({ ...list, items: [...list.items, { ...third, name: 'Work' }] });
    fireEvent.click(screen.getByLabelText('Rename Third'));
    fireEvent.change(screen.getByLabelText('Workspace name'), { target: { value: 'Work' } });
    fireEvent.click(screen.getByText('Save name'));
    await screen.findByText('Work');
    expect(manage).toHaveBeenLastCalledWith({ action: 'rename', id: 'c', name: 'Work' });
    fireEvent.click(screen.getByLabelText('Delete Work'));
    expect(manage).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByText('Delete workspace'));
    await waitFor(() => expect(screen.queryByText('Work')).toBeNull());
    expect(manage).toHaveBeenLastCalledWith({ action: 'delete', id: 'c' });
  });
});
