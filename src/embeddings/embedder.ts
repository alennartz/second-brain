export interface Embedder {
  embed(text: string, signal?: AbortSignal): Promise<ReadonlyArray<number>>;
  embedBatch(
    texts: ReadonlyArray<string>,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<ReadonlyArray<number>>>;
  close?(): Promise<void>;
}

export type EmbeddingProvider = {
  embed(request: { model: string; dimensions: number; texts: ReadonlyArray<string>; signal?: AbortSignal }): Promise<ReadonlyArray<ReadonlyArray<number>>>;
  close?(): Promise<void>;
};
export function createEmbedder(options: { model: string; dimensions: number; provider: EmbeddingProvider }): Embedder {
  if (!Number.isInteger(options.dimensions) || options.dimensions <= 0) {throw new Error("Invalid embedding dimensions");}
  const embedBatch = async (texts: ReadonlyArray<string>, signal?: AbortSignal): Promise<ReadonlyArray<ReadonlyArray<number>>> => {
    signal?.throwIfAborted();
    if (!texts.length) {return [];}
    const vectors = await options.provider.embed({ model: options.model, dimensions: options.dimensions, texts, ...(signal ? { signal } : {}) });
    signal?.throwIfAborted();
    if (vectors.length !== texts.length || vectors.some(vector => vector.length !== options.dimensions || vector.some(value => !Number.isFinite(value)))) {
      throw new Error("Invalid embedding vectors: count, dimensions, or finite values");
    }
    return vectors.map(vector => [...vector]);
  };
  const provider = options.provider;
  const close = provider.close?.bind(provider);
  return {
    embedBatch,
    async embed(text, signal) { return (await embedBatch([text], signal))[0]; },
    ...(close ? { close: () => close() } : {}),
  };
}

export type EmbedderResolver = (
  text: string,
  signal?: AbortSignal,
) => ReadonlyArray<number> | Promise<ReadonlyArray<number>>;

export interface EmbedderCall {
  text: string;
  signal?: AbortSignal;
}

/**
 * Injectable boundary double for embedding contract tests.
 *
 * The production adapter owns provider calls. This double records inputs and
 * delegates vectors to the caller, so storage tests never depend on a model.
 */
export class EmbedderStub implements Embedder {
  private readonly resolve: EmbedderResolver;
  private readonly recordedCalls: Array<EmbedderCall> = [];

  constructor(resolve?: EmbedderResolver) {
    this.resolve = resolve ?? (() => {
      throw new Error("embedding resolver not configured");
    });
  }

  get calls(): ReadonlyArray<EmbedderCall> {
    return this.recordedCalls.slice();
  }

  async embed(text: string, signal?: AbortSignal): Promise<ReadonlyArray<number>> {
    if (signal?.aborted) {
      throw signal.reason ?? new DOMException("The embedding request was aborted", "AbortError");
    }
    this.recordedCalls.push({ text, signal });
    const vector = await this.resolve(text, signal);
    return [...vector];
  }

  async embedBatch(
    texts: ReadonlyArray<string>,
    signal?: AbortSignal,
  ): Promise<ReadonlyArray<ReadonlyArray<number>>> {
    const result: Array<Array<number>> = [];
    for (const text of texts) {
      result.push([...(await this.embed(text, signal))]);
    }
    return result;
  }
}

export { EmbedderStub as StubEmbedder };
