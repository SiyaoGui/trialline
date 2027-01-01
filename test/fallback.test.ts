import { describe, expect, it } from "vitest";
import { CallBrain, type RelayOutgoing } from "../src/brain";
import { GeminiClient, type GeminiPart, type GenerateRequest, type LlmStreamer } from "../src/gemini";
import { FallbackStreamer } from "../src/model";
import { type AiBinding, WorkersAiClient } from "../src/workers-ai";

const REQ: GenerateRequest = { system: "sys", contents: [{ role: "user", parts: [{ text: "hi" }] }], tools: [] };

/** A model that yields the given parts, then optionally throws. Counts its requests. */
function scripted(parts: GeminiPart[], fail?: string) {
  const model = {
    requests: 0,
    async *stream(): AsyncIterable<GeminiPart> {
      model.requests++;
      for (const p of parts) yield p;
      if (fail) throw new Error(fail);
    },
  };
  return model satisfies LlmStreamer;
}

async function collect(llm: LlmStreamer, req: GenerateRequest = REQ): Promise<GeminiPart[]> {
  const out: GeminiPart[] = [];
  for await (const p of llm.stream(req)) out.push(p);
  return out;
}

describe("FallbackStreamer", () => {
  it("uses the first model when it works", async () => {
    const a = scripted([{ text: "from a" }]);
    const b = scripted([{ text: "from b" }]);
    const llm = new FallbackStreamer([{ name: "a", llm: a }, { name: "b", llm: b }]);
    expect(await collect(llm)).toEqual([{ text: "from a" }]);
    expect(b.requests).toBe(0);
    expect(llm.active).toBe("a");
  });

  it("moves to the next model when the first fails before answering, and stays there", async () => {
    const a = scripted([], "HTTP 429 quota");
    const b = scripted([{ text: "from b" }]);
    const logs: string[] = [];
    const llm = new FallbackStreamer([{ name: "a", llm: a }, { name: "b", llm: b }], (...args) => logs.push(args.join(" ")));
    expect(await collect(llm)).toEqual([{ text: "from b" }]);
    expect(await collect(llm)).toEqual([{ text: "from b" }]);
    expect(a.requests).toBe(1);
    expect(b.requests).toBe(2);
    expect(llm.active).toBe("b");
    expect(logs[0]).toContain("a failed, switching to b");
    expect(logs[0]).toContain("HTTP 429 quota");
  });

  it("does not retry once words have been passed on", async () => {
    const a = scripted([{ text: "Half an" }], "stream broke");
    const b = scripted([{ text: "from b" }]);
    const llm = new FallbackStreamer([{ name: "a", llm: a }, { name: "b", llm: b }]);
    const seen: GeminiPart[] = [];
    await expect(
      (async () => {
        for await (const p of llm.stream(REQ)) seen.push(p);
      })(),
    ).rejects.toThrow("stream broke");
    expect(seen).toEqual([{ text: "Half an" }]);
    expect(b.requests).toBe(0);
  });

  it("does not retry an aborted request", async () => {
    const a = scripted([], "aborted");
    const b = scripted([{ text: "from b" }]);
    const llm = new FallbackStreamer([{ name: "a", llm: a }, { name: "b", llm: b }]);
    const abort = new AbortController();
    abort.abort();
    await expect(collect(llm, { ...REQ, signal: abort.signal })).rejects.toThrow("aborted");
    expect(b.requests).toBe(0);
    expect(llm.active).toBe("a");
  });

  it("passes on the last model's error when every model fails", async () => {
    const llm = new FallbackStreamer([
      { name: "a", llm: scripted([], "first") },
      { name: "b", llm: scripted([], "second") },
    ]);
    await expect(collect(llm)).rejects.toThrow("second");
  });

  it("keeps a call going when Gemini's quota is used up", async () => {
    const gemini = new GeminiClient({
      apiKey: "k",
      model: "gemini-flash-latest",
      fetcher: (async () => new Response('{"error":{"code":429,"status":"RESOURCE_EXHAUSTED"}}', { status: 429 })) as typeof fetch,
    });
    const outputs: unknown[] = [
      { response: null, tool_calls: [{ name: "find_trials", arguments: { condition: "asthma", location: "Copenhagen" } }] },
      { response: "There are fourteen recruiting asthma trials near Copenhagen." },
    ];
    const ai: AiBinding = { run: async () => outputs.shift() ?? { response: "" } };
    const llm = new FallbackStreamer([
      { name: "gemini", llm: gemini },
      { name: "workers-ai", llm: new WorkersAiClient({ ai }) },
    ]);
    const sent: RelayOutgoing[] = [];
    const brain = new CallBrain({
      llm,
      send: (m) => sent.push(m),
      tools: async () => ({ totalRecruiting: 14, trials: [] }),
    });
    brain.handle(JSON.stringify({ type: "prompt", voicePrompt: "Asthma trials near Copenhagen", last: true }));
    await brain.idle();
    const spoken = sent.filter((m) => m.type === "text").map((m) => (m as { token: string }).token).join("|");
    expect(spoken).toContain("fourteen recruiting asthma trials near Copenhagen");
    expect(spoken).not.toMatch(/sorry/i);
    expect(llm.active).toBe("workers-ai");
  });
});
