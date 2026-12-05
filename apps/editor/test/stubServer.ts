import { vi } from "vitest";

export type StubServerCall = {
  url: string;
  method: string;
  contentType: string | null;
  body: unknown;
};

export type RouteAnswer = { status: number; json: unknown };

function parseInitBody(init: RequestInit | undefined): unknown {
  if (!init || typeof init.body !== "string") return undefined;
  return JSON.parse(init.body);
}

function readContentType(init: RequestInit | undefined): string | null {
  if (!init || !init.headers) return null;
  const headers = init.headers as Record<string, string>;
  return headers["content-type"] ?? null;
}

function resolveRoute(
  routes: Record<string, (body: unknown) => RouteAnswer>,
  key: string,
  body: unknown,
): RouteAnswer {
  const route = routes[key];
  return route ? route(body) : { status: 404, json: { error: "no route" } };
}

export function stubServer(
  routes: Record<string, (body: unknown) => RouteAnswer>,
): StubServerCall[] {
  const calls: StubServerCall[] = [];
  global.fetch = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init && init.method ? init.method : "GET";
    const body = parseInitBody(init);
    calls.push({ url, method, contentType: readContentType(init), body });
    const res = resolveRoute(routes, `${method} ${url}`, body);
    return { ok: res.status < 400, status: res.status, json: async () => res.json } as Response;
  }) as unknown as typeof fetch;
  return calls;
}
