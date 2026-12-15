export async function apiRequest(url, options = {}) {
  const { headers = {}, ...rest } = options;
  const res = await fetch(url, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...headers
    }
  });
  const text = await res.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { error: text };
  }
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  get: (url, headers) => apiRequest(url, { method: 'GET', headers }),
  post: (url, body, headers) => apiRequest(url, { method: 'POST', body: JSON.stringify(body), headers }),
  patch: (url, body, headers) => apiRequest(url, { method: 'PATCH', body: JSON.stringify(body), headers }),
  put: (url, body, headers) => apiRequest(url, { method: 'PUT', body: JSON.stringify(body), headers })
};
