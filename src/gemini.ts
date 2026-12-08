// Minimal Gemini API client: streaming generateContent with function calling.
// Parts are kept exactly as the model returned them, because newer Gemini
// models attach a thoughtSignature that must be sent back with function calls.

export interface GeminiPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; response: Record<string, unknown>; id?: string };
}

export interface GeminiContent {
  role: "user" | "model";
  parts: GeminiPart[];
}

export interface FunctionDeclaration {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface GenerateRequest {
  system: string;
  contents: GeminiContent[];
  tools: FunctionDeclaration[];
  signal?: AbortSignal;
}

export interface LlmStreamer {
  stream(req: GenerateRequest): AsyncIterable<GeminiPart>;
}

export interface GeminiOptions {
  apiKey: string;
  model: string;
  thinkingBudget?: number;
  fetcher?: typeof fetch;
}

export class GeminiClient implements LlmStreamer {
  constructor(private readonly opts: GeminiOptions) {}

  async *stream(req: GenerateRequest): AsyncIterable<GeminiPart> {
    const fetcher = this.opts.fetcher ?? fetch;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      this.opts.model,
    )}:streamGenerateContent?alt=sse`;
    const generationConfig: Record<string, unknown> = { temperature: 0.4, maxOutputTokens: 600 };
    if (this.opts.thinkingBudget !== undefined) {
      generationConfig.thinkingConfig = { thinkingBudget: this.opts.thinkingBudget };
    }
    const body = {
      systemInstruction: { parts: [{ text: req.system }] },
      contents: req.contents,
      tools: req.tools.length ? [{ functionDeclarations: req.tools }] : undefined,
      generationConfig,
    };
    const res = await fetcher(url, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": this.opts.apiKey },
      body: JSON.stringify(body),
      signal: req.signal,
    });
    if (!res.ok || !res.body) {
      const detail = res.body ? (await res.text()).slice(0, 300) : "";
      throw new Error(`Gemini request failed with HTTP ${res.status} ${detail}`);
    }
    for await (const event of sseEvents(res.body)) {
      const chunk = JSON.parse(event) as {
        candidates?: Array<{ content?: { parts?: GeminiPart[] } }>;
        error?: { message?: string };
      };
      if (chunk.error) throw new Error(`Gemini stream error: ${chunk.error.message ?? "unknown"}`);
      for (const part of chunk.candidates?.[0]?.content?.parts ?? []) yield part;
    }
  }
}

/** Splits a text/event-stream body into the payloads of its `data:` lines. */
export async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buffer += decoder.decode(value, { stream: !done });
    let sep: number;
    while ((sep = buffer.search(/\r?\n\r?\n/)) >= 0) {
      const block = buffer.slice(0, sep);
      buffer = buffer.slice(sep).replace(/^\r?\n\r?\n/, "");
      const data = block
        .split(/\r?\n/)
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).trimStart())
        .join("\n");
      if (data && data !== "[DONE]") yield data;
    }
    if (done) break;
  }
  const tail = buffer
    .split(/\r?\n/)
    .filter((l) => l.startsWith("data:"))
    .map((l) => l.slice(5).trimStart())
    .join("\n");
  if (tail && tail !== "[DONE]") yield tail;
}
