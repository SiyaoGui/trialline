import { describe, expect, it } from "vitest";
import { wholeArea } from "../src/areas";
import { createToolRunner } from "../src/tools";
import { buildSearchUrl, searchTrials, type CtgStudy } from "../src/trials";
import { diabetesTrialNear } from "./fixtures";

// Invented study with sites in Germany (recruiting) and Denmark (one closed, one recruiting).
const nordicTrial: CtgStudy = {
  protocolSection: {
    identificationModule: { nctId: "NCT09000010", briefTitle: "Diet Coaching App for Type 2 Diabetes" },
    statusModule: { overallStatus: "RECRUITING" },
    eligibilityModule: { minimumAge: "18 Years", sex: "ALL" },
    contactsLocationsModule: {
      locations: [
        { facility: "Berlin Site", status: "RECRUITING", city: "Berlin", country: "Germany" },
        { facility: "Aarhus Site", status: "COMPLETED", city: "Aarhus", country: "Denmark" },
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

// Invented study whose only Danish site has stopped recruiting.
const closedInDenmark: CtgStudy = {
  protocolSection: {
    identificationModule: { nctId: "NCT09000011", briefTitle: "Closed Danish Arm" },
    eligibilityModule: { sex: "ALL" },
    contactsLocationsModule: {
      locations: [
        { facility: "Oslo Site", status: "RECRUITING", city: "Oslo", country: "Norway" },
        { facility: "Copenhagen Site", status: "COMPLETED", city: "Copenhagen", country: "Denmark" },
      ],
    },
  },
};

describe("wholeArea", () => {
  it("recognises a country on its own, with or without filler words", () => {
    expect(wholeArea("Denmark")).toEqual({ kind: "country", name: "Denmark", spoken: "Denmark" });
    expect(wholeArea("I'm in Denmark.")?.name).toBe("Denmark");
    expect(wholeArea("somewhere in the UK")?.name).toBe("United Kingdom");
    expect(wholeArea("the Netherlands")?.spoken).toBe("the Netherlands");
    expect(wholeArea("UK")?.name).toBe("United Kingdom");
    expect(wholeArea("South Korea")).toEqual({ kind: "country", name: "Korea, Republic of", spoken: "South Korea" });
    expect(wholeArea("España")?.name).toBe("Spain");
  });

  it("recognises a U.S. state on its own", () => {
    expect(wholeArea("Ohio")).toEqual({ kind: "state", name: "Ohio", spoken: "Ohio" });
    expect(wholeArea("the state of Texas")?.name).toBe("Texas");
    expect(wholeArea("North Carolina, USA")?.name).toBe("North Carolina");
  });

  it("treats New York and Washington as cities unless the caller says state", () => {
    expect(wholeArea("New York")).toBeUndefined();
    expect(wholeArea("Washington")).toBeUndefined();
    expect(wholeArea("New York State")?.name).toBe("New York");
    expect(wholeArea("the state of Washington")?.name).toBe("Washington");
  });

  it("leaves cities and city-plus-country answers to the geocoder", () => {
    expect(wholeArea("Copenhagen")).toBeUndefined();
    expect(wholeArea("Austin, Texas")).toBeUndefined();
    expect(wholeArea("Copenhagen, Denmark")).toBeUndefined();
    expect(wholeArea("")).toBeUndefined();
  });
});

describe("area search", () => {
  it("asks the registry by location name instead of a radius", () => {
    const url = new URL(buildSearchUrl({ condition: "diabetes", area: { kind: "country", name: "Denmark", spoken: "Denmark" } }));
    expect(url.searchParams.get("query.locn")).toBe("Denmark");
    expect(url.searchParams.get("filter.geo")).toBeNull();
  });

  it("keeps only studies recruiting in the area and names the local site", async () => {
    const fetcher = (async () =>
      new Response(JSON.stringify({ studies: [nordicTrial, closedInDenmark], totalCount: 2 }))) as unknown as typeof fetch;
    const out = await searchTrials(
      { condition: "type 2 diabetes", area: { kind: "country", name: "Denmark", spoken: "Denmark" } },
      fetcher,
    );
    expect(out.matchingAfterFilters).toBe(1);
    expect(out.trials[0]!.nctId).toBe("NCT09000010");
    expect(out.trials[0]!.nearestSite?.facility).toBe("Odense Site");
    expect(out.trials[0]!.contact?.phoneSpoken).toBe("plus 4 5, 6 5 5 5, 0 1 0 0");
  });

  it("matches a U.S. state only for sites in the United States", async () => {
    const fetcher = (async () =>
      new Response(JSON.stringify({ studies: [diabetesTrialNear], totalCount: 1 }))) as unknown as typeof fetch;
    const texas = await searchTrials({ condition: "diabetes", area: { kind: "state", name: "Texas", spoken: "Texas" } }, fetcher);
    expect(texas.matchingAfterFilters).toBe(1);
    const ohio = await searchTrials({ condition: "diabetes", area: { kind: "state", name: "Ohio", spoken: "Ohio" } }, fetcher);
    expect(ohio.matchingAfterFilters).toBe(0);
  });
});

describe("find_trials with a whole country", () => {
  it("skips the geocoder, says the scope, and reuses the answer", async () => {
    const urls: string[] = [];
    const fetcher = (async (url: RequestInfo | URL) => {
      urls.push(String(url));
      return new Response(JSON.stringify({ studies: [nordicTrial], totalCount: 1 }));
    }) as typeof fetch;
    const run = createToolRunner({ fetcher });
    const out = await run("find_trials", { condition: "type 2 diabetes", location: "Denmark" });
    expect(out.searchedIn).toBe("anywhere in Denmark");
    expect(out.scope).toBe("country");
    expect(String(out.note)).toContain("offer to search near their city");
    expect(urls.some((u) => u.includes("open-meteo"))).toBe(false);
    await run("find_trials", { condition: "Type 2 diabetes", location: "denmark" });
    expect(urls).toHaveLength(1);
  });

  it("asks for a place when none is given", async () => {
    const run = createToolRunner({ fetcher: (async () => new Response("{}")) as unknown as typeof fetch });
    const out = await run("find_trials", { condition: "asthma", location: "  " });
    expect(String(out.error)).toContain("No location given");
  });
});

describe("trial_details with a whole country or state", () => {
  function detailsFetcher(study: CtgStudy, urls: string[]): typeof fetch {
    return (async (url: RequestInfo | URL) => {
      urls.push(String(url));
      return new Response(JSON.stringify(study));
    }) as typeof fetch;
  }

  it("names the recruiting site in that country without calling the geocoder", async () => {
    const urls: string[] = [];
    const run = createToolRunner({ fetcher: detailsFetcher(nordicTrial, urls) });
    const out = await run("trial_details", { nct_id: "NCT09000010", location: "I'm in Denmark" });
    const trial = out.trial as { nearestSite?: { facility: string; outsideArea?: boolean } };
    expect(trial.nearestSite?.facility).toBe("Odense Site");
    expect(trial.nearestSite?.outsideArea).toBeUndefined();
    expect(out.siteIn).toBe("Denmark");
    expect(urls.some((u) => u.includes("open-meteo"))).toBe(false);
    await run("trial_details", { nct_id: "nct09000010", location: "denmark" });
    expect(urls).toHaveLength(1);
  });

  it("says plainly when the trial has no site in the named country", async () => {
    const urls: string[] = [];
    const run = createToolRunner({ fetcher: detailsFetcher(nordicTrial, urls) });
    const out = await run("trial_details", { nct_id: "NCT09000010", location: "Sweden" });
    const trial = out.trial as { nearestSite?: { facility: string; outsideArea?: boolean } };
    expect(trial.nearestSite?.outsideArea).toBe(true);
    expect(String(out.note)).toContain("no site in Sweden");
    expect(out.siteIn).toBeUndefined();
  });

  it("keeps the old behaviour when no location is given", async () => {
    const urls: string[] = [];
    const run = createToolRunner({ fetcher: detailsFetcher(nordicTrial, urls) });
    const out = await run("trial_details", { nct_id: "NCT09000010" });
    const trial = out.trial as { nearestSite?: { facility: string; outsideArea?: boolean } };
    expect(trial.nearestSite?.facility).toBe("Berlin Site");
    expect(trial.nearestSite?.outsideArea).toBeUndefined();
    expect(out.note).toBeUndefined();
  });

  it("matches a U.S. state only for sites in the United States", async () => {
    const urls: string[] = [];
    const run = createToolRunner({ fetcher: detailsFetcher(diabetesTrialNear, urls) });
    const texas = await run("trial_details", { nct_id: String(diabetesTrialNear.protocolSection?.identificationModule?.nctId), location: "Texas" });
    expect((texas.trial as { nearestSite?: { outsideArea?: boolean } }).nearestSite?.outsideArea).toBeUndefined();
    const ohio = await run("trial_details", { nct_id: String(diabetesTrialNear.protocolSection?.identificationModule?.nctId), location: "Ohio" });
    expect((ohio.trial as { nearestSite?: { outsideArea?: boolean } }).nearestSite?.outsideArea).toBe(true);
  });
});
