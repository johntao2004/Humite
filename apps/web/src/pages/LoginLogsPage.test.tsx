// 验证服务端分页和当前页刷新，不用本地数组分页伪装完整日志。
// Checks server pagination and current-page refresh rather than local slicing pretending to cover all logs.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { api } from '../api/client';
import { formatDateTime } from '../i18n/format';
import { TestProviders } from '../test/TestProviders';
import { LoginLogsPage } from './LoginLogsPage';

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

it('requests server pages and refreshes the selected login-log page', async () => {
  vi.spyOn(api, 'listUsers').mockResolvedValue([]);
  const request = vi.spyOn(api, 'listLoginLogs').mockImplementation(async page => ({
    items: [{id: `entry-${page}`, actorId: null, subjectId: `account-${page}`, outcome: 'SUCCEEDED', ip: '127.0.0.1', occurredAt: '2026-10-20T00:00:00Z'}],
    total: 25,
  }));
  render(<TestProviders><LoginLogsPage /></TestProviders>);
  expect(await screen.findByText('account-0')).toBeInTheDocument();
  expect(request).toHaveBeenCalledWith(0, 5);
  expect(screen.queryByText('共 25 条')).not.toBeInTheDocument();
  expect(screen.queryByText(/第 1–/)).not.toBeInTheDocument();
  fireEvent.click(screen.getAllByTitle('2')[0]);
  expect(await screen.findByText('account-1')).toBeInTheDocument();
  expect(request).toHaveBeenLastCalledWith(1, 5);
  const calls = request.mock.calls.length;
  fireEvent.click(screen.getByRole('button', {name: '刷新'}));
  await waitFor(() => expect(request.mock.calls.length).toBeGreaterThan(calls));
  expect(request).toHaveBeenLastCalledWith(1, 5);
});

it('localizes login logs table, outcomes, fallback labels, timestamps, and pagination in English', async () => {
  vi.spyOn(api, 'listUsers').mockResolvedValue([]);
  vi.spyOn(api, 'listLoginLogs').mockResolvedValue({
    items: [
      { id: 'l1', actorId: null, subjectId: 'reader', outcome: 'SUCCEEDED', ip: '10.0.0.1', occurredAt: '2026-10-20T00:00:00Z' },
      { id: 'l2', actorId: null, subjectId: '', outcome: 'FAILED', ip: '', occurredAt: '2026-10-20T01:00:00Z' },
    ],
    total: 2,
  });

  render(<TestProviders locale="en"><LoginLogsPage /></TestProviders>);
  const table = await screen.findByRole('table', { name: 'Login logs' });
  expect(within(table).getAllByRole('columnheader').map((header) => header.textContent)).toEqual([
    'User',
    'Result',
    'Source IP',
    'Signed In At',
  ]);
  expect(await within(table).findByText('Succeeded')).toBeInTheDocument();
  expect(within(table).getByText('Failed')).toBeInTheDocument();
  expect(within(table).getByText('Unknown user')).toBeInTheDocument();
  expect(within(table).getByText('Not recorded')).toBeInTheDocument();
  const expectedTime = formatDateTime('2026-10-20T00:00:00Z', 'en', { dateStyle: 'medium', timeStyle: 'medium' });
  expect(within(table).getByText(expectedTime)).toBeInTheDocument();
  expect(screen.queryByText('2 items')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Refresh' })).toBeInTheDocument();
});
