import assert from 'node:assert/strict';

export class CookieJar {
  constructor() {
    this.cookies = new Map();
  }

  updateFromHeaders(headers) {
    const setCookies = typeof headers.getSetCookie === 'function'
      ? headers.getSetCookie()
      : [];
    for (const raw of setCookies) {
      const [pair, ...attrs] = raw.split(';');
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      const maxAgeAttr = attrs.find((a) => a.trim().toLowerCase().startsWith('max-age='));
      const maxAge = maxAgeAttr ? Number(maxAgeAttr.trim().slice('max-age='.length)) : null;
      if (value === '' || maxAge === 0) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, value);
      }
    }
  }

  get(name) {
    return this.cookies.get(name);
  }

  set(name, value) {
    this.cookies.set(name, value);
  }

  delete(name) {
    this.cookies.delete(name);
  }

  clear() {
    this.cookies.clear();
  }

  toHeader() {
    if (this.cookies.size === 0) return '';
    return Array.from(this.cookies.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join('; ');
  }
}

export class HttpClient {
  constructor(baseUrl, { locale = 'en' } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.locale = locale;
    this.jar = new CookieJar();
    this.csrfToken = null;
    this.csrfHeaderName = 'X-XSRF-TOKEN';
  }

  cloneEmpty() {
    return new HttpClient(this.baseUrl, { locale: this.locale });
  }

  setLocale(locale) {
    this.locale = locale;
  }

  async refreshCsrf() {
    const res = await this.rawRequest('GET', '/api/v1/auth/csrf', { autoCsrf: false });
    if (!res.ok) {
      throw new Error(`Failed to fetch CSRF token: HTTP ${res.status} ${res.text}`);
    }
    this.csrfToken = res.json?.token || this.jar.get('XSRF-TOKEN') || null;
    this.csrfHeaderName = res.json?.headerName || 'X-XSRF-TOKEN';
    return this.csrfToken;
  }

  async rawRequest(method, path, { body, headers = {}, autoCsrf = true, rawBody } = {}) {
    const upper = method.toUpperCase();
    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(upper);

    if (isMutating && autoCsrf && !this.csrfToken) {
      await this.refreshCsrf();
    }

    const reqHeaders = new Headers();
    if (this.locale) {
      reqHeaders.set('X-Humite-Locale', this.locale);
    }
    const cookieHeader = this.jar.toHeader();
    if (cookieHeader) {
      reqHeaders.set('Cookie', cookieHeader);
    }
    if (isMutating && autoCsrf) {
      const token = this.jar.get('XSRF-TOKEN') || this.csrfToken;
      if (token) {
        reqHeaders.set(this.csrfHeaderName, token);
      }
    }

    let payload;
    if (rawBody !== undefined) {
      payload = rawBody;
    } else if (body !== undefined) {
      reqHeaders.set('Content-Type', 'application/json');
      payload = JSON.stringify(body);
    }

    // Never send X-Forwarded-For / Forwarded / X-Real-IP unless caller explicitly supplies them.
    for (const [k, v] of Object.entries(headers)) {
      if (v === undefined || v === null) {
        reqHeaders.delete(k);
      } else {
        reqHeaders.set(k, String(v));
      }
    }

    const response = await fetch(`${this.baseUrl}${path}`, {
      method: upper,
      headers: reqHeaders,
      body: payload,
      redirect: 'manual',
    });

    this.jar.updateFromHeaders(response.headers);
    const xsrfCookie = this.jar.get('XSRF-TOKEN');
    if (xsrfCookie) {
      this.csrfToken = xsrfCookie;
    }

    const text = await response.text();
    let json = null;
    if (text) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }

    return {
      status: response.status,
      ok: response.ok,
      headers: response.headers,
      contentType: response.headers.get('content-type') || '',
      cacheControl: response.headers.get('cache-control') || '',
      text,
      json,
    };
  }

  async request(method, path, options = {}) {
    const upper = method.toUpperCase();
    const isMutating = !['GET', 'HEAD', 'OPTIONS'].includes(upper);
    let res = await this.rawRequest(method, path, options);

    if (
      options.autoCsrf !== false &&
      isMutating &&
      res.status === 403 &&
      res.json?.code === 'ACCESS_DENIED'
    ) {
      await this.refreshCsrf();
      res = await this.rawRequest(method, path, options);
    }

    // Automatically refresh CSRF after endpoints known to rotate session/CSRF state.
    if (
      res.ok &&
      [
        '/api/v1/auth/setup',
        '/api/v1/auth/login',
        '/api/v1/auth/logout',
        '/api/v1/auth/password',
        '/api/v1/auth/login/two-factor/verify',
        '/api/v1/auth/login/two-factor/confirm',
      ].includes(path)
    ) {
      await this.refreshCsrf();
    }
    return res;
  }

  get(path, options) {
    return this.request('GET', path, options);
  }

  post(path, body, options = {}) {
    return this.request('POST', path, { ...options, body });
  }

  put(path, body, options = {}) {
    return this.request('PUT', path, { ...options, body });
  }

  patch(path, body, options = {}) {
    return this.request('PATCH', path, { ...options, body });
  }

  delete(path, body, options = {}) {
    return this.request('DELETE', path, body === undefined ? options : { ...options, body });
  }
}

export function assertStatus(res, expectedStatus, context = '') {
  const prefix = context ? `${context}: ` : '';
  assert.equal(
    res.status,
    expectedStatus,
    `${prefix}Expected HTTP ${expectedStatus}, got ${res.status} (${res.text})`,
  );
}

export function assertProblem(res, expectedStatuses, expectedCodes = null, context = '') {
  const statuses = Array.isArray(expectedStatuses) ? expectedStatuses : [expectedStatuses];
  const prefix = context ? `${context}: ` : '';
  assert.ok(
    statuses.includes(res.status),
    `${prefix}Expected Problem status in [${statuses.join(', ')}], got ${res.status} (${res.text})`,
  );
  assert.ok(
    res.contentType.includes('application/problem+json') || res.contentType.includes('application/json'),
    `${prefix}Expected problem+json content-type, got "${res.contentType}"`,
  );
  assert.ok(res.json && typeof res.json === 'object', `${prefix}Expected JSON Problem body, got: ${res.text}`);
  assert.equal(res.json.status, res.status, `${prefix}Problem body status mismatch`);
  assert.ok(typeof res.json.code === 'string' && res.json.code.length > 0, `${prefix}Missing Problem.code`);
  assert.ok(typeof res.json.detail === 'string' && res.json.detail.length > 0, `${prefix}Missing Problem.detail`);
  if (expectedCodes) {
    const codes = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
    assert.ok(
      codes.includes(res.json.code),
      `${prefix}Expected Problem.code in [${codes.join(', ')}], got "${res.json.code}" (${res.json.detail})`,
    );
  }
  return res.json;
}

export function assertNoStore(res, context = '') {
  const prefix = context ? `${context}: ` : '';
  assert.ok(
    res.cacheControl.toLowerCase().includes('no-store'),
    `${prefix}Expected Cache-Control containing "no-store", got "${res.cacheControl}"`,
  );
}

export function assertUnverifiedExpiry(statusObj, context = '') {
  const prefix = context ? `${context}: ` : '';
  assert.ok(
    !statusObj.expiresAt,
    `${prefix}Expected falsy expiresAt (0 or null) when unverified, got ${JSON.stringify(statusObj.expiresAt)}`,
  );
}

export function parseExpiryMs(expiresAt) {
  if (typeof expiresAt === 'number') return expiresAt;
  if (typeof expiresAt === 'string' && expiresAt.trim()) {
    const num = Number(expiresAt);
    if (!Number.isNaN(num)) return num;
    const parsed = Date.parse(expiresAt);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}
