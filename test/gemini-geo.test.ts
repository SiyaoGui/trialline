import { describe, expect, it } from "vitest";
import { GeminiClient, sseEvents } from "../src/gemini";
import { geocode, haversineMiles } from "../src/geo";
import { createToolRunner } from "../src/tools";
import { AUSTIN, diabetesTrialNear } from "./fixtures";

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const c of chunks) controller.enqueue(enc.encode(c));
      controller.close();
    },
  });
}

describe("sseEvents", () => {
  it("reassembles events split across chunks", async () => {
    const out: string[] = [];
    for await (const e of sseEvents(streamOf(['data: {"a":', '1}\r\n\r\ndata: {"b":2}\n', "\n", 'data: {"c":3}']))) out.push(e);
    expect(out).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });
});

describe("GeminiClient", () => {
  it("sends the system prompt, tools and key, and yields parts", async () => {
    let captured: { url: string; init: RequestInit } | undefined;
    const fetcher = (async (url: RequestInfo | URL, init?: RequestInit) => {
      captured = { url: String(url), init: init! };
      const ev = (parts: unknown[]) => `data: ${JSON.stringify({ candidates: [{ content: { parts } }] })}\n\n`;
      return new Response(streamOf([ev([{ text: "Hello" }]), ev([{ functionCall: { name: "find_trials", args: {} } }])]), {
        status: 200,
      });
    }) as typeof fetch;
    const client = new GeminiClient({ apiKey: "k", model: "gemini-flash-latest", fetcher });
    const parts = [];
    for await (const p of client.stream({
      system: "sys",
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      tools: [{ name: "find_trials", description: "d", parameters: { type: "object" } }],
    }))
      parts.push(p);
    expect(parts).toEqual([{ text: "Hello" }, { functionCall: { name: "find_trials", args: {} } }]);
    expect(captured!.url).toContain("models/gemini-flash-latest:streamGenerateContent?alt=sse");
    expect((captured!.init.headers as Record<string, string>)["x-goog-api-key"]).toBe("k");
    const body = JSON.parse(String(captured!.init.body));
    expect(body.systemInstruction.parts[0].text).toBe("sys");
    expect(body.tools[0].functionDeclarations[0].name).toBe("find_trials");
  });
});

describe("geo", () => {
  it("computes great-circle distance in miles", () => {
    const nyc = { lat: 40.7128, lon: -74.006 };
    const la = { lat: 34.0522, lon: -118.2437 };
    expect(Math.round(haversineMiles(nyc, la))).toBeGreaterThan(2440);
    expect(Math.round(haversineMiles(nyc, la))).toBeLessThan(2455);
  });

  it("uses the text after the comma to choose between places", async () => {
    const fetcher = (async () =>
      new Response(
        JSON.stringify({
          results: [
            { name: "Paris", latitude: 48.85, longitude: 2.35, country: "France", country_code: "FR", admin1: "Île-de-France" },
            { name: "Paris", latitude: 33.66, longitude: -95.56, country: "United States", country_code: "US", admin1: "Texas" },
          ],
        }),
      )) as typeof fetch;
    expect((await geocode("Paris, Texas", fetcher))?.lat).toBe(33.66);
    expect((await geocode("Paris", fetcher))?.country).toBe("France");
  });
});

describe("tool runner", () => {
  it("geocodes, searches and reports the place it searched", async () => {
    const fetcher = (async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("open-meteo")) {
        return new Response(
          JSON.stringify({ results: [{ name: "Austin", latitude: AUSTIN.lat, longitude: AUSTIN.lon, country: "United States", admin1: "Texas" }] }),
        );
      }
      return new Response(JSON.stringify({ studies: [diabetesTrialNear], totalCount: 1 }));
    }) as typeof fetch;
    const run = createToolRunner({ fetcher, radiusMiles: 50 });
    const out = await run("find_trials", { condition: "type 2 diabetes", location: "Austin, Texas" });
    expect(out.searchedNear).toBe("Austin, Texas, United States");
    expect(out.totalRecruiting).toBe(1);
    expect(await run("find_trials", { condition: "", location: "Austin" })).toHaveProperty("error");
    expect(await run("nope", {})).toEqual({ error: "Unknown tool nope" });
  });

  it("reuses a search within the same call but retries after an error", async () => {
    let registryCalls = 0;
    let failNext = false;
    const fetcher = (async (url: RequestInfo | URL) => {
      const u = String(url);
      if (u.includes("open-meteo")) {
        return new Response(
          JSON.stringify({ results: [{ name: "Austin", latitude: AUSTIN.lat, longitude: AUSTIN.lon, country: "United States", admin1: "Texas" }] }),
        );
      }
      registryCalls++;
      if (failNext) {
        failNext = false;
        return new Response("busy", { status: 503 });
      }
      return new Response(JSON.stringify({ studies: [diabetesTrialNear], totalCount: 1 }));
    }) as typeof fetch;
    const run = createToolRunner({ fetcher, radiusMiles: 50 });
    const first = await run("find_trials", { condition: "Type 2 Diabetes", location: "Austin, Texas" });
    const again = await run("find_trials", { condition: "type 2 diabetes ", location: "austin, texas" });
    expect(again).toEqual(first);
    expect(registryCalls).toBe(1);

    // A different age is a different search.
    await run("find_trials", { condition: "type 2 diabetes", location: "Austin, Texas", age: 70 });
    expect(registryCalls).toBe(2);

    // Failed lookups are not remembered.
    failNext = true;
    const failed = await run("find_trials", { condition: "asthma", location: "Austin, Texas" });
    expect(failed).toHaveProperty("error");
    const retried = await run("find_trials", { condition: "asthma", location: "Austin, Texas" });
    expect(retried).not.toHaveProperty("error");
    expect(registryCalls).toBe(4);

    // A new call starts with an empty cache.
    const nextCall = createToolRunner({ fetcher, radiusMiles: 50 });
    await nextCall("find_trials", { condition: "type 2 diabetes", location: "Austin, Texas" });
    expect(registryCalls).toBe(5);
  });
});
