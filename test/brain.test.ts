import { describe, expect, it } from "vitest";
import { CallBrain, forSpeech, type RelayOutgoing } from "../src/brain";
import type { GeminiPart, GenerateRequest, LlmStreamer } from "../src/gemini";

/** Plays back scripted model turns, one per call to stream(). */
class ScriptedLlm implements LlmStreamer {
  requests: GenerateRequest[] = [];
  constructor(private readonly turns: GeminiPart[][]) {}
  async *stream(req: GenerateRequest): AsyncIterable<GeminiPart> {
    this.requests.push({ ...req, contents: structuredClone(req.contents) });
    const parts = this.turns.shift() ?? [];
    for (const p of parts) {
      if (req.signal?.aborted) throw new Error("aborted");
      await Promise.resolve();
      yield p;
    }
  }
}

function setup(turns: GeminiPart[][]) {
  const sent: RelayOutgoing[] = [];
  const toolCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const llm = new ScriptedLlm(turns);
  const brain = new CallBrain({
    llm,
    send: (m) => sent.push(m),
    tools: async (name, args) => {
      toolCalls.push({ name, args });
      return { totalRecruiting: 1, trials: [{ nctId: "NCT09000001" }] };
    },
  });
  return { brain, sent, toolCalls, llm };
}

const prompt = (text: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "prompt", voicePrompt: text, last: true, ...extra });

describe("CallBrain", () => {
  it("runs a tool call, says a filler line, then streams the answer", async () => {
    const { brain, sent, toolCalls, llm } = setup([
      [
        {
          functionCall: { name: "find_trials", args: { condition: "type 2 diabetes", location: "Austin, Texas" } },
          thoughtSignature: "sig-123",
        },
      ],
      [{ text: "I found one trial " }, { text: "near **Austin**." }],
    ]);
    brain.handle(JSON.stringify({ type: "setup", callSid: "CA1", customParameters: { FromCity: "AUSTIN", FromState: "TX" } }));
    brain.handle(prompt("Diabetes trials in Austin please"));
    await brain.idle();

    expect(toolCalls).toEqual([{ name: "find_trials", args: { condition: "type 2 diabetes", location: "Austin, Texas" } }]);
    expect(sent).toEqual([
      { type: "text", token: "One moment while I check the trial registry.", last: true },
      { type: "text", token: "I found one trial ", last: false },
      { type: "text", token: "near Austin.", last: false },
      { type: "text", token: "", last: true },
    ]);
    // The second request carries the function call (with its signature) and the response.
    const second = llm.requests[1]!.contents;
    expect(second[1]).toEqual({
      role: "model",
      parts: [
        {
          functionCall: { name: "find_trials", args: { condition: "type 2 diabetes", location: "Austin, Texas" } },
          thoughtSignature: "sig-123",
        },
      ],
    });
    expect(second[2]!.parts[0]!.functionResponse?.name).toBe("find_trials");
    expect(llm.requests[0]!.system).toContain("AUSTIN, TX");
  });

  it("ignores partial prompts", async () => {
    const { brain, sent, llm } = setup([[{ text: "Hello." }]]);
    brain.handle(prompt("diab", { last: false }));
    await brain.idle();
    expect(llm.requests).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("keeps only what the caller heard when interrupted", async () => {
    const { brain } = setup([[{ text: "There are three trials. The first one is a long description." }]]);
    brain.handle(prompt("Any trials for asthma in Boston?"));
    await brain.idle();
    brain.handle(JSON.stringify({ type: "interrupt", utteranceUntilInterrupt: "There are three trials." }));
    expect(brain.history[brain.history.length - 1]).toEqual({
      role: "model",
      parts: [{ text: "There are three trials." }],
    });
  });

  it("apologises instead of going silent when the model fails", async () => {
    const sent: RelayOutgoing[] = [];
    const brain = new CallBrain({
      llm: {
        // eslint-disable-next-line require-yield
        async *stream() {
          throw new Error("HTTP 429");
        },
      },
      tools: async () => ({}),
      send: (m) => sent.push(m),
    });
    brain.handle(prompt("hello"));
    await brain.idle();
    expect(sent).toEqual([{ type: "text", token: "Sorry, I had trouble with that. Could you say it again?", last: true }]);
  });

  it("removes markdown before speech", () => {
    expect(forSpeech("**Phase 2** trial, see [the listing](https://x.y)")).toBe("Phase 2 trial, see the listing");
  });

  it("switches the call to Spanish when the model calls set_language", async () => {
    const { brain, sent, toolCalls, llm } = setup([
      [
        { functionCall: { name: "set_language", args: { language: "es" } } },
        { functionCall: { name: "find_trials", args: { condition: "type 2 diabetes", location: "Houston, Texas" } } },
      ],
      [{ text: "Encontré un ensayo cerca de Houston." }],
    ]);
    brain.handle(prompt("Hola, tengo diabetes tipo 2 y vivo en Houston"));
    await brain.idle();

    expect(brain.language).toBe("es");
    // set_language is handled by the brain, only the registry search reaches the tool runner.
    expect(toolCalls).toEqual([{ name: "find_trials", args: { condition: "type 2 diabetes", location: "Houston, Texas" } }]);
    expect(sent[0]).toEqual({ type: "language", ttsLanguage: "es-US", transcriptionLanguage: "es-US" });
    expect(sent[1]).toEqual({
      type: "text",
      token: "Un momento, estoy buscando en el registro de ensayos clínicos.",
      last: true,
    });
    expect(sent.filter((m) => m.type === "language")).toHaveLength(1);
    expect(llm.requests[1]!.system).toContain("The call is now in Spanish");
  });

  it("switches to Spanish on key 2 without calling the model", async () => {
    const { brain, sent, llm } = setup([]);
    brain.handle(JSON.stringify({ type: "dtmf", digit: "2" }));
    await brain.idle();

    expect(brain.language).toBe("es");
    expect(llm.requests).toHaveLength(0);
    expect(sent[0]).toEqual({ type: "language", ttsLanguage: "es-US", transcriptionLanguage: "es-US" });
    expect(sent[1]).toMatchObject({ type: "text", last: true });
    expect((sent[1] as { token: string }).token).toContain("seguimos en español");
    expect(brain.history.map((h) => h.role)).toEqual(["user", "model"]);
  });

  it("does not let set_language produce an English filler line", async () => {
    const { brain, sent } = setup([
      [{ functionCall: { name: "set_language", args: { language: "es" } } }],
      [{ text: "Claro, hablemos en español." }],
    ]);
    brain.handle(prompt("¿Habla español?"));
    await brain.idle();
    expect(sent.some((m) => m.type === "text" && m.token.startsWith("One moment"))).toBe(false);
    expect(sent.some((m) => m.type === "text" && m.token.startsWith("Un momento"))).toBe(false);
    expect(sent).toContainEqual({ type: "text", token: "Claro, hablemos en español.", last: false });
  });
});
