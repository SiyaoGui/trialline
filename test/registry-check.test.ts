import { describe, expect, it } from "vitest";
import { checkAnswer, runAll, type Case } from "../scripts/registry-check";
import type { CtgStudy } from "../src/trials";
import { diabetesTrialNear, womenOnlyTrial } from "./fixtures";

const near: Case = {
  label: "near",
  tool: "find_trials",
  args: {},
  expect: { results: true, maxMiles: 75 },
};
const inDenmark: Case = {
  label: "Denmark",
  tool: "find_trials",
  args: {},
  expect: { results: true, placeIncludes: "Denmark" },
};

const goodTrial = {
  nctId: "NCT09000001",
  nctSpoken: "N C T 0 9 0 0 0 0 0 1",
  nearestSite: { facility: "A", place: "Austin, Texas, United States", distanceMiles: 2 },
  contact: { phoneSpoken: "5 1 2, 5 5 5, 0 1 4 2, extension 1 2" },
};

describe("checkAnswer", () => {
  it("passes a well-formed answer", () => {
    expect(checkAnswer(near, { trials: [goodTrial] })).toEqual([]);
  });

  it("flags empty results, far sites and unspoken numbers", () => {
    expect(checkAnswer(near, { trials: [] })).toEqual(["no trials returned"]);
    const far = { ...goodTrial, nearestSite: { ...goodTrial.nearestSite, distanceMiles: 140 } };
    expect(checkAnswer(near, { trials: [far] })[0]).toContain("140 miles");
    const raw = { ...goodTrial, nctSpoken: "NCT09000001" };
    expect(checkAnswer(near, { trials: [raw] })[0]).toContain("bad spoken number");
  });

  it("flags a site outside the named country", () => {
    const german = { ...goodTrial, nearestSite: { facility: "B", place: "Berlin, Germany" } };
    expect(checkAnswer(inDenmark, { trials: [german] })[0]).toContain("not in Denmark");
    const outside = { ...goodTrial, nearestSite: { facility: "B", place: "Berlin, Germany", outsideArea: true } };
    expect(checkAnswer(inDenmark, { trials: [outside] })[0]).toContain("no site in the area");
  });

  it("treats a tool error as a failure unless one was expected", () => {
    expect(checkAnswer(near, { error: "lookup failed" })).toEqual(["tool error: lookup failed"]);
    const bogus: Case = { ...near, expect: { error: true } };
    expect(checkAnswer(bogus, { error: "Could not find a place" })).toEqual([]);
    expect(checkAnswer(bogus, { trials: [goodTrial] })).toEqual(["expected an error, got an answer"]);
  });
});

// A recruiting Danish study, invented for tests.
const danishTrial: CtgStudy = {
  protocolSection: {
    identificationModule: { nctId: "NCT09000020", briefTitle: "Exercise Programme for Type 2 Diabetes" },
    statusModule: { overallStatus: "RECRUITING" },
    eligibilityModule: { minimumAge: "18 Years", sex: "ALL" },
    contactsLocationsModule: {
      locations: [
        {
          facility: "Odense Site",
          status: "RECRUITING",
          city: "Odense",
          country: "Denmark",
          contacts: [{ name: "Study Nurse", phone: "+45 6555 0100" }],
        },
      ],
    },
  },
};

const ohioTrial: CtgStudy = {
  ...womenOnlyTrial,
  protocolSection: {
    ...womenOnlyTrial.protocolSection,
    eligibilityModule: { minimumAge: "18 Years", sex: "FEMALE" },
    contactsLocationsModule: {
      locations: [{ facility: "Columbus Site", status: "RECRUITING", city: "Columbus", state: "Ohio", country: "United States" }],
    },
  },
};

/** Answers like the two real APIs, from fixtures. */
function fakeApis(): { fetcher: typeof fetch; calls: string[] } {
  const calls: string[] = [];
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  const fetcher = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.toString());
    if (url.hostname.startsWith("geocoding-api")) {
      const name = url.searchParams.get("name");
      if (name === "Austin") return json({ results: [{ name: "Austin", admin1: "Texas", country: "United States", latitude: 30.2672, longitude: -97.7431 }] });
      if (name === "Copenhagen") return json({ results: [{ name: "Copenhagen", country: "Denmark", country_code: "DK", latitude: 55.6761, longitude: 12.5683 }] });
      return json({});
    }
    if (url.pathname.endsWith("/NCT09000020")) return json(danishTrial);
    const locn = url.searchParams.get("query.locn");
    if (locn === "Denmark") return json({ studies: [danishTrial], totalCount: 1 });
    if (locn === "Ohio") return json({ studies: [ohioTrial], totalCount: 1 });
    if (url.searchParams.get("query.cond") === "type 2 diabetes") return json({ studies: [diabetesTrialNear], totalCount: 1 });
    return json({ studies: [], totalCount: 0 });
  }) as typeof fetch;
  return { fetcher, calls };
}

describe("runAll", () => {
  it("runs every check and passes on well-formed answers", async () => {
    const { fetcher } = fakeApis();
    const rows = await runAll(fetcher);
    expect(rows.map((r) => r.label)).toContain("details for NCT09000020, Denmark");
    expect(rows.find((r) => r.label === "repeat question (cache)")?.found).toBe("cached");
    expect(rows.filter((r) => r.problems.length > 0)).toEqual([]);
  });

  it("reports a failure when the registry returns nothing", async () => {
    const empty = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("geocoding-api")) {
        return new Response(JSON.stringify({ results: [{ name: "Austin", latitude: 30.27, longitude: -97.74 }] }));
      }
      return new Response(JSON.stringify({ studies: [], totalCount: 0 }));
    }) as typeof fetch;
    const rows = await runAll(empty);
    expect(rows.find((r) => r.label === "diabetes near Austin")?.problems).toEqual(["no trials returned"]);
  });
});
