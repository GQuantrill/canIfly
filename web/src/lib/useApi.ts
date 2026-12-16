import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../api/client';

export interface ApiState<T> {
  data: T | null;
  /** The server's error code (or 'network'), when the last load failed. */
  error: string | null;
  loading: boolean;
  reload: () => void;
}

/** GET `path` (null = don't load). State only changes in promise callbacks. */
export function useApi<T>(path: string | null): ApiState<T> {
  const [state, setState] = useState<{ key: string | null; data: T | null; error: string | null }>({ key: null, data: null, error: null });
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (path === null) return;
    let live = true;
    const key = `${path}#${tick}`;
    api<T>(path)
      .then((data) => { if (live) setState({ key, data, error: null }); })
      .catch((err) => { if (live) setState((s) => ({ key, data: s.data, error: errorCode(err) })); });
    return () => { live = false; };
  }, [path, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  const loading = path !== null && state.key !== `${path}#${tick}`;
  return { data: state.data, error: loading ? null : state.error, loading, reload };
}

export function errorCode(err: unknown): string {
  if (err instanceof ApiError) return err.code ?? (err.status === 404 ? 'not_found' : `http_${err.status}`);
  return 'network';
}
