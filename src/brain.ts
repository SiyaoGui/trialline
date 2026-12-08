import type { GeminiContent, GeminiPart, LlmStreamer } from "./gemini";
import { type CallLanguage, LINES, RELAY_LANGUAGE, systemPrompt, TOOLS } from "./prompt";
import type { ToolRunner } from "./tools";

// Messages exchanged with Twilio ConversationRelay over the WebSocket.
export type RelayIncoming =
  | {
      type: "setup";
      callSid?: string;
      from?: string;
      customParameters?: Record<string, string>;
    }
  | { type: "prompt"; voicePrompt: string; last?: boolean; lang?: string }
  | { type: "interrupt"; utteranceUntilInterrupt?: string; durationUntilInterruptMs?: number | string }
  | { type: "dtmf"; digit: string }
  | { type: "error"; description?: string };

export type RelayOutgoing =
  | { type: "text"; token: string; last: boolean }
  | { type: "end"; handoffData?: string }
  | { type: "language"; ttsLanguage: string; transcriptionLanguage: string };

export interface BrainDeps {
  llm: LlmStreamer;
  tools: ToolRunner;
  send: (msg: RelayOutgoing) => void;
  log?: (...args: unknown[]) => void;
  maxToolRounds?: number;
}

const MAX_HISTORY = 60;

/** Strips characters a text-to-speech voice would read out literally. */
export function forSpeech(text: string): string {
  return text.replace(/[*_#`]+/g, "").replace(/\[(.*?)\]\((.*?)\)/g, "$1");
}

/**
 * One phone call. Receives ConversationRelay messages, keeps the conversation
 * history in memory, streams the model's words back as they arrive, and runs
 * tool calls. A new caller utterance or an interruption cancels the reply in
 * progress.
 */
export class CallBrain {
  readonly history: GeminiContent[] = [];
  callSid?: string;
  private callerArea?: string;
  language: CallLanguage = "en";
  private turn = 0;
  private abort?: AbortController;
  private running: Promise<void> = Promise.resolve();

  constructor(private readonly deps: BrainDeps) {}

  /** Handles one raw WebSocket message. Resolves once the message is dispatched (not when the reply ends). */
  handle(raw: string): void {
    let msg: RelayIncoming;
    try {
      msg = JSON.parse(raw) as RelayIncoming;
    } catch {
      this.deps.log?.("ignoring non-JSON message");
      return;
    }
    switch (msg.type) {
      case "setup": {
        this.callSid = msg.callSid;
        const p = msg.customParameters ?? {};
        const area = [p.FromCity, p.FromState, p.FromCountry].filter(Boolean).join(", ");
        this.callerArea = area || undefined;
        break;
      }
      case "prompt": {
        if (msg.last === false || !msg.voicePrompt?.trim()) break;
        this.cancel();
        this.pushUser([{ text: msg.voicePrompt.trim() }]);
        const turn = ++this.turn;
        this.running = this.running.then(() => this.reply(turn));
        break;
      }
      case "interrupt": {
        this.cancel();
        this.trimLastReply(msg.utteranceUntilInterrupt ?? "");
        break;
      }
      case "dtmf": {
        this.cancel();
        if (msg.digit === "2" && this.language !== "es") {
          // The greeting offers Spanish on key 2. Switch without waiting for the model.
          this.setLanguage("es");
          this.pushUser([{ text: "(The caller pressed 2 to continue in Spanish.)" }]);
          this.history.push({ role: "model", parts: [{ text: LINES.es.switched }] });
          this.deps.send({ type: "text", token: LINES.es.switched, last: true });
          break;
        }
        this.pushUser([{ text: `(The caller pressed the ${msg.digit} key.)` }]);
        const turn = ++this.turn;
        this.running = this.running.then(() => this.reply(turn));
        break;
      }
      case "error":
        this.deps.log?.("ConversationRelay error:", msg.description);
        break;
    }
  }

  /** Tells ConversationRelay to recognise and speak another language from now on. */
  setLanguage(language: CallLanguage): void {
    if (language === this.language) return;
    this.language = language;
    const code = RELAY_LANGUAGE[language];
    this.deps.send({ type: "language", ttsLanguage: code, transcriptionLanguage: code });
  }

  /** set_language is handled here because it changes the call itself, not the registry search. */
  private async runTool(name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    if (name === "set_language") {
      const lang = args.language === "es" || args.language === "en" ? args.language : undefined;
      if (!lang) return { error: 'language must be "en" or "es".' };
      this.setLanguage(lang);
      return { ok: true, language: lang };
    }
    return this.deps.tools(name, args);
  }

  /** Waits for the reply in progress (used by tests). */
  idle(): Promise<void> {
    return this.running;
  }

  close(): void {
    this.cancel();
    this.history.length = 0;
  }

  /** Gemini wants user and model turns to alternate, so consecutive user parts are merged. */
  private pushUser(parts: GeminiPart[]): void {
    const last = this.history[this.history.length - 1];
    if (last && last.role === "user") last.parts.push(...parts);
    else this.history.push({ role: "user", parts });
  }

  private cancel(): void {
    this.turn++;
    this.abort?.abort();
    this.abort = undefined;
  }

  private trimLastReply(heard: string): void {
    const last = this.history[this.history.length - 1];
    if (!last || last.role !== "model") {
      if (heard.trim()) this.history.push({ role: "model", parts: [{ text: heard.trim() }] });
      return;
    }
    if (last.parts.every((p) => p.text !== undefined && !p.functionCall)) {
      last.parts = heard.trim() ? [{ text: heard.trim() }] : [{ text: "(interrupted)" }];
    }
  }

  private async reply(turn: number): Promise<void> {
    if (turn !== this.turn) return;
    const abort = new AbortController();
    this.abort = abort;
    const maxRounds = this.deps.maxToolRounds ?? 4;
    let spokeAnything = false;
    try {
      for (let round = 0; round <= maxRounds; round++) {
        const parts: GeminiPart[] = [];
        let spokeThisRound = false;
        for await (const part of this.deps.llm.stream({
          system: systemPrompt(this.callerArea, this.language),
          contents: this.history,
          tools: round < maxRounds ? TOOLS : [],
          signal: abort.signal,
        })) {
          if (turn !== this.turn) return;
          parts.push(part);
          if (part.text && !part.thought) {
            const token = forSpeech(part.text);
            if (token) {
              this.deps.send({ type: "text", token, last: false });
              spokeThisRound = true;
              spokeAnything = true;
            }
          }
        }
        if (turn !== this.turn) return;
        if (parts.length > 0) this.history.push({ role: "model", parts });
        const calls = parts.filter((p) => p.functionCall);
        if (calls.length === 0) {
          if (!spokeAnything) this.deps.send({ type: "text", token: LINES[this.language].sorry, last: false });
          this.deps.send({ type: "text", token: "", last: true });
          break;
        }
        const onlyLanguageSwitch = calls.every((c) => c.functionCall!.name === "set_language");
        if (!spokeThisRound && round === 0 && !onlyLanguageSwitch) {
          // Run set_language first so the filler is spoken in the caller's language.
          for (const c of calls) {
            if (c.functionCall!.name === "set_language") await this.runTool("set_language", c.functionCall!.args ?? {});
          }
          this.deps.send({ type: "text", token: LINES[this.language].filler, last: true });
        } else if (spokeThisRound) this.deps.send({ type: "text", token: "", last: true });
        const responses = await Promise.all(
          calls.map(async (c) => {
            const fc = c.functionCall!;
            const result = await this.runTool(fc.name, fc.args ?? {});
            const response: GeminiPart = { functionResponse: { name: fc.name, response: result } };
            if (fc.id) response.functionResponse!.id = fc.id;
            return response;
          }),
        );
        // Always record the responses, even if the caller interrupted, so every
        // function call in the history stays paired with its response.
        this.pushUser(responses);
        if (turn !== this.turn) return;
      }
    } catch (err) {
      if (abort.signal.aborted || turn !== this.turn) return;
      this.deps.log?.("reply failed:", (err as Error).message);
      this.deps.send({ type: "text", token: LINES[this.language].sorry, last: true });
    } finally {
      if (this.abort === abort) this.abort = undefined;
      this.compact();
    }
  }

  /** Keeps the history bounded without splitting a function call from its response. */
  private compact(): void {
    while (this.history.length > MAX_HISTORY) {
      this.history.shift();
      while (this.history.length > 0) {
        const first = this.history[0]!;
        const startsCleanly = first.role === "user" && first.parts.every((p) => !p.functionResponse);
        if (startsCleanly) break;
        this.history.shift();
      }
    }
  }
}
