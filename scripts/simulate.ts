// Text-only call simulator: runs the same conversation engine as a phone call,
// against the real Gemini API, ClinicalTrials.gov and Open-Meteo, without Twilio.
//
//   GEMINI_API_KEY=... npx tsx scripts/simulate.ts "Diabetes trials in Austin, Texas" "Tell me about the first one"
//
// Each argument is one thing the caller says. Prints what TrialLine would say
// and every tool call with a short view of its result.
import { CallBrain } from "../src/brain";
import { GeminiClient } from "../src/gemini";
import { WELCOME_GREETING } from "../src/prompt";
import { createToolRunner } from "../src/tools";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  console.error("Set GEMINI_API_KEY first.");
  process.exit(2);
}

const utterances = process.argv.slice(2);
if (utterances.length === 0) {
  utterances.push(
    "Hi, I have type 2 diabetes and I live in Austin, Texas. Are there any trials?",
    "Can you tell me more about the first one?",
    "Thanks, that's all.",
  );
}

const realTools = createToolRunner({ radiusMiles: Number(process.env.SEARCH_RADIUS_MILES ?? 75) });
let spoken = "";
const brain = new CallBrain({
  llm: new GeminiClient({ apiKey, model: process.env.GEMINI_MODEL || "gemini-flash-latest" }),
  tools: async (name, args) => {
    const started = Date.now();
    const result = await realTools(name, args);
    console.log(`  [tool] ${name}(${JSON.stringify(args)}) -> ${Date.now() - started} ms`);
    console.log(`         ${JSON.stringify(result).slice(0, 600)}`);
    return result;
  },
  send: (msg) => {
    if (msg.type === "language") console.log(`  [relay] switch language to ${msg.ttsLanguage}`);
    if (msg.type !== "text") return;
    spoken += msg.token;
    if (msg.last && spoken.trim()) {
      console.log(`TrialLine: ${spoken.trim()}`);
      spoken = "";
    }
  },
  log: (...args) => console.log("  [log]", ...args),
});

console.log(`TrialLine: ${WELCOME_GREETING}`);
brain.handle(JSON.stringify({ type: "setup", callSid: "SIMULATED", customParameters: {} }));
let failed = false;
for (const text of utterances) {
  console.log(`\nCaller: ${text}`);
  const started = Date.now();
  brain.handle(JSON.stringify({ type: "prompt", voicePrompt: text, last: true }));
  await brain.idle();
  console.log(`  [turn took ${Date.now() - started} ms]`);
  const last = brain.history[brain.history.length - 1];
  if (!last || last.role !== "model") failed = true;
}
process.exit(failed ? 1 : 0);
