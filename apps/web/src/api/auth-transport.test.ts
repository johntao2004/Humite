// 覆盖功能接口误报 401、会话复核及网络失败，防止不确定响应清除有效身份。
// Covers feature-level 401s, session confirmation and network failures so uncertain responses do not clear valid identity.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = { id: 'owner', username: 'owner', role: 'OWNER', mustChangePassword: false };
let api: typeof import('./client').api;
let fetchMock: ReturnType<typeof vi.fn>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
beforeEach(async () => {
  vi.resetModules();
  vi.stubEnv('VITE_DEMO_MODE', 'false');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  api = (await import('./client')).api;
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('real authentication transport', () => {
  it('preserves structured 500 diagnostics but does not expose an arbitrary proxy response', async () => {
    const { request } = await import('./client');
    fetchMock.mockResolvedValueOnce(json({type:'urn:humite:error:internal_error', code:'INTERNAL_ERROR', detail:'请管理员凭请求标识查询服务日志。', traceId:'b91b190b-411b-47ad-90af-a71c14def482'},500));
    await expect(request('/auth/permissions')).rejects.toMatchObject({status:500, code:'INTERNAL_ERROR', traceId:'b91b190b-411b-47ad-90af-a71c14def482', message:'请管理员凭请求标识查询服务日志。'});
    fetchMock.mockResolvedValueOnce(new Response('private proxy paths and secret', {status:502, headers:{'X-Request-ID':'proxy-request-12345'}}));
    await expect(request('/auth/permissions')).rejects.toMatchObject({status:502, code:'HTTP_502', traceId:'proxy-request-12345', message:'书库服务暂时不可用，请稍后重试。'});
  });
  it('distinguishes an anonymous session from an unavailable service', async () => {
    fetchMock.mockResolvedValueOnce(json({}, 401)).mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }));
    await expect(api.getSession()).resolves.toBeNull();
    await expect(api.getSession()).rejects.toThrow('书库服务暂时不可用');
  });
  it('keeps a valid session when a feature endpoint unexpectedly returns 401', async () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    fetchMock.mockResolvedValueOnce(json({ detail: '接口暂时不可用' }, 401))
      .mockResolvedValueOnce(json(session));
    await expect(api.listBookKnowledge()).rejects.toThrow('接口暂时不可用');
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/auth/session');
    expect(dispatch).not.toHaveBeenCalled();
  });
  it('expires the session only after the session endpoint confirms 401', async () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    fetchMock.mockResolvedValueOnce(json({}, 401)).mockResolvedValueOnce(json({}, 401));
    await expect(api.listBookKnowledge()).rejects.toThrow();
    expect(dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'humite:session-expired' }));
  });
  it('keeps the session when expiry confirmation is unavailable', async () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    fetchMock.mockResolvedValueOnce(json({}, 401)).mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(api.listBookKnowledge()).rejects.toThrow();
    expect(dispatch).not.toHaveBeenCalled();
  });
  it('reports a disconnected CSRF endpoint without submitting credentials', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(api.login('owner', 'example')).rejects.toThrow('无法连接书库服务');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it('preserves incorrect-password feedback', async () => {
    fetchMock.mockResolvedValueOnce(json({ token: 'first' }))
      .mockResolvedValueOnce(json({ detail: '用户名或密码不正确。' }, 401));
    await expect(api.login('owner', 'example')).rejects.toThrow('用户名或密码不正确。');
  });
  it('refreshes a rejected CSRF token once and clears it after login', async () => {
    fetchMock.mockResolvedValueOnce(json({ token: 'old' })).mockResolvedValueOnce(json({}, 403))
      .mockResolvedValueOnce(json({ token: 'new' })).mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(json({ token: 'logout' })).mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(api.login('owner', 'example')).resolves.toEqual(session);
    await api.logout();
    expect(fetchMock.mock.calls[3][1].headers['X-XSRF-TOKEN']).toBe('new');
    expect(fetchMock.mock.calls[5][1].headers['X-XSRF-TOKEN']).toBe('logout');
  });
  it('sends only the new password for a verified temporary login', async () => {
    fetchMock.mockResolvedValueOnce(json({ token: 'change-password' })).mockResolvedValueOnce(json(session));
    await expect(api.changePassword({ newPassword: 'new-password' })).resolves.toEqual(session);
    expect(fetchMock.mock.calls[1][0]).toBe('/api/v1/auth/password');
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: 'PUT',
      headers: { 'X-XSRF-TOKEN': 'change-password' },
      body: JSON.stringify({ newPassword: 'new-password' }),
    });
  });
  it('times out authentication with a relevant message and does not replay login', async () => {
    vi.useFakeTimers();
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), ms);
      return controller.signal;
    });
    fetchMock.mockImplementation((_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
    const result = expect(api.login('owner', 'example')).rejects.toThrow('连接书库服务超时');
    await vi.advanceTimersByTimeAsync(15_000);
    await result;
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.restoreAllMocks();
  });

  it('sends X-Humite-Locale header and formats fallback/network errors in English when active locale is en', async () => {
    const { setActiveLocale } = await import('../i18n/active-locale');
    setActiveLocale('en');
    fetchMock.mockResolvedValueOnce(json({ token: 'csrf-en' }))
      .mockResolvedValueOnce(new Response('Bad gateway', { status: 502 }));
    await expect(api.login('owner', 'example')).rejects.toThrow(
      'The library service is temporarily unavailable. Please try again later.',
    );
    expect(fetchMock.mock.calls[0][1].headers).toMatchObject({ 'X-Humite-Locale': 'en' });
    expect(fetchMock.mock.calls[1][1].headers).toMatchObject({ 'X-Humite-Locale': 'en' });

    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(api.getSession()).rejects.toThrow('Unable to connect to the library service');
    setActiveLocale('zh-CN');
  });

  it('fetches recovery options and submits 2FA password reset without triggering session-expired on 401/429', async () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    fetchMock
      .mockResolvedValueOnce(json({ mailEnabled: false, twoFactorConfigured: true }))
      .mockResolvedValueOnce(json({ token: 'recovery-csrf' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(json({ detail: '验证码无效。', code: 'TWO_FACTOR_INVALID' }, 401))
      .mockResolvedValueOnce(json({ detail: '尝试过于频繁。', code: 'TWO_FACTOR_RATE_LIMITED' }, 429));

    await expect(api.recoveryOptions()).resolves.toEqual({ mailEnabled: false, twoFactorConfigured: true });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/auth/recovery/options');

    await expect(
      api.resetPasswordWithTwoFactor({
        username: 'member',
        code: '123456',
        recovery: false,
        newPassword: 'NewStrongPassword!1',
      }),
    ).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[2][0]).toBe('/api/v1/auth/recovery/two-factor/reset');
    expect(fetchMock.mock.calls[2][1]).toMatchObject({
      method: 'POST',
      headers: expect.objectContaining({ 'X-XSRF-TOKEN': 'recovery-csrf', 'X-Humite-Locale': 'zh-CN' }),
    });

    await expect(
      api.resetPasswordWithTwoFactor({
        username: 'member',
        code: '000000',
        recovery: false,
        newPassword: 'NewStrongPassword!1',
      }),
    ).rejects.toMatchObject({ status: 401, code: 'TWO_FACTOR_INVALID' });

    await expect(
      api.resetPasswordWithTwoFactor({
        username: 'member',
        code: '000000',
        recovery: false,
        newPassword: 'NewStrongPassword!1',
      }),
    ).rejects.toMatchObject({ status: 429, code: 'TWO_FACTOR_RATE_LIMITED' });

    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('handles two-step login 2FA challenge, CSRF rotation, enrollment, cancel, and 401 isolation', async () => {
    const dispatch = vi.spyOn(window, 'dispatchEvent');
    fetchMock
      .mockResolvedValueOnce(json({ token: 'csrf-login' }))
      .mockResolvedValueOnce(json({ requiresTwoFactor: true, bound: true, enrollmentRequired: false }))
      .mockResolvedValueOnce(json({ token: 'csrf-pending-verify' }))
      .mockResolvedValueOnce(json(session))
      .mockResolvedValueOnce(json({ token: 'csrf-enroll' }))
      .mockResolvedValueOnce(json({ id: 'enr-1', secret: 'SECRETKEY', uri: 'otpauth://totp/Humite', expiresAt: 999999 }))
      .mockResolvedValueOnce(json({ recoveryCodes: ['CODE-1'], user: session }))
      .mockResolvedValueOnce(json({ token: 'csrf-after-confirm' }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(json({ token: 'csrf-expired-verify' }))
      .mockResolvedValueOnce(json({ detail: '登录验证已过期，请重新登录。', code: 'TWO_FACTOR_LOGIN_EXPIRED' }, 401));

    await expect(api.login('owner', 'pw')).resolves.toEqual({
      requiresTwoFactor: true,
      bound: true,
      enrollmentRequired: false,
    });

    await expect(api.verifyLoginTwoFactor('123456', false)).resolves.toEqual(session);
    expect(fetchMock.mock.calls[2][0]).toBe('/api/v1/auth/csrf');
    expect(fetchMock.mock.calls[3][0]).toBe('/api/v1/auth/login/two-factor/verify');
    expect(fetchMock.mock.calls[3][1].headers['X-XSRF-TOKEN']).toBe('csrf-pending-verify');

    await expect(api.beginLoginTwoFactorEnrollment()).resolves.toMatchObject({ id: 'enr-1', secret: 'SECRETKEY' });
    expect(fetchMock.mock.calls[4][0]).toBe('/api/v1/auth/csrf');
    expect(fetchMock.mock.calls[5][0]).toBe('/api/v1/auth/login/two-factor/enrollment');

    await expect(api.confirmLoginTwoFactorEnrollment('enr-1', '654321')).resolves.toEqual({
      recoveryCodes: ['CODE-1'],
      user: session,
    });
    expect(fetchMock.mock.calls[6][0]).toBe('/api/v1/auth/login/two-factor/confirm');
    expect(fetchMock.mock.calls[6][1].headers['X-XSRF-TOKEN']).toBe('csrf-enroll');

    await expect(api.cancelLoginTwoFactor()).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[7][0]).toBe('/api/v1/auth/csrf');
    expect(fetchMock.mock.calls[8][0]).toBe('/api/v1/auth/login/two-factor/cancel');

    await expect(api.verifyLoginTwoFactor('111111', false)).rejects.toMatchObject({
      status: 401,
      code: 'TWO_FACTOR_LOGIN_EXPIRED',
    });
    expect(fetchMock).toHaveBeenCalledTimes(11);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('fetches and updates admin login two-factor policy', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ enabled: false, configured: true, revision: 0 }))
      .mockResolvedValueOnce(json({ token: 'csrf-policy' }))
      .mockResolvedValueOnce(json({ enabled: true, configured: true, revision: 1 }));

    await expect(api.loginTwoFactorPolicy()).resolves.toEqual({ enabled: false, configured: true, revision: 0 });
    await expect(api.saveLoginTwoFactorPolicy(true, 0)).resolves.toEqual({ enabled: true, configured: true, revision: 1 });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/v1/users/login-two-factor-policy');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/v1/users/login-two-factor-policy');
    expect(fetchMock.mock.calls[2][1]).toMatchObject({
      method: 'PUT',
      headers: expect.objectContaining({ 'X-XSRF-TOKEN': 'csrf-policy' }),
      body: JSON.stringify({ enabled: true, revision: 0 }),
    });
  });
});
