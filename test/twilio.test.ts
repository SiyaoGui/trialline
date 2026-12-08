import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  conversationRelayTwiml,
  expectedTwilioSignature,
  isValidRelayToken,
  isValidTwilioRequest,
  relayToken,
} from "../src/twilio";

describe("Twilio request signatures", () => {
  const token = "12345";
  const url = "https://trialline.example.workers.dev/incoming-call";
  const params = { To: "+15125550100", From: "+15125550111", CallSid: "CA123", FromCity: "AUSTIN" };

  it("matches an independent HMAC-SHA1 computation", async () => {
    const data = url + "CallSid" + "CA123" + "From" + "+15125550111" + "FromCity" + "AUSTIN" + "To" + "+15125550100";
    const reference = createHmac("sha1", token).update(data).digest("base64");
    expect(await expectedTwilioSignature(token, url, params)).toBe(reference);
    expect(await isValidTwilioRequest(token, url, params, reference)).toBe(true);
    expect(await isValidTwilioRequest(token, url, { ...params, To: "+10000000000" }, reference)).toBe(false);
    expect(await isValidTwilioRequest(token, url, params, null)).toBe(false);
  });

  it("issues relay tokens bound to one call", async () => {
    const t = await relayToken("secret", "CA123");
    expect(await isValidRelayToken("secret", "CA123", t)).toBe(true);
    expect(await isValidRelayToken("secret", "CA999", t)).toBe(false);
  });
});

describe("TwiML", () => {
  it("escapes the WebSocket URL and passes caller area parameters", () => {
    const twiml = conversationRelayTwiml({
      wsUrl: "wss://h.example/relay?callSid=CA1&t=abc",
      welcomeGreeting: "Hi, this is TrialLine.",
      actionUrl: "https://h.example/call-ended",
      parameters: { FromCity: "AUSTIN", FromState: "TX", FromCountry: undefined },
    });
    expect(twiml).toContain('url="wss://h.example/relay?callSid=CA1&amp;t=abc"');
    expect(twiml).toContain('<Connect action="https://h.example/call-ended">');
    expect(twiml).toContain('<Parameter name="FromCity" value="AUSTIN"/>');
    expect(twiml).not.toContain("FromCountry");
    expect(twiml).toContain('interruptible="any"');
  });

  it("declares the extra languages the call can switch to", () => {
    const twiml = conversationRelayTwiml({
      wsUrl: "wss://h.example/relay",
      welcomeGreeting: "Hi.",
      languages: [{ code: "en-US" }, { code: "es-US", voice: "es-voice" }],
    });
    expect(twiml).toContain('<Language code="en-US"/><Language code="es-US" voice="es-voice"/>');
    expect(twiml.indexOf("<Language")).toBeLessThan(twiml.indexOf("</ConversationRelay>"));
  });
});
