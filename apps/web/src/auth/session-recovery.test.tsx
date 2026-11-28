// 测试失败可重试、迟到匿名响应与演示存储隔离，避免会话恢复覆盖后续登录。
// Tests retryable failures, late anonymous responses and demo-storage isolation so bootstrap cannot overwrite a later login.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { AuthProvider, RequireAuth, useAuth } from './AuthContext';
import { SetupGate } from './SetupGate';
import { setupStatusQueryKey } from './setup-status';
import { api } from '../api/client';
vi.mock('../api/client', () => ({ api: { isDemo: false, getSession: vi.fn(), getSetupStatus: vi.fn(), login: vi.fn(), verifyLoginTwoFactor: vi.fn(), replayReadingProgress: vi.fn().mockResolvedValue(undefined), sessionStatus: vi.fn().mockImplementation(async()=>({expiresAt:Date.now()+86400000,serverTime:Date.now(),revocationRequested:false})), logout: vi.fn().mockResolvedValue(undefined) } }));
const user = { id: 'owner', username: 'owner', displayName: 'Owner', role: 'OWNER' as const, mustChangePassword: false, preferredLanguage: null };
function Probe() {
  const auth = useAuth();
  return <><button onClick={() => void auth.login('owner', 'test')}>测试登录</button>
    <button onClick={() => void auth.verifyLoginTwoFactor('123456', false)}>完成二次验证</button>
    <button onClick={() => auth.completeTwoFactorLogin(user)}>完成绑定登录</button>
    <RequireAuth><p>私有书库</p></RequireAuth></>;
}
function mount(client = new QueryClient()) { return render(<QueryClientProvider client={client}><MemoryRouter><AuthProvider><Probe /></AuthProvider></MemoryRouter></QueryClientProvider>); }
function mountSetupFlow(client = new QueryClient()) {
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={['/library']}><AuthProvider><SetupGate><Routes>
    <Route path="/library" element={<RequireAuth><p>私有书库</p></RequireAuth>} />
    <Route path="/setup" element={<p>初始化</p>} />
  </Routes></SetupGate></AuthProvider></MemoryRouter></QueryClientProvider>);
}
beforeEach(() => { vi.clearAllMocks(); sessionStorage.clear(); localStorage.clear(); });
it('offers retry after session transport failure without mounting private content', async () => {
  vi.mocked(api.getSession).mockRejectedValueOnce(new Error('书库服务暂时不可用')).mockResolvedValueOnce(user);
  mount();
  fireEvent.click(await screen.findByRole('button', { name: '重试' }));
  expect(screen.queryByText('私有书库')).not.toBeInTheDocument();
  expect(await screen.findByText('私有书库')).toBeInTheDocument();
});
it('does not let a late anonymous bootstrap overwrite a successful login', async () => {
  let resolve!: (value: null) => void;
  vi.mocked(api.getSession).mockReturnValue(new Promise(r => { resolve = r; }));
  vi.mocked(api.login).mockResolvedValue(user);
  mount();
  fireEvent.click(screen.getByRole('button', { name: '测试登录' }));
  await screen.findByText('私有书库');
  await act(async () => resolve(null));
  await waitFor(() => expect(screen.getByText('私有书库')).toBeInTheDocument());
});
it('keeps the anonymous setup-status cache while clearing other identity-scoped caches', async () => {
  const client = new QueryClient();
  const setupStatus = { initialized: true };
  client.setQueryData(setupStatusQueryKey, setupStatus);
  client.setQueryData(['books', 'private'], [{ id: 'previous-user-book' }]);
  client.getMutationCache().build(client, { mutationKey: ['private-write'], mutationFn: async () => undefined });
  vi.mocked(api.getSession).mockResolvedValue(null);
  vi.mocked(api.login).mockResolvedValue(user);

  mount(client);
  fireEvent.click(await screen.findByRole('button', { name: '测试登录' }));
  await screen.findByText('私有书库');

  expect(client.getQueryData(setupStatusQueryKey)).toEqual(setupStatus);
  expect(client.getQueryData(['books', 'private'])).toBeUndefined();
  expect(client.getMutationCache().getAll()).toHaveLength(0);
});
it('keeps the pending setup check alive while session restoration resolves first', async () => {
  let resolveSession!: (value: typeof user | null) => void;
  let resolveSetupStatus!: (value: { initialized: boolean }) => void;
  const getSetupStatus = vi.mocked(api.getSetupStatus);
  vi.mocked(api.getSession).mockReturnValue(new Promise(resolve => { resolveSession = resolve; }));
  getSetupStatus.mockReturnValue(new Promise(resolve => { resolveSetupStatus = resolve; }));

  mountSetupFlow();
  expect(await screen.findByRole('status', { name: '正在确认系统初始化状态' })).toBeInTheDocument();
  expect(getSetupStatus).toHaveBeenCalledTimes(1);

  await act(async () => resolveSession(user));
  expect(getSetupStatus).toHaveBeenCalledTimes(1);

  await act(async () => resolveSetupStatus({ initialized: true }));
  expect(await screen.findByText('私有书库')).toBeInTheDocument();
  expect(screen.queryByRole('status', { name: '正在确认系统初始化状态' })).not.toBeInTheDocument();
  expect(getSetupStatus).toHaveBeenCalledTimes(1);
});
it('ignores demo identity in storage during a real session check', async () => {
  sessionStorage.setItem('humite-demo-session', JSON.stringify(user));
  vi.mocked(api.getSession).mockResolvedValue(null);
  mount();
  await screen.findByRole("heading", {level: 1, name: "401"});
  expect(screen.queryByText('私有书库')).not.toBeInTheDocument();
});

it('leaves the first-login password route when the session refresh reports a completed change', async () => {
  const session = vi.mocked(api.getSession).mockResolvedValue({ ...user, mustChangePassword: true });
  render(<QueryClientProvider client={new QueryClient()}><MemoryRouter initialEntries={['/change-password']}><AuthProvider><Routes>
    <Route path="/change-password" element={<RequireAuth passwordChangeOnly><p>首次改密</p></RequireAuth>} />
    <Route path="/library" element={<p>已进入书库</p>} />
  </Routes></AuthProvider></MemoryRouter></QueryClientProvider>);

  expect(await screen.findByText('首次改密')).toBeInTheDocument();
  session.mockResolvedValue(user);
  fireEvent(window, new Event('focus'));
  expect(await screen.findByText('已进入书库')).toBeInTheDocument();
  expect(screen.queryByText('首次改密')).not.toBeInTheDocument();
});

it('updates session failure message reactively when site locale changes live inside I18nProvider', async () => {
  const { I18nProvider, useI18n } = await import('../i18n/I18nContext');
  vi.mocked(api.getSession).mockRejectedValue(new TypeError(''));
  function SwitchLocaleButton() {
    const { setGuestLocale } = useI18n();
    return <button type="button" onClick={() => setGuestLocale('en')}>Switch to EN</button>;
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <AuthProvider>
          <I18nProvider browserLanguagesOverride={['zh-CN']}>
            <SwitchLocaleButton />
            <RequireAuth><p>Private</p></RequireAuth>
          </I18nProvider>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );

  expect(await screen.findByText(/暂时无法连接书库服务/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Switch to EN' }));
  expect(await screen.findByText(/Temporarily unable to connect to the library service/)).toBeInTheDocument();
});

it('keeps user null during pending 2FA challenge and prevents late bootstrap overwrites on verify or completeTwoFactorLogin', async () => {
  let resolveLateBootstrap!: (value: null) => void;
  vi.mocked(api.getSession).mockReturnValue(new Promise(r => { resolveLateBootstrap = r; }));
  vi.mocked(api.login).mockResolvedValue({ requiresTwoFactor: true, bound: true, enrollmentRequired: false });
  vi.mocked(api.verifyLoginTwoFactor).mockResolvedValue(user);

  const client = new QueryClient();
  client.setQueryData(['books', 'private'], [{ id: 'stale-book' }]);
  mount(client);

  fireEvent.click(screen.getByRole('button', { name: '测试登录' }));
  await waitFor(() => expect(api.login).toHaveBeenCalled());
  expect(screen.queryByText('私有书库')).not.toBeInTheDocument();
  expect(sessionStorage.getItem('humite-demo-session')).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: '完成二次验证' }));
  await screen.findByText('私有书库');
  expect(client.getQueryData(['books', 'private'])).toBeUndefined();

  await act(async () => resolveLateBootstrap(null));
  expect(screen.getByText('私有书库')).toBeInTheDocument();
});

it('completes enrollment login via completeTwoFactorLogin and blocks late bootstrap overwrites', async () => {
  let resolveLateBootstrap!: (value: null) => void;
  vi.mocked(api.getSession).mockReturnValue(new Promise(r => { resolveLateBootstrap = r; }));
  vi.mocked(api.login).mockResolvedValue({ requiresTwoFactor: true, bound: false, enrollmentRequired: true });

  mount();
  fireEvent.click(screen.getByRole('button', { name: '测试登录' }));
  await waitFor(() => expect(api.login).toHaveBeenCalled());
  expect(screen.queryByText('私有书库')).not.toBeInTheDocument();

  fireEvent.click(screen.getByRole('button', { name: '完成绑定登录' }));
  await screen.findByText('私有书库');

  await act(async () => resolveLateBootstrap(null));
  expect(screen.getByText('私有书库')).toBeInTheDocument();
});
