import { WELCOME_GREETING } from "./prompt";
import { CallSession } from "./session";
import type { AiBinding } from "./workers-ai";
import {
  conversationRelayTwiml,
  isValidRelayToken,
  isValidTwilioRequest,
  relayToken,
  sayAndHangupTwiml,
} from "./twilio";

export { CallSession };

export interface Env {
  CALL_SESSION: DurableObjectNamespace<CallSession>;
  GEMINI_API_KEY?: string;
  /** Workers AI binding; used when there is no Gemini key. */
  AI?: AiBinding;
  WORKERS_AI_MODEL?: string;
  /** "workers-ai" forces Workers AI even when a Gemini key is set. */
  LLM_PROVIDER?: string;
  GEMINI_MODEL?: string;
  GEMINI_THINKING_BUDGET?: string;
  SEARCH_RADIUS_MILES?: string;
  TWILIO_AUTH_TOKEN?: string;
  RELAY_SECRET?: string;
  TTS_PROVIDER?: string;
  TTS_VOICE?: string;
  TTS_PROVIDER_ES?: string;
  TTS_VOICE_ES?: string;
}

const xml = (body: string) => new Response(body, { headers: { "content-type": "text/xml; charset=utf-8" } });

async function handleIncomingCall(request: Request, env: Env, url: URL): Promise<Response> {
  const form = await request.formData();
  const params: Record<string, string> = {};
  for (const [k, v] of form.entries()) if (typeof v === "string") params[k] = v;

  if (env.TWILIO_AUTH_TOKEN) {
    const ok = await isValidTwilioRequest(
      env.TWILIO_AUTH_TOKEN,
      url.toString(),
      params,
      request.headers.get("x-twilio-signature"),
    );
    if (!ok) return new Response("Invalid Twilio signature", { status: 403 });
  }

  const callSid = params.CallSid ?? crypto.randomUUID();
  const ws = new URL(`wss://${url.host}/relay`);
  ws.searchParams.set("callSid", callSid);
  if (env.RELAY_SECRET) ws.searchParams.set("t", await relayToken(env.RELAY_SECRET, callSid));

  return xml(
    conversationRelayTwiml({
      wsUrl: ws.toString(),
      welcomeGreeting: WELCOME_GREETING,
      actionUrl: `https://${url.host}/call-ended`,
      ttsProvider: env.TTS_PROVIDER,
      voice: env.TTS_VOICE,
      languages: [
        { code: "en-US", ttsProvider: env.TTS_PROVIDER, voice: env.TTS_VOICE },
        { code: "es-US", ttsProvider: env.TTS_PROVIDER_ES, voice: env.TTS_VOICE_ES },
      ],
      parameters: { FromCity: params.FromCity, FromState: params.FromState, FromCountry: params.FromCountry },
    }),
  );
}

async function handleRelay(request: Request, env: Env, url: URL): Promise<Response> {
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Expected a WebSocket upgrade", { status: 426 });
  }
  const callSid = url.searchParams.get("callSid");
  if (!callSid) return new Response("Missing callSid", { status: 400 });
  if (env.RELAY_SECRET && !(await isValidRelayToken(env.RELAY_SECRET, callSid, url.searchParams.get("t")))) {
    return new Response("Invalid relay token", { status: 403 });
  }
  const stub = env.CALL_SESSION.get(env.CALL_SESSION.idFromName(callSid));
  return stub.fetch(request);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    switch (url.pathname) {
      case "/":
      case "/health":
        return new Response("TrialLine is running. Call the phone number to use it.\n");
      case "/incoming-call":
        if (request.method !== "POST") return new Response("Use POST", { status: 405 });
        return handleIncomingCall(request, env, url);
      case "/relay":
        return handleRelay(request, env, url);
      case "/call-ended":
        return xml(sayAndHangupTwiml("Thank you for calling TrialLine. Goodbye."));
      default:
        return new Response("Not found", { status: 404 });
    }
  },
} satisfies ExportedHandler<Env>;
