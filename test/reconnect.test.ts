import { describe, expect, it } from "vitest";
import { CallBrain, RECONNECT_NOTE, type RelayOutgoing } from "../src/brain";
import type { GeminiPart, GenerateRequest, LlmStreamer } from "../src/gemini";
import { conversationRelayTwiml } from "../src/twilio";

/** Plays back scripted model turns; a turn can be held open until release() is called. */
class ScriptedLlm implements LlmStreamer {
  requests: GenerateRequest[] = [];
  private gate?: Promise<void>;
  release: () => void = () => {};
  constructor(private readonly turns: GeminiPart[][]) {}
  hold(): void {
    this.gate = new Promise((r) => (this.release = r));
  }
  async *stream(req: GenerateRequest): AsyncIterable<GeminiPart> {
    this.requests.push({ ...req, contents: structuredClone(req.contents) });
    const parts = this.turns.shift() ?? [];
    for (const p of parts) {
      if (this.gate) await this.gate;
      if (req.signal?.aborted) throw new Error("aborted");
      yield p;
    }
  }
}

function setup(turns: GeminiPart[][]) {
  const sent: RelayOutgoing[] = [];
  const llm = new ScriptedLlm(turns);
  const brain = new CallBrain({ llm, send: (m) => sent.push(m), tools: async () => ({ trials: [] }) });
  return { brain, sent, llm };
}

const setupMsg = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ type: "setup", callSid: "CA1", customParameters: { FromCity: "AUSTIN", FromState: "TX" }, ...extra });
const prompt = (text: string) => JSON.stringify({ type: "prompt", voicePrompt: text, last: true });

describe("reconnect after a dropped WebSocket", () => {
  it("asks Twilio to reconnect instead of ending the call", () => {
    const twiml = conversationRelayTwiml({ wsUrl: "wss://x/relay", welcomeGreeting: "Hi" });
    expect(twiml).toContain('applicationReconnect="true"');
  });

  it("restarts an answer that was cut off by the drop", async () => {
    const { brain, sent, llm } = setup([[{ text: "There are two trials " }], [{ text: "There are two trials near Austin." }]]);
    brain.handle(setupMsg({ connectionType: "initial" }));
    llm.hold();
    brain.handle(prompt("Asthma trials near Austin?"));
    await Promise.resolve();
    brain.suspend(); // socket closed mid-answer
    llm.release();
    await brain.idle();
    expect(sent).toEqual([]);

    brain.handle(setupMsg({ connectionType: "reconnect", reconnectAttempt: 1 }));
    await brain.idle();
    expect(sent).toEqual([
      { type: "text", token: "There are two trials near Austin.", last: false },
      { type: "text", token: "", last: true },
    ]);
    expect(brain.history.map((c) => c.role)).toEqual(["user", "model"]);
  });

  it("does not repeat an answer the caller already heard", async () => {
    const { brain, sent, llm } = setup([[{ text: "Hello." }]]);
    brain.handle(setupMsg());
    brain.handle(prompt("Hi"));
    await brain.idle();
    sent.length = 0;
    brain.suspend();
    brain.handle(setupMsg({ connectionType: "reconnect", reconnectAttempt: 1 }));
    await brain.idle();
    expect(sent).toEqual([]);
    expect(llm.requests).toHaveLength(1);
  });

  it("tells the model the history was lost when the session restarted", async () => {
    const { brain, sent, llm } = setup([[{ text: "Sorry, the line dropped. Which condition and city?" }]]);
    brain.handle(setupMsg({ connectionType: "reconnect", reconnectAttempt: 2 }));
    await brain.idle();
    expect(llm.requests[0]!.contents).toEqual([{ role: "user", parts: [{ text: RECONNECT_NOTE }] }]);
    expect(sent.at(-1)).toEqual({ type: "text", token: "", last: true });
    // The caller's area from the setup message is still used.
    expect(llm.requests[0]!.system).toContain("AUSTIN");
  });

  it("switches the new connection back to Spanish", async () => {
    const { brain, sent } = setup([]);
    brain.handle(setupMsg());
    brain.handle(JSON.stringify({ type: "dtmf", digit: "2" }));
    sent.length = 0;
    brain.handle(setupMsg({ connectionType: "reconnect", reconnectAttempt: 1 }));
    await brain.idle();
    expect(sent).toEqual([{ type: "language", ttsLanguage: "es-US", transcriptionLanguage: "es-US" }]);
  });
});
