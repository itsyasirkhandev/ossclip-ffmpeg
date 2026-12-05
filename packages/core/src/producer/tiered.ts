import { DelegatingLlmProvider, type LlmCompleteRequest, type LlmProvider } from "./provider";

export class TieredProvider extends DelegatingLlmProvider {
  readonly name: string;

  constructor(
    private readonly editorial: LlmProvider,
    private readonly mechanical: LlmProvider,
  ) {
    super();
    this.name =
      editorial === mechanical ? editorial.name : `${editorial.name}+${mechanical.name}`;
  }

  async complete<T>(req: LlmCompleteRequest<T>): Promise<T> {
    const target = req.tier === "mechanical" ? this.mechanical : this.editorial;
    const before = target.usage.length;
    try {
      return await target.complete(req);
    } finally {
      this.drainUsageFrom(target, before);
    }
  }
}
