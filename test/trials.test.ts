import { describe, expect, it } from "vitest";
import {
  buildSearchUrl,
  criteriaBullets,
  parseAgeYears,
  searchTrials,
  speakPhone,
  spellOut,
  spokenPhase,
  summarizeStudy,
} from "../src/trials";
import { AUSTIN, diabetesTrialNear, womenOnlyTrial } from "./fixtures";

function jsonFetch(body: unknown, seen: string[] = []): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    seen.push(String(input));
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
}

describe("parsing helpers", () => {
  it("parses ages in years and months", () => {
    expect(parseAgeYears("18 Years")).toBe(18);
    expect(parseAgeYears("6 Months")).toBe(0.5);
    expect(parseAgeYears(undefined)).toBeUndefined();
    expect(parseAgeYears("N/A")).toBeUndefined();
  });

  it("speaks phases", () => {
    expect(spokenPhase(["PHASE2", "PHASE3"])).toBe("phase 2 and 3");
    expect(spokenPhase(["PHASE1"])).toBe("phase 1");
    expect(spokenPhase(["NA"])).toBeUndefined();
  });

  it("extracts inclusion and exclusion bullets", () => {
    const text = diabetesTrialNear.protocolSection!.eligibilityModule!.eligibilityCriteria;
    expect(criteriaBullets(text, "inclusion", 2)).toEqual([
      "Diagnosed with type 2 diabetes at least 6 months before screening",
      "HbA1c between 7.0% and 10.5%",
    ]);
    expect(criteriaBullets(text, "exclusion", 5)).toEqual([
      "Type 1 diabetes",
      "Pregnancy or breastfeeding",
      "Kidney disease stage 4 or 5",
    ]);
  });
});

describe("spoken forms", () => {
  it("spells trial numbers one character at a time", () => {
    expect(spellOut("NCT05549609")).toBe("N C T 0 5 5 4 9 6 0 9");
  });

  it("reads phone numbers in digit groups", () => {
    expect(speakPhone("512-555-0199")).toBe("5 1 2, 5 5 5, 0 1 9 9");
    expect(speakPhone("(512) 555-0142", "12")).toBe("5 1 2, 5 5 5, 0 1 4 2, extension 1 2");
    expect(speakPhone("+1 800 411 6886")).toBe("plus 1, 8 0 0, 4 1 1, 6 8 8 6");
    expect(speakPhone("ask the front desk")).toBeUndefined();
  });
});

describe("summarizeStudy", () => {
  it("picks the nearest recruiting site and its contact", () => {
    const s = summarizeStudy(diabetesTrialNear, AUSTIN)!;
    expect(s.nctId).toBe("NCT09000001");
    expect(s.phase).toBe("phase 2 and 3");
    expect(s.ages).toBe("18 years to 75 years");
    expect(s.nearestSite?.facility).toBe("Austin Research Center");
    expect(s.nearestSite?.distanceMiles).toBe(1);
    expect(s.contact?.phone).toBe("512-555-0199");
    expect(s.contact?.phoneSpoken).toBe("5 1 2, 5 5 5, 0 1 9 9");
    expect(s.nctSpoken).toBe("N C T 0 9 0 0 0 0 0 1");
    expect(s.url).toBe("https://clinicaltrials.gov/study/NCT09000001");
  });

  it("uses the site contact and keeps the phone extension", () => {
    const s = summarizeStudy(womenOnlyTrial, AUSTIN)!;
    expect(s.sex).toBe("women only");
    expect(s.contact?.phone).toBe("512-555-0142 extension 12");
    expect(s.contact?.phoneSpoken).toBe("5 1 2, 5 5 5, 0 1 4 2, extension 1 2");
  });
});

describe("searchTrials", () => {
  it("builds a geo-filtered query for recruiting trials", () => {
    const url = new URL(buildSearchUrl({ condition: "type 2 diabetes", near: AUSTIN, radiusMiles: 50 }));
    expect(url.searchParams.get("query.cond")).toBe("type 2 diabetes");
    expect(url.searchParams.get("filter.overallStatus")).toBe("RECRUITING");
    expect(url.searchParams.get("filter.geo")).toBe("distance(30.2672,-97.7431,50mi)");
  });

  it("filters by age and sex and sorts nearest first", async () => {
    const seen: string[] = [];
    const fetcher = jsonFetch({ studies: [diabetesTrialNear, womenOnlyTrial], totalCount: 2 }, seen);
    const all = await searchTrials({ condition: "diabetes", near: AUSTIN }, fetcher);
    expect(all.totalRecruiting).toBe(2);
    expect(all.trials.map((t) => t.nctId)).toEqual(["NCT09000001", "NCT09000002"]);

    const man60 = await searchTrials({ condition: "diabetes", near: AUSTIN, age: 60, sex: "male" }, fetcher);
    expect(man60.trials.map((t) => t.nctId)).toEqual(["NCT09000001"]);

    const age80 = await searchTrials({ condition: "diabetes", near: AUSTIN, age: 80 }, fetcher);
    expect(age80.matchingAfterFilters).toBe(0);
    expect(seen[0]).toContain("clinicaltrials.gov/api/v2/studies");
  });
});
