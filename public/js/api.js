export class ApiError extends Error {
  constructor(status, payload) {
    const err = payload?.error || {};
    super(err.message || `HTTP ${status}`);
    this.status = status;
    this.code = err.code || 'HTTP_ERROR';
    this.detail = err;
  }
}

async function request(path, { method = 'GET', body, raw, contentType } = {}) {
  const headers = {};
  let payload;
  if (raw) {
    headers['Content-Type'] = contentType || 'application/octet-stream';
    payload = raw;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const base = (typeof window !== 'undefined' && window.__API_BASE__) || '';
  const res = await fetch(`${base}${path}`, { method, headers, body: payload, credentials: base ? 'include' : 'same-origin' });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

export const api = {
  get: (p) => request(p),
  post: (p, body) => request(p, { method: 'POST', body }),
  put: (p, body) => request(p, { method: 'PUT', body }),
  del: (p) => request(p, { method: 'DELETE' }),
  upload: (p, file) => request(p, { method: 'POST', raw: file, contentType: file.type }),
};
