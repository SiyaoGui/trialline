import { GeminiClient, type LlmStreamer } from "./gemini";
import type { Env } from "./index";
import { WorkersAiClient } from "./workers-ai";

/**
 * Gemini when a key is set (streams, so the first words come sooner);
 * otherwise Workers AI through the AI binding, which needs no key.
 */
export function chooseModel(env: Env): LlmStreamer {
  if (env.GEMINI_API_KEY && env.LLM_PROVIDER !== "workers-ai") {
    const thinking = env.GEMINI_THINKING_BUDGET;
    return new GeminiClient({
      apiKey: env.GEMINI_API_KEY,
      model: env.GEMINI_MODEL || "gemini-flash-latest",
      thinkingBudget: thinking ? Number(thinking) : undefined,
    });
  }
  if (env.AI) return new WorkersAiClient({ ai: env.AI, model: env.WORKERS_AI_MODEL });
  throw new Error("No model configured: set GEMINI_API_KEY or add the AI binding");
}
