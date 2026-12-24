// Live check of the data path, no Gemini key needed.
//
//   npx tsx scripts/registry-check.ts
//
// Runs the same tool runner a phone call uses against the real ClinicalTrials.gov
// and Open-Meteo APIs, for a few questions a caller might ask, and checks what
// the voice agent would get back: that results exist where they should, that
// every site read out is inside the radius or the named country or state, that
// trial and phone numbers come in their spoken form, and that repeat questions
// are answered from the call's cache. Prints a table with the time each lookup
// took. Exits with 1 if any check fails, so a change in either API shows up
// before a caller hears it.
import { createToolRunner, type ToolRunner } from "../src/tools";

export interface Case {
  label: string;
  tool: "find_trials" | "trial_details";
  args: Record<string, unknown>;
  /** What the answer must look like. */
  expect: {
    /** At least one trial (find_trials) or a trial (trial_details). */
    results?: boolean;
    /** The tool must answer with an error, e.g. for a place that does not exist. */
    error?: boolean;
    /** Every site read out must be within this many miles. */
    maxMiles?: number;
    /** Every site read out must have this text in its place, e.g. "Denmark" or "Ohio, United States". */
    placeIncludes?: string;
  };
}

const SPOKEN_NCT = /^N C T( \d){8}$/;
const SPOKEN_PHONE = /^(plus )?[\d ,]+( extension [\d ]+)?$/;

type Site = { facility?: string; place?: string; distanceMiles?: number; outsideArea?: boolean };
type Trial = {
  nctId?: string;
  nctSpoken?: string;
  nearestSite?: Site;
  contact?: { phoneSpoken?: string };
};

/** Returns the problems found in one tool answer; an empty list means it passed. */
export function checkAnswer(c: Case, out: Record<string, unknown>): string[] {
  const problems: string[] = [];
  const error = typeof out.error === "string" ? out.error : undefined;
  if (c.expect.error) {
    if (!error) problems.push("expected an error, got an answer");
    return problems;
  }
  if (error) return [`tool error: ${error}`];

  let trials: Trial[];
  if (c.tool === "trial_details") {
    const t = out.trial as Trial | undefined;
    trials = t ? [t] : [];
  } else {
    trials = Array.isArray(out.trials) ? (out.trials as Trial[]) : [];
  }
  if (c.expect.results && trials.length === 0) problems.push("no trials returned");

  for (const t of trials) {
    const id = t.nctId ?? "?";
    if (!t.nctSpoken || !SPOKEN_NCT.test(t.nctSpoken)) problems.push(`${id}: bad spoken number "${t.nctSpoken}"`);
    const phone = t.contact?.phoneSpoken;
    if (phone !== undefined && !SPOKEN_PHONE.test(phone)) problems.push(`${id}: odd spoken phone "${phone}"`);
    const site = t.nearestSite;
    if (!site) {
      problems.push(`${id}: no site to read out`);
      continue;
    }
    if (c.expect.maxMiles !== undefined) {
      if (site.distanceMiles === undefined) problems.push(`${id}: site has no distance`);
      // The registry filter and our own distance use different formulas; allow a little slack.
      else if (site.distanceMiles > c.expect.maxMiles + 2) {
        problems.push(`${id}: site is ${site.distanceMiles} miles away (limit ${c.expect.maxMiles})`);
      }
    }
    if (c.expect.placeIncludes) {
      if (site.outsideArea) problems.push(`${id}: no site in the area`);
      else if (!site.place?.includes(c.expect.placeIncludes)) {
        problems.push(`${id}: site "${site.place}" is not in ${c.expect.placeIncludes}`);
      }
    }
  }
  return problems;
}

export const CASES: Case[] = [
  {
    label: "diabetes near Austin",
    tool: "find_trials",
    args: { condition: "type 2 diabetes", location: "Austin, Texas" },
    expect: { results: true, maxMiles: 75 },
  },
  {
    label: "diabetes, whole of Denmark",
    tool: "find_trials",
    args: { condition: "type 2 diabetes", location: "Denmark" },
    expect: { results: true, placeIncludes: "Denmark" },
  },
  {
    label: "breast cancer, whole of Ohio, woman of 52",
    tool: "find_trials",
    args: { condition: "breast cancer", location: "Ohio", age: 52, sex: "female" },
    expect: { results: true, placeIncludes: "Ohio, United States" },
  },
  {
    label: "asthma near Copenhagen",
    tool: "find_trials",
    args: { condition: "asthma", location: "Copenhagen, Denmark" },
    expect: { maxMiles: 75 },
  },
  {
    label: "place that does not exist",
    tool: "find_trials",
    args: { condition: "asthma", location: "Qxzvbrrt" },
    expect: { error: true },
  },
];

interface Row {
  label: string;
  ms: number;
  found: string;
  problems: string[];
}

async function timed(run: ToolRunner, c: Case): Promise<{ out: Record<string, unknown>; ms: number }> {
  const started = Date.now();
  const out = await run(c.tool, c.args);
  return { out, ms: Date.now() - started };
}

function describeFound(out: Record<string, unknown>): string {
  if (typeof out.error === "string") return "error";
  if (out.trial) return "1 trial";
  const n = Array.isArray(out.trials) ? out.trials.length : 0;
  return `${n} of ${String(out.matchingAfterFilters ?? "?")} (registry total ${String(out.totalRecruiting ?? "?")})`;
}

export async function runAll(fetcher: typeof fetch = fetch): Promise<Row[]> {
  const run = createToolRunner({ fetcher, radiusMiles: 75 });
  const rows: Row[] = [];
  let firstDanish: string | undefined;
  for (const c of CASES) {
    const { out, ms } = await timed(run, c);
    rows.push({ label: c.label, ms, found: describeFound(out), problems: checkAnswer(c, out) });
    if (c.label.includes("Denmark") && Array.isArray(out.trials)) {
      firstDanish ??= (out.trials[0] as Trial | undefined)?.nctId;
    }
  }

  // Details for a trial from the Denmark search, as a caller would ask next.
  if (firstDanish) {
    const c: Case = {
      label: `details for ${firstDanish}, Denmark`,
      tool: "trial_details",
      args: { nct_id: firstDanish, location: "Denmark" },
      expect: { results: true, placeIncludes: "Denmark" },
    };
    const { out, ms } = await timed(run, c);
    rows.push({ label: c.label, ms, found: describeFound(out), problems: checkAnswer(c, out) });
  } else {
    rows.push({ label: "details for a Danish trial", ms: 0, found: "skipped", problems: ["no Danish trial to ask about"] });
  }

  // "Can you say that again?": the same search must come from the call's cache.
  const again = CASES[0]!;
  const first = await run(again.tool, again.args);
  const { out: second, ms } = await timed(run, again);
  rows.push({
    label: "repeat question (cache)",
    ms,
    found: second === first ? "cached" : "not cached",
    problems: second === first ? [] : ["repeat search was not answered from the cache"],
  });
  return rows;
}

function table(rows: Row[]): string {
  const lines = ["| Check | Time | Found | Result |", "| --- | ---: | --- | --- |"];
  for (const r of rows) {
    const result = r.problems.length === 0 ? "ok" : `FAIL: ${r.problems.join("; ")}`;
    lines.push(`| ${r.label} | ${r.ms} ms | ${r.found} | ${result} |`);
  }
  return lines.join("\n");
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const rows = await runAll();
  const md = table(rows);
  console.log(md);
  const summaryFile = process.env.GITHUB_STEP_SUMMARY;
  if (summaryFile) {
    const { appendFileSync } = await import("node:fs");
    appendFileSync(summaryFile, `## Live registry check\n\n${md}\n`);
  }
  process.exit(rows.some((r) => r.problems.length > 0) ? 1 : 0);
}
