import { describe, expect, it } from "vitest";
import { CallBrain, type RelayOutgoing } from "../src/brain";
import { GeminiClient, type GeminiContent } from "../src/gemini";
import { chooseModel, FallbackStreamer } from "../src/model";
import { TOOLS } from "../src/prompt";
import { type AiBinding, partsFromOutput, toChatMessages, toolCallInText, WorkersAiClient } from "../src/workers-ai";

const NAMES = TOOLS.map((t) => t.name);

/** Fake AI binding that answers with scripted outputs and keeps the inputs it got. */
function fakeAi(outputs: unknown[]) {
  const calls: Array<{ model: string; inputs: Record<string, unknown> }> = [];
  const ai: AiBinding = {
    async run(model, inputs) {
      calls.push({ model, inputs: structuredClone(inputs) });
      return outputs.shift() ?? { response: "" };
    },
  };
  return { ai, calls };
}

describe("toChatMessages", () => {
  it("pairs each function response with the id of its call", () => {
    const history: GeminiContent[] = [
      { role: "user", parts: [{ text: "Diabetes trials in Austin" }] },
      {
        role: "model",
        parts: [
          { text: "One moment." },
          { functionCall: { name: "find_trials", args: { condition: "diabetes", location: "Austin" } } },
          { functionCall: { name: "trial_details", args: { nct_id: "NCT1" } } },
        ],
      },
      {
        role: "user",
        parts: [
          { functionResponse: { name: "trial_details", response: { site: "x" } } },
          { functionResponse: { name: "find_trials", response: { totalRecruiting: 2 } } },
        ],
      },
      { role: "model", parts: [{ text: "There are two.", thought: false }, { text: "hidden", thought: true }] },
    ];
    const msgs = toChatMessages("sys", history);
    expect(msgs[0]).toEqual({ role: "system", content: "sys" });
    expect(msgs[1]).toEqual({ role: "user", content: "Diabetes trials in Austin" });
    const assistant = msgs[2] as { role: string; content: string; tool_calls: Array<{ id: string; function: { name: string; arguments: string } }> };
    expect(assistant.content).toBe("One moment.");
    expect(assistant.tool_calls.map((c) => [c.id, c.function.name])).toEqual([
      ["call_0", "find_trials"],
      ["call_1", "trial_details"],
    ]);
    expect(JSON.parse(assistant.tool_calls[0]!.function.arguments)).toEqual({ condition: "diabetes", location: "Austin" });
    expect(msgs[3]).toMatchObject({ role: "tool", tool_call_id: "call_1", name: "trial_details" });
    expect(msgs[4]).toMatchObject({ role: "tool", tool_call_id: "call_0", name: "find_trials" });
    expect(msgs[5]).toEqual({ role: "assistant", content: "There are two." });
  });
});

describe("partsFromOutput", () => {
  it("reads the legacy Workers AI shape", () => {
    const parts = partsFromOutput(
      { response: null, tool_calls: [{ name: "find_trials", arguments: { condition: "asthma", location: "Ohio" } }] },
      NAMES,
    );
    expect(parts).toEqual([{ functionCall: { name: "find_trials", args: { condition: "asthma", location: "Ohio" } } }]);
  });

  it("reads the OpenAI-style shape with string arguments", () => {
    const parts = partsFromOutput(
      {
        choices: [
          {
            message: {
              content: "Let me check.",
              tool_calls: [{ id: "x", type: "function", function: { name: "trial_details", arguments: '{"nct_id":"NCT2"}' } }],
            },
          },
        ],
      },
      NAMES,
    );
    expect(parts).toEqual([{ text: "Let me check." }, { functionCall: { name: "trial_details", args: { nct_id: "NCT2" } } }]);
  });

  it("turns a tool call written as JSON text into a call, so it is never read aloud", () => {
    const parts = partsFromOutput({ response: '{"name": "find_trials", "parameters": {"condition": "lupus", "location": "Denmark"}}' }, NAMES);
    expect(parts).toEqual([{ functionCall: { name: "find_trials", args: { condition: "lupus", location: "Denmark" } } }]);
    expect(toolCallInText('<|python_tag|>{"name":"set_language","parameters":{"language":"es"}}', NAMES)).toEqual([
      { name: "set_language", args: { language: "es" } },
    ]);
  });

  it("leaves ordinary text and JSON for unknown tools as text", () => {
    expect(partsFromOutput({ response: "I found three trials." }, NAMES)).toEqual([{ text: "I found three trials." }]);
    expect(toolCallInText('{"name": "delete_everything"}', NAMES)).toBeUndefined();
    expect(partsFromOutput({ response: "   " }, NAMES)).toEqual([]);
  });
});

describe("WorkersAiClient with CallBrain", () => {
  it("runs a whole turn: tool call, filler line, answer", async () => {
    const { ai, calls } = fakeAi([
      { response: null, tool_calls: [{ name: "find_trials", arguments: { condition: "diabetes", location: "Austin, Texas" } }] },
      { response: "There is one recruiting trial near Austin." },
    ]);
    const sent: RelayOutgoing[] = [];
    const toolCalls: string[] = [];
    const brain = new CallBrain({
      llm: new WorkersAiClient({ ai, model: "@cf/test/model" }),
      send: (m) => sent.push(m),
      tools: async (name) => {
        toolCalls.push(name);
        return { totalRecruiting: 1, trials: [{ nctId: "NCT09000001" }] };
      },
    });
    brain.handle(JSON.stringify({ type: "prompt", voicePrompt: "Diabetes trials in Austin", last: true }));
    await brain.idle();
    expect(toolCalls).toEqual(["find_trials"]);
    const spoken = sent.filter((m) => m.type === "text").map((m) => (m as { token: string }).token).join("|");
    expect(spoken).toContain("There is one recruiting trial near Austin.");
    expect(calls).toHaveLength(2);
    expect(calls[0]!.model).toBe("@cf/test/model");
    expect((calls[0]!.inputs.tools as unknown[]).length).toBe(TOOLS.length);
    const second = calls[1]!.inputs.messages as Array<{ role: string; tool_call_id?: string }>;
    expect(second.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_0" });
  });
});

describe("chooseModel", () => {
  const ai: AiBinding = { run: async () => ({}) };
  it("uses Gemini when a key is set and Workers AI otherwise", () => {
    expect(chooseModel({ GEMINI_API_KEY: "k", AI: ai } as never)).toBeInstanceOf(FallbackStreamer);
    expect(chooseModel({ GEMINI_API_KEY: "k" } as never)).toBeInstanceOf(GeminiClient);
    expect(chooseModel({ AI: ai } as never)).toBeInstanceOf(WorkersAiClient);
    expect(chooseModel({ GEMINI_API_KEY: "k", AI: ai, LLM_PROVIDER: "workers-ai" } as never)).toBeInstanceOf(WorkersAiClient);
    expect(() => chooseModel({} as never)).toThrow(/No model configured/);
  });
});
