import { DurableObject } from "cloudflare:workers";
import { CallBrain } from "./brain";
import { GeminiClient } from "./gemini";
import { createToolRunner } from "./tools";
import type { Env } from "./index";

/**
 * One instance per phone call. Holds the ConversationRelay WebSocket. Each
 * message from Twilio is a separate event for the Durable Object, so long
 * calls do not run into the per-request CPU limit of a plain Worker. Nothing
 * from the call is written to storage: the history lives in memory and is
 * dropped when the socket closes.
 */
export class CallSession extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    const thinking = this.env.GEMINI_THINKING_BUDGET;
    const brain = new CallBrain({
      llm: new GeminiClient({
        apiKey: this.env.GEMINI_API_KEY,
        model: this.env.GEMINI_MODEL || "gemini-flash-latest",
        thinkingBudget: thinking ? Number(thinking) : undefined,
      }),
      tools: createToolRunner({ radiusMiles: Number(this.env.SEARCH_RADIUS_MILES || 75) }),
      send: (msg) => {
        try {
          server.send(JSON.stringify(msg));
        } catch (err) {
          console.log("send failed", (err as Error).message);
        }
      },
      log: (...args) => console.log("[call]", ...args),
    });

    server.addEventListener("message", (event) => {
      brain.handle(typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data));
    });
    const finish = () => brain.close();
    server.addEventListener("close", finish);
    server.addEventListener("error", finish);

    return new Response(null, { status: 101, webSocket: client });
  }
}
