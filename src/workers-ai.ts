// Fallback model client: Cloudflare Workers AI through the Worker's AI binding.
// It needs no API key, only the binding in wrangler.toml, so a deployed Worker
// can answer calls even before a Gemini key exists. Free accounts get a daily
// allowance of Workers AI usage; beyond it requests fail, and the caller hears
// the usual "sorry" line.
//
// The call history is kept in Gemini's shape (see gemini.ts). This file turns
// it into chat messages, runs one non-streaming request, and turns the answer
// back into Gemini-style parts, so CallBrain does not need to know which
// model is answering.

import type { FunctionDeclaration, GeminiContent, GeminiPart, GenerateRequest, LlmStreamer } from "./gemini";

/** The part of the Workers AI binding this client uses. */
export interface AiBinding {
  run(model: string, inputs: Record<string, unknown>, options?: Record<string, unknown>): Promise<unknown>;
}

export const DEFAULT_WORKERS_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";

export interface WorkersAiOptions {
  ai: AiBinding;
  model?: string;
}

interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; name: string; content: string };

/**
 * Converts the Gemini-style history to chat messages. Gemini pairs a function
 * call with its response by name and order, while chat models need ids, so
 * ids are given out here in order and each response takes the oldest open id
 * with the same function name.
 */
export function toChatMessages(system: string, contents: GeminiContent[]): ChatMessage[] {
  const messages: ChatMessage[] = [{ role: "system", content: system }];
  const open: Array<{ id: string; name: string }> = [];
  let next = 0;
  for (const turn of contents) {
    if (turn.role === "model") {
      const text = turn.parts
        .filter((p) => p.text && !p.thought)
        .map((p) => p.text)
        .join("");
      const calls: ToolCall[] = [];
      for (const p of turn.parts) {
        if (!p.functionCall) continue;
        const id = `call_${next++}`;
        open.push({ id, name: p.functionCall.name });
        calls.push({ id, type: "function", function: { name: p.functionCall.name, arguments: JSON.stringify(p.functionCall.args ?? {}) } });
      }
      messages.push(calls.length ? { role: "assistant", content: text, tool_calls: calls } : { role: "assistant", content: text });
      continue;
    }
    const text: string[] = [];
    for (const p of turn.parts) {
      if (p.functionResponse) {
        const name = p.functionResponse.name;
        const i = open.findIndex((o) => o.name === name);
        const id = i >= 0 ? open.splice(i, 1)[0]!.id : `call_${next++}`;
        messages.push({ role: "tool", tool_call_id: id, name, content: JSON.stringify(p.functionResponse.response) });
      } else if (p.text) text.push(p.text);
    }
    if (text.length) messages.push({ role: "user", content: text.join("\n") });
  }
  return messages;
}

export function toChatTools(tools: FunctionDeclaration[]) {
  return tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
}

function parseArgs(raw: unknown): Record<string, unknown> {
  if (raw && typeof raw === "object") return raw as Record<string, unknown>;
  if (typeof raw === "string") {
    try {
      const v = JSON.parse(raw) as unknown;
      if (v && typeof v === "object") return v as Record<string, unknown>;
    } catch {
      // fall through
    }
  }
  return {};
}

/**
 * Some open models write a tool call as JSON in the text instead of using
 * tool_calls. If the whole reply is such a call to a known tool, return it,
 * so the voice never reads JSON to the caller.
 */
export function toolCallInText(text: string, toolNames: string[]): { name: string; args: Record<string, unknown> }[] | undefined {
  const trimmed = text
    .trim()
    .replace(/^<\|python_tag\|>/, "")
    .replace(/^```(?:json)?\s*/, "")
    .replace(/```$/, "")
    .trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return undefined;
  }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  for (const item of items) {
    if (!item || typeof item !== "object") return undefined;
    const o = item as Record<string, unknown>;
    const fn = (o.function && typeof o.function === "object" ? o.function : o) as Record<string, unknown>;
    const name = fn.name;
    if (typeof name !== "string" || !toolNames.includes(name)) return undefined;
    calls.push({ name, args: parseArgs(fn.parameters ?? fn.arguments) });
  }
  return calls.length ? calls : undefined;
}

/** Reads text and tool calls from the shapes Workers AI text models return. */
export function partsFromOutput(output: unknown, toolNames: string[]): GeminiPart[] {
  const o = (output ?? {}) as Record<string, unknown>;
  let text: string | undefined;
  let rawCalls: unknown[] = [];
  const choices = o.choices as Array<{ message?: { content?: string | null; tool_calls?: unknown[] } }> | undefined;
  if (Array.isArray(choices) && choices[0]?.message) {
    text = choices[0].message.content ?? undefined;
    rawCalls = choices[0].message.tool_calls ?? [];
  } else {
    if (typeof o.response === "string") text = o.response;
    else if (o.response && typeof o.response === "object") text = JSON.stringify(o.response);
    rawCalls = Array.isArray(o.tool_calls) ? o.tool_calls : [];
  }

  const parts: GeminiPart[] = [];
  for (const c of rawCalls) {
    const call = (c ?? {}) as Record<string, unknown>;
    const fn = (call.function && typeof call.function === "object" ? call.function : call) as Record<string, unknown>;
    if (typeof fn.name !== "string") continue;
    parts.push({ functionCall: { name: fn.name, args: parseArgs(fn.arguments ?? fn.parameters) } });
  }
  if (parts.length === 0 && text) {
    const inText = toolCallInText(text, toolNames);
    if (inText) return inText.map((c) => ({ functionCall: { name: c.name, args: c.args } }));
  }
  if (text && text.trim()) parts.unshift({ text });
  return parts;
}

export class WorkersAiClient implements LlmStreamer {
  constructor(private readonly opts: WorkersAiOptions) {}

  async *stream(req: GenerateRequest): AsyncIterable<GeminiPart> {
    const inputs: Record<string, unknown> = {
      messages: toChatMessages(req.system, req.contents),
      max_tokens: 600,
      temperature: 0.4,
    };
    if (req.tools.length) inputs.tools = toChatTools(req.tools);
    const run = this.opts.ai.run(this.opts.model || DEFAULT_WORKERS_AI_MODEL, inputs);
    const output = req.signal ? await abortable(run, req.signal) : await run;
    for (const part of partsFromOutput(output, req.tools.map((t) => t.name))) yield part;
  }
}

function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error("aborted"));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error("aborted"));
    signal.addEventListener("abort", onAbort, { once: true });
    p.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}
