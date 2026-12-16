const BASE = import.meta.env.VITE_API_URL ?? '';

// A 401 means the session is gone. AuthProvider registers a handler that drops
// back to the landing page.
let unauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(fn: (() => void) | null): void {
  unauthorizedHandler = fn;
}

/** A non-2xx answer. `code` is the server's `error` field. */
export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  /** The parsed JSON error body, for codes that carry details. */
  readonly body: unknown;
  constructor(path: string, status: number, body: unknown) {
    super(`API ${path} -> ${status}`);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
    if (body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string') {
      this.code = (body as { error: string }).error;
    }
  }
}

export async function api<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: 'include',
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
  });
  if (!res.ok) {
    let body: unknown;
    try { body = await res.json(); } catch { /* no JSON body */ }
    if (res.status === 401) unauthorizedHandler?.();
    throw new ApiError(path, res.status, body);
  }
  if (res.status === 204 || res.headers.get('content-length') === '0') return undefined as T;
  return res.json() as Promise<T>;
}

export const apiUrl = (path: string) => `${BASE}${path}`;
