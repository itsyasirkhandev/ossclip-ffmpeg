import { basename } from "node:path";
import { z } from "zod/v4";
import { fetchTextWithTimeout } from "./http";
import type {
  PublishPost,
  PublishProvider,
  PublishReceipt,
  PublishRequest,
  PublishTarget,
  PublishWhen,
} from "./provider";

export const PostizIntegrationSchema = z.object({
  id: z.string(),
  name: z.string(),
  identifier: z.string(),
  disabled: z.boolean().optional(),
});
export const PostizIntegrationsSchema = z.array(PostizIntegrationSchema);

export const PostizUploadSchema = z.object({
  id: z.string(),
  path: z.string(),
});
export type PostizUpload = z.infer<typeof PostizUploadSchema>;

export function parseIntegrations(json: unknown): PublishTarget[] {
  const parsed = PostizIntegrationsSchema.parse(json);
  return parsed
    .filter((i) => i.disabled !== true)
    .map((i) => ({ id: i.id, provider: i.identifier, name: i.name }));
}

export type PostsPayloadMedia =
  | { media: PostizUpload; defaultVideoPath?: undefined }
  | { media: ReadonlyMap<string, PostizUpload>; defaultVideoPath: string };

export function buildPostsPayload(
  args: {
    posts: PublishPost[];
    when: PublishWhen;
    dateIso: string;
  } & PostsPayloadMedia,
): Record<string, unknown> {
  const byPath =
    args.media instanceof Map ? (args.media as ReadonlyMap<string, PostizUpload>) : null;
  const single = byPath === null ? (args.media as PostizUpload) : null;
  const uploadFor = (p: PublishPost): PostizUpload => {
    if (single !== null) {
      if (p.videoPath !== undefined) {
        throw new Error(
          `post for ${p.target.provider} carries its own videoPath but buildPostsPayload got a single upload — pass the media map`,
        );
      }
      return single;
    }
    const path = p.videoPath ?? args.defaultVideoPath;
    const upload = path === undefined ? undefined : byPath!.get(path);
    if (upload === undefined) throw new Error(`no upload for media path ${path}`);
    return upload;
  };
  return {
    type: args.when.kind === "now" ? "now" : "schedule",
    date: args.when.kind === "at" ? args.when.iso : args.dateIso,
    shortLink: false,
    tags: [],
    posts: args.posts.map((p) => {
      const upload = uploadFor(p);
      return {
        integration: { id: p.target.id },
        value: [{ content: p.caption, image: [{ id: upload.id, path: upload.path }] }],
        settings: {
          __type: p.target.provider,
          ...(p.title !== undefined ? { title: p.title } : {}),
          ...(p.target.provider === "youtube" ? { type: p.youtubePrivacy ?? "private" } : {}),
          ...(p.target.provider === "instagram" ? { post_type: "post" } : {}),
        },
      };
    }),
  };
}

export function extractPostIds(json: unknown): string[] {
  const items = Array.isArray(json)
    ? json
    : typeof json === "object" &&
        json !== null &&
        Array.isArray((json as { posts?: unknown }).posts)
      ? (json as { posts: unknown[] }).posts
      : [json];
  const ids: string[] = [];
  for (const item of items) {
    if (typeof item === "object" && item !== null) {
      const id =
        (item as { id?: unknown; postId?: unknown }).id ?? (item as { postId?: unknown }).postId;
      if (typeof id === "string") ids.push(id);
    }
  }
  return ids;
}

export function postizApiBase(url: string): string {
  const trimmed = url.replace(/\/+$/, "");
  return trimmed.endsWith("/api/public/v1") ? trimmed : `${trimmed}/api/public/v1`;
}

export class PostizHttpError extends Error {
  constructor(
    readonly method: string,
    readonly path: string,
    readonly status: number,
    bodySnippet: string,
  ) {
    const hint =
      status === 401 || status === 403
        ? " — Postiz rejected the API key (Settings → Public API in your Postiz instance)"
        : status === 413
          ? " — the upload was refused as too large. A reverse proxy in front of Postiz is the" +
            " usual cause (Cloudflare's free plan caps proxied uploads at 100MB); point" +
            " postizUrl at the instance directly (its LAN/VPN address) or raise the proxy's limit"
          : status === 429
            ? " — Postiz rate limit (90 posts/hour per self-hosted instance)"
            : "";
    super(
      `Postiz ${method} ${path} failed: ${status}${hint}${bodySnippet ? `\n${bodySnippet}` : ""}`,
    );
    this.name = "PostizHttpError";
  }
}

export interface PostizProviderOptions {
  baseUrl: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const BODY_SNIPPET_CHARS = 300;

export function createPostizProvider(opts: PostizProviderOptions): PublishProvider {
  const base = postizApiBase(opts.baseUrl);
  const fetchImpl = opts.fetchImpl ?? fetch;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  const request = async (
    method: string,
    path: string,
    body?: BodyInit,
    headers?: Record<string, string>,
  ): Promise<unknown> => {
    const res = await fetchTextWithTimeout({
      fetchImpl,
      url: `${base}${path}`,
      method,
      headers: { Authorization: opts.apiKey, ...headers },
      body,
      timeoutMs,
      unreachableLabel: `Postiz ${method} ${path} unreachable at ${base}`,
    });
    if (!res.ok) {
      throw new PostizHttpError(method, path, res.status, res.text.slice(0, BODY_SNIPPET_CHARS));
    }
    try {
      return res.text.length > 0 ? JSON.parse(res.text) : null;
    } catch {
      throw new Error(
        `Postiz ${method} ${path} answered non-JSON: ${res.text.slice(0, BODY_SNIPPET_CHARS)}`,
      );
    }
  };

  return {
    name: "postiz",
    async listTargets(): Promise<PublishTarget[]> {
      return parseIntegrations(await request("GET", "/integrations"));
    },
    async publish(req: PublishRequest): Promise<PublishReceipt> {
      const { openAsBlob } = await import("node:fs");
      const paths = [...new Set(req.posts.map((p) => p.videoPath ?? req.videoPath))];
      const uploads = new Map<string, PostizUpload>();
      for (const path of paths) {
        const blob = await openAsBlob(path, { type: "video/mp4" });
        const fileName = basename(path);
        const form = new FormData();
        form.append("file", new File([blob], fileName, { type: "video/mp4" }), fileName);
        try {
          uploads.set(path, PostizUploadSchema.parse(await request("POST", "/upload", form)));
        } catch (err) {
          throw new Error(
            `${err instanceof Error ? err.message : String(err)}\n(while uploading ${path})`,
            { cause: err },
          );
        }
      }

      const payload = buildPostsPayload({
        posts: req.posts,
        when: req.when,
        dateIso: new Date().toISOString(),
        media: uploads,
        defaultVideoPath: req.videoPath,
      });
      let answer: unknown;
      try {
        answer = await request("POST", "/posts", JSON.stringify(payload), {
          "content-type": "application/json",
        });
      } catch (err) {
        const ids = [...uploads.values()].map((u) => u.id).join(", ");
        throw new Error(
          `${err instanceof Error ? err.message : String(err)}\n` +
            `(the video uploaded fine — media id ${ids}; retrying will re-upload it)`,
          { cause: err },
        );
      }
      return {
        backend: "postiz",
        postIds: extractPostIds(answer),
        publishedAt: new Date().toISOString(),
        when: req.when,
        targets: req.posts.map((p) => p.target),
      };
    },
  };
}
