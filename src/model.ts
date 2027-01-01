import { GeminiClient, type GenerateRequest, type GeminiPart, type LlmStreamer } from "./gemini";
import type { Env } from "./index";
import { WorkersAiClient } from "./workers-ai";

export interface NamedModel {
  name: string;
  llm: LlmStreamer;
}

/**
 * Tries each model in order. If a model fails before it has returned anything
 * (for example Gemini's free tier answers HTTP 429 when its quota is used up),
 * the same request goes to the next model, and that model is used for the rest
 * of the call so later turns do not wait for the broken one again. A failure
 * after some words were already spoken is passed on, because retrying would
 * make the caller hear the start of the answer twice. An aborted request
 * (the caller interrupted) is never retried.
 */
export class FallbackStreamer implements LlmStreamer {
  private current = 0;

  constructor(
    private readonly models: NamedModel[],
    private readonly log?: (...args: unknown[]) => void,
  ) {
    if (models.length === 0) throw new Error("FallbackStreamer needs at least one model");
  }

  /** Name of the model the next request starts with. */
  get active(): string {
    return this.models[this.current]!.name;
  }

  async *stream(req: GenerateRequest): AsyncIterable<GeminiPart> {
    for (let i = this.current; i < this.models.length; i++) {
      const model = this.models[i]!;
      let yielded = false;
      try {
        for await (const part of model.llm.stream(req)) {
          yielded = true;
          yield part;
        }
        return;
      } catch (err) {
        const last = i === this.models.length - 1;
        if (yielded || last || req.signal?.aborted) throw err;
        this.current = i + 1;
        this.log?.(`${model.name} failed, switching to ${this.models[i + 1]!.name}:`, (err as Error).message);
      }
    }
  }
}

/**
 * Gemini when a key is set (streams, so the first words come sooner), with
 * Workers AI behind it when the AI binding exists; Workers AI alone when there
 * is no key. Workers AI needs no key, only the binding.
 */
export function chooseModel(env: Env, log?: (...args: unknown[]) => void): LlmStreamer {
  const models: NamedModel[] = [];
  if (env.GEMINI_API_KEY && env.LLM_PROVIDER !== "workers-ai") {
    const thinking = env.GEMINI_THINKING_BUDGET;
    models.push({
      name: "gemini",
      llm: new GeminiClient({
        apiKey: env.GEMINI_API_KEY,
        model: env.GEMINI_MODEL || "gemini-flash-latest",
        thinkingBudget: thinking ? Number(thinking) : undefined,
      }),
    });
  }
  if (env.AI) models.push({ name: "workers-ai", llm: new WorkersAiClient({ ai: env.AI, model: env.WORKERS_AI_MODEL }) });
  if (models.length === 0) throw new Error("No model configured: set GEMINI_API_KEY or add the AI binding");
  if (models.length === 1) return models[0]!.llm;
  return new FallbackStreamer(models, log);
}
