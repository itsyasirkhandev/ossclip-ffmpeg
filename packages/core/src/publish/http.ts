export interface TimedFetchOptions {
  fetchImpl: typeof fetch;
  url: string;
  method: string;
  headers?: Record<string, string>;
  body?: BodyInit;
  timeoutMs: number;
  unreachableLabel: string;
}

export async function fetchTextWithTimeout(
  opts: TimedFetchOptions,
): Promise<{ ok: boolean; status: number; text: string }> {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeoutMs);
  let res: Response;
  try {
    res = await opts.fetchImpl(opts.url, {
      method: opts.method,
      headers: opts.headers,
      body: opts.body,
      signal: ac.signal,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new Error(`${opts.unreachableLabel}: ${reason}`, { cause: err });
  } finally {
    clearTimeout(timer);
  }
  return { ok: res.ok, status: res.status, text: await res.text() };
}
