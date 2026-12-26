import { DurableObject } from "cloudflare:workers";
import { CallBrain } from "./brain";
import { GeminiClient } from "./gemini";
import { createToolRunner } from "./tools";
import type { Env } from "./index";

/** How long a call's history is kept after its WebSocket closes, in case ConversationRelay reconnects. */
export const RECONNECT_GRACE_MS = 20_000;

/**
 * One instance per phone call. Holds the ConversationRelay WebSocket. Each
 * message from Twilio is a separate event for the Durable Object, so long
 * calls do not run into the per-request CPU limit of a plain Worker. Nothing
 * from the call is written to storage: the history lives in memory. When the
 * socket closes, the history is kept for a short grace period so that a
 * reconnect (applicationReconnect) continues the same conversation, and is
 * dropped after that.
 */
export class CallSession extends DurableObject<Env> {
  private brain?: CallBrain;
  private socket?: WebSocket;
  private dropTimer?: ReturnType<typeof setTimeout>;

  private createBrain(): CallBrain {
    const thinking = this.env.GEMINI_THINKING_BUDGET;
    return new CallBrain({
      llm: new GeminiClient({
        apiKey: this.env.GEMINI_API_KEY,
        model: this.env.GEMINI_MODEL || "gemini-flash-latest",
        thinkingBudget: thinking ? Number(thinking) : undefined,
      }),
      tools: createToolRunner({ radiusMiles: Number(this.env.SEARCH_RADIUS_MILES || 75) }),
      // Always writes to the socket that is open now, so a reply survives a reconnect.
      send: (msg) => {
        try {
          this.socket?.send(JSON.stringify(msg));
        } catch (err) {
          console.log("send failed", (err as Error).message);
        }
      },
      log: (...args) => console.log("[call]", ...args),
    });
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade", { status: 426 });
    }
    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];
    server.accept();

    if (this.dropTimer !== undefined) clearTimeout(this.dropTimer);
    this.dropTimer = undefined;
    this.brain ??= this.createBrain();
    this.socket = server;
    const brain = this.brain;

    server.addEventListener("message", (event) => {
      if (this.socket !== server) return;
      brain.handle(typeof event.data === "string" ? event.data : new TextDecoder().decode(event.data));
    });
    const finish = () => {
      if (this.socket !== server) return;
      this.socket = undefined;
      brain.suspend();
      this.dropTimer = setTimeout(() => {
        if (this.socket !== undefined) return;
        brain.close();
        if (this.brain === brain) this.brain = undefined;
      }, RECONNECT_GRACE_MS);
    };
    server.addEventListener("close", finish);
    server.addEventListener("error", finish);

    return new Response(null, { status: 101, webSocket: client });
  }
}
