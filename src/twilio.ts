const encoder = new TextEncoder();

async function hmac(algorithm: "SHA-1" | "SHA-256", key: string, data: string): Promise<Uint8Array> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(key),
    { name: "HMAC", hash: algorithm },
    false,
    ["sign"],
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", cryptoKey, encoder.encode(data)));
}

function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Twilio signs each webhook: HMAC-SHA1 over the full URL followed by every POST
 * parameter name and value, sorted by name, keyed with the account auth token.
 */
export async function expectedTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
): Promise<string> {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  return toBase64(await hmac("SHA-1", authToken, data));
}

export async function isValidTwilioRequest(
  authToken: string,
  url: string,
  params: Record<string, string>,
  signature: string | null,
): Promise<boolean> {
  if (!signature) return false;
  return safeEqual(await expectedTwilioSignature(authToken, url, params), signature);
}

/** Short token that ties a WebSocket URL to one call, so strangers cannot open sessions. */
export async function relayToken(secret: string, callSid: string): Promise<string> {
  return toHex(await hmac("SHA-256", secret, `relay:${callSid}`)).slice(0, 32);
}

export async function isValidRelayToken(secret: string, callSid: string, token: string | null): Promise<boolean> {
  if (!token) return false;
  return safeEqual(await relayToken(secret, callSid), token);
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface RelayTwimlOptions {
  wsUrl: string;
  welcomeGreeting: string;
  actionUrl?: string;
  language?: string;
  voice?: string;
  ttsProvider?: string;
  parameters?: Record<string, string | undefined>;
  /** Extra languages the call can switch to with a "language" message, e.g. es-US. */
  languages?: LanguageOption[];
}

export interface LanguageOption {
  code: string;
  ttsProvider?: string;
  voice?: string;
  transcriptionProvider?: string;
  speechModel?: string;
}

function attrString(attrs: Record<string, string | undefined>): string {
  return Object.entries(attrs)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `${k}="${escapeXml(v!)}"`)
    .join(" ");
}

export function conversationRelayTwiml(o: RelayTwimlOptions): string {
  const attrs: Record<string, string | undefined> = {
    url: o.wsUrl,
    welcomeGreeting: o.welcomeGreeting,
    language: o.language ?? "en-US",
    ttsProvider: o.ttsProvider,
    voice: o.voice,
    interruptible: "any",
    dtmfDetection: "true",
    // Keep the call up if the WebSocket drops (for example while the Worker is
    // redeployed). Twilio buffers what the caller says and replays it after
    // reconnecting to the same URL.
    applicationReconnect: "true",
  };
  const attrText = attrString(attrs);
  const langs = (o.languages ?? [])
    .map(
      (l) =>
        `<Language ${attrString({
          code: l.code,
          ttsProvider: l.ttsProvider,
          voice: l.voice,
          transcriptionProvider: l.transcriptionProvider,
          speechModel: l.speechModel,
        })}/>`,
    )
    .join("");
  const params = Object.entries(o.parameters ?? {})
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => `<Parameter name="${escapeXml(k)}" value="${escapeXml(v!)}"/>`)
    .join("");
  const action = o.actionUrl ? ` action="${escapeXml(o.actionUrl)}"` : "";
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<Response><Connect${action}><ConversationRelay ${attrText}>${langs}${params}</ConversationRelay></Connect></Response>`
  );
}

export function sayAndHangupTwiml(text: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${escapeXml(text)}</Say><Hangup/></Response>`;
}
