import { AgyError } from "./antigravity";
import { DelegatingLlmProvider, type LlmCompleteRequest, type LlmProvider } from "./provider";

export interface FallbackInfo {
  from: string;
  to: string;
  schemaName: string;
  detail: string;
  reason?: "timeout" | "rate_limit";
}

export class FallbackProvider extends DelegatingLlmProvider {
  readonly name: string;

  constructor(
    private readonly primary: LlmProvider,
    private readonly fallback: LlmProvider,
    private readonly onFallback?: (info: FallbackInfo) => void,
  ) {
    super();
    this.name = primary.name;
  }

  async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
    const beforePrimary = this.primary.usage.length;
    const beforeFallback = this.fallback.usage.length;
    try {
      try {
        return await this.primary.complete(req);
      } catch (err) {
        if (!(err instanceof AgyError) || err.failureClass !== "timeout") throw err;
        this.onFallback?.({
          from: this.primary.name,
          to: this.fallback.name,
          schemaName: req.schemaName,
          detail: err.message.split("\n")[0]!.trim(),
          reason: "timeout",
        });
        return await this.fallback.complete(req);
      }
    } finally {
      this.drainUsageFrom(this.primary, beforePrimary);
      this.drainUsageFrom(this.fallback, beforeFallback);
    }
  }
}
