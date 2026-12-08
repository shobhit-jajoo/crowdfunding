// FundTrace API client. The access token lives in memory only (not localStorage) — safer against XSS.
// The refresh token is an httpOnly cookie the browser sends automatically. On a 401 we silently
// refresh once and retry. In dev, Vite proxies /api -> backend:4000.
const BASE = '/api';

let accessToken = null;
export const setAccessToken = (t) => { accessToken = t; };
export const authHeader = () => (accessToken ? { Authorization: `Bearer ${accessToken}` } : {});
export const clearAccessToken = () => { accessToken = null; };

let refreshing = null; // dedupe concurrent refreshes

async function rawFetch(path, { method = 'GET', body, auth = true } = {}) {
  const isForm = typeof FormData !== 'undefined' && body instanceof FormData;
  return fetch(`${BASE}${path}`, {
    method,
    credentials: 'include',
    headers: {
      ...(isForm ? {} : { 'Content-Type': 'application/json' }), // browser sets the multipart boundary
      ...(auth && accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
    },
    body: isForm ? body : body ? JSON.stringify(body) : undefined,
  });
}

function parse(res) {
  return res.text().then((t) => {
    const data = t ? JSON.parse(t) : null;
    if (!res.ok) {
      const err = new Error(data?.error || `Request failed (${res.status})`);
      err.status = res.status;
      err.details = data?.details;
      err.code = data?.details?.code;
      throw err;
    }
    return data;
  });
}

// Try to refresh the access token using the httpOnly cookie. Returns { user, accessToken } or null.
export async function tryRefresh() {
  if (!refreshing) {
    refreshing = rawFetch('/auth/refresh', { method: 'POST', auth: false })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data?.accessToken) setAccessToken(data.accessToken); return data; })
      .catch(() => null)
      .finally(() => { refreshing = null; });
  }
  return refreshing;
}

async function request(path, opts = {}) {
  let res = await rawFetch(path, opts);
  // One silent refresh-and-retry on 401 (but never for the auth endpoints themselves).
  if (res.status === 401 && opts.auth !== false && !path.startsWith('/auth/')) {
    const refreshed = await tryRefresh();
    if (refreshed) res = await rawFetch(path, opts);
  }
  return parse(res);
}

export const api = {
  get: (p) => request(p),
  post: (p, body) => request(p, { method: 'POST', body }),
  patch: (p, body) => request(p, { method: 'PATCH', body }),
  del: (p) => request(p, { method: 'DELETE' }),
  upload: (p, formData) => request(p, { method: 'POST', body: formData }),
};
