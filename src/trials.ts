import type { Area } from "./areas";
import { haversineMiles, USER_AGENT, type LatLon } from "./geo";

export const CTGOV_API = "https://clinicaltrials.gov/api/v2";

// --- ClinicalTrials.gov API v2 response shapes (only the fields we read) ---

export interface CtgContact {
  name?: string;
  role?: string;
  phone?: string;
  phoneExt?: string;
  email?: string;
}

export interface CtgLocation {
  facility?: string;
  status?: string;
  city?: string;
  state?: string;
  country?: string;
  contacts?: CtgContact[];
  geoPoint?: LatLon;
}

export interface CtgStudy {
  protocolSection?: {
    identificationModule?: { nctId?: string; briefTitle?: string; acronym?: string };
    statusModule?: { overallStatus?: string };
    designModule?: { phases?: string[] };
    conditionsModule?: { conditions?: string[] };
    eligibilityModule?: {
      eligibilityCriteria?: string;
      minimumAge?: string;
      maximumAge?: string;
      sex?: string;
      healthyVolunteers?: boolean;
    };
    contactsLocationsModule?: { centralContacts?: CtgContact[]; locations?: CtgLocation[] };
  };
}

// --- What the voice agent gets back ---

export interface TrialSummary {
  nctId: string;
  title: string;
  phase?: string;
  ages: string;
  sex: string;
  acceptsHealthyVolunteers: boolean;
  keyCriteria: string[];
  exclusions?: string[];
  nearestSite?: {
    facility: string;
    place: string;
    distanceMiles?: number;
    /** Set when the caller named a country or state and the trial has no site there. */
    outsideArea?: boolean;
  };
  /** The trial number as the voice should read it: "N C T 0 9 0 0 ...". */
  nctSpoken: string;
  contact?: { name?: string; phone?: string; phoneSpoken?: string; email?: string };
  url: string;
}

export interface SearchOptions {
  condition: string;
  near?: LatLon;
  radiusMiles?: number;
  /** Search a whole country or U.S. state instead of a radius around a point. */
  area?: Area;
  age?: number;
  sex?: "male" | "female";
  limit?: number;
}

export interface SearchResult {
  totalRecruiting: number;
  matchingAfterFilters: number;
  trials: TrialSummary[];
}

const PHASE_NAMES: Record<string, string> = {
  EARLY_PHASE1: "early phase 1",
  PHASE1: "phase 1",
  PHASE2: "phase 2",
  PHASE3: "phase 3",
  PHASE4: "phase 4",
};

export function spokenPhase(phases: string[] | undefined): string | undefined {
  const names = (phases ?? []).map((p) => PHASE_NAMES[p]).filter((p): p is string => !!p);
  if (names.length === 0) return undefined;
  if (names.length === 1) return names[0];
  return names.map((n, i) => (i === 0 ? n : n.replace("phase ", ""))).join(" and ");
}

/** "18 Years" -> 18, "6 Months" -> 0.5, missing or "N/A" -> undefined */
export function parseAgeYears(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const m = /([\d.]+)\s*(year|month|week|day)/i.exec(text);
  if (!m) return undefined;
  const n = Number(m[1]);
  const unit = m[2]!.toLowerCase();
  if (unit === "year") return n;
  if (unit === "month") return n / 12;
  if (unit === "week") return n / 52;
  return n / 365;
}

function agesText(min?: string, max?: string): string {
  const lo = parseAgeYears(min);
  const hi = parseAgeYears(max);
  if (lo === undefined && hi === undefined) return "any age";
  if (lo !== undefined && hi === undefined) return `${formatAge(lo)} and older`;
  if (lo === undefined && hi !== undefined) return `up to ${formatAge(hi)}`;
  return `${formatAge(lo!)} to ${formatAge(hi!)}`;
}

function formatAge(years: number): string {
  if (years >= 1) return `${Math.round(years)} years`;
  return `${Math.round(years * 12)} months`;
}

function sexText(sex?: string): string {
  if (sex === "FEMALE") return "women only";
  if (sex === "MALE") return "men only";
  return "all sexes";
}

/** Pulls the bullet points out of the free-text criteria block. */
export function criteriaBullets(text: string | undefined, section: "inclusion" | "exclusion", max: number): string[] {
  if (!text) return [];
  const lower = text.toLowerCase();
  const incAt = lower.indexOf("inclusion criteria");
  const excAt = lower.indexOf("exclusion criteria");
  let block: string;
  if (section === "inclusion") {
    block = text.slice(incAt >= 0 ? incAt : 0, excAt > incAt ? excAt : undefined);
  } else {
    if (excAt < 0) return [];
    block = text.slice(excAt);
  }
  return block
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^([*\-•]|\d+[.)])\s+/.test(line))
    .map((line) => line.replace(/^([*\-•]|\d+[.)])\s+/, "").replace(/\s+/g, " "))
    .filter((line) => line.length > 3)
    .slice(0, max)
    .map((line) => (line.length > 180 ? `${line.slice(0, 177)}...` : line));
}

/** "NCT05549609" -> "N C T 0 5 5 4 9 6 0 9", so text-to-speech never reads it as one big number. */
export function spellOut(text: string): string {
  return text.replace(/[^0-9A-Za-z]/g, "").toUpperCase().split("").join(" ");
}

/**
 * Turns a registry phone number into groups of single digits, the way people
 * read numbers out on the phone: "512-555-0199" -> "5 1 2, 5 5 5, 0 1 9 9".
 * Keeps the grouping the registry used; a "+1" prefix becomes "plus 1".
 * Returns undefined when the text has too few digits to be a phone number.
 */
export function speakPhone(phone: string, ext?: string): string | undefined {
  const plus = phone.trim().startsWith("+");
  const groups = phone.match(/\d+/g) ?? [];
  if (groups.join("").length < 7) return undefined;
  const spoken = groups.map((g) => g.split("").join(" "));
  if (plus) spoken[0] = `plus ${spoken[0]}`;
  let out = spoken.join(", ");
  if (ext && /\d/.test(ext)) out += `, extension ${ext.replace(/\D/g, "").split("").join(" ")}`;
  return out;
}

function pickContact(contacts: CtgContact[] | undefined): TrialSummary["contact"] | undefined {
  const c = (contacts ?? []).find((x) => x.phone) ?? (contacts ?? []).find((x) => x.email);
  if (!c) return undefined;
  const phone = c.phone ? (c.phoneExt ? `${c.phone} extension ${c.phoneExt}` : c.phone) : undefined;
  const phoneSpoken = c.phone ? speakPhone(c.phone, c.phoneExt) : undefined;
  return { name: c.name, phone, phoneSpoken, email: c.email };
}

/** True when the site is in the country or U.S. state the caller named. */
export function siteInArea(loc: CtgLocation, area: Area): boolean {
  if (area.kind === "country") return loc.country === area.name;
  return loc.country === "United States" && loc.state === area.name;
}

export function summarizeStudy(study: CtgStudy, near?: LatLon, detail = false, area?: Area): TrialSummary | null {
  const p = study.protocolSection;
  const nctId = p?.identificationModule?.nctId;
  if (!p || !nctId) return null;
  const elig = p.eligibilityModule ?? {};
  const locations = p.contactsLocationsModule?.locations ?? [];
  const recruiting = locations.filter((l) => !l.status || l.status === "RECRUITING");
  let candidates = recruiting.length > 0 ? recruiting : locations;
  let outsideArea = false;
  if (area) {
    // Name a site in the caller's country or state, not the first site worldwide.
    const local = candidates.filter((l) => siteInArea(l, area));
    if (local.length > 0) candidates = local;
    else outsideArea = true;
  }

  let nearest: CtgLocation | undefined;
  let nearestMiles: number | undefined;
  if (near) {
    for (const loc of candidates) {
      if (!loc.geoPoint) continue;
      const d = haversineMiles(near, loc.geoPoint);
      if (nearestMiles === undefined || d < nearestMiles) {
        nearest = loc;
        nearestMiles = d;
      }
    }
  }
  nearest ??= candidates[0];

  const contact =
    pickContact(nearest?.contacts) ?? pickContact(p.contactsLocationsModule?.centralContacts);

  return {
    nctId,
    title: p.identificationModule?.briefTitle ?? nctId,
    nctSpoken: spellOut(nctId),
    phase: spokenPhase(p.designModule?.phases),
    ages: agesText(elig.minimumAge, elig.maximumAge),
    sex: sexText(elig.sex),
    acceptsHealthyVolunteers: elig.healthyVolunteers === true,
    keyCriteria: criteriaBullets(elig.eligibilityCriteria, "inclusion", detail ? 6 : 3),
    exclusions: detail ? criteriaBullets(elig.eligibilityCriteria, "exclusion", 4) : undefined,
    nearestSite: nearest
      ? {
          facility: nearest.facility ?? "unnamed site",
          place: [nearest.city, nearest.state, nearest.country].filter(Boolean).join(", "),
          distanceMiles: nearestMiles === undefined ? undefined : Math.round(nearestMiles),
          ...(outsideArea ? { outsideArea: true } : {}),
        }
      : undefined,
    contact,
    url: `https://clinicaltrials.gov/study/${nctId}`,
  };
}

function eligibleFor(study: CtgStudy, age?: number, sex?: "male" | "female"): boolean {
  const e = study.protocolSection?.eligibilityModule;
  if (!e) return true;
  if (age !== undefined) {
    const lo = parseAgeYears(e.minimumAge);
    const hi = parseAgeYears(e.maximumAge);
    if (lo !== undefined && age < lo) return false;
    if (hi !== undefined && age > hi) return false;
  }
  if (sex === "male" && e.sex === "FEMALE") return false;
  if (sex === "female" && e.sex === "MALE") return false;
  return true;
}

export function buildSearchUrl(opts: SearchOptions, pageSize = 50): string {
  const url = new URL(`${CTGOV_API}/studies`);
  url.searchParams.set("query.cond", opts.condition);
  url.searchParams.set("filter.overallStatus", "RECRUITING");
  if (opts.area && !opts.near) {
    url.searchParams.set("query.locn", opts.area.name);
  }
  if (opts.near) {
    const r = opts.radiusMiles ?? 75;
    url.searchParams.set(
      "filter.geo",
      `distance(${opts.near.lat.toFixed(4)},${opts.near.lon.toFixed(4)},${r}mi)`,
    );
  }
  url.searchParams.set("countTotal", "true");
  url.searchParams.set("pageSize", String(pageSize));
  return url.toString();
}

export async function searchTrials(opts: SearchOptions, fetcher: typeof fetch = fetch): Promise<SearchResult> {
  const res = await fetcher(buildSearchUrl(opts), {
    headers: { accept: "application/json", "user-agent": USER_AGENT },
  });
  if (!res.ok) throw new Error(`ClinicalTrials.gov search failed with HTTP ${res.status}`);
  const data = (await res.json()) as { studies?: CtgStudy[]; totalCount?: number };
  const studies = data.studies ?? [];
  const area = opts.near ? undefined : opts.area;
  // The location search is a text match, so "Georgia" can also find a site in the country
  // Georgia, and a study can match through a site that has stopped recruiting. Keep only
  // studies with a recruiting site really in the area.
  const inArea = (s: CtgStudy) =>
    !area ||
    (s.protocolSection?.contactsLocationsModule?.locations ?? []).some(
      (l) => (!l.status || l.status === "RECRUITING") && siteInArea(l, area),
    );
  const filtered = studies.filter((s) => inArea(s) && eligibleFor(s, opts.age, opts.sex));
  const summaries = filtered
    .map((s) => summarizeStudy(s, opts.near, false, area))
    .filter((s): s is TrialSummary => s !== null)
    .sort(
      (a, b) =>
        (a.nearestSite?.distanceMiles ?? Number.MAX_SAFE_INTEGER) -
        (b.nearestSite?.distanceMiles ?? Number.MAX_SAFE_INTEGER),
    );
  return {
    totalRecruiting: data.totalCount ?? studies.length,
    matchingAfterFilters: summaries.length,
    trials: summaries.slice(0, opts.limit ?? 3),
  };
}

export async function getTrial(
  nctId: string,
  near?: LatLon,
  fetcher: typeof fetch = fetch,
  area?: Area,
): Promise<TrialSummary | null> {
  if (!/^NCT\d{8}$/i.test(nctId)) return null;
  const res = await fetcher(`${CTGOV_API}/studies/${nctId.toUpperCase()}`, {
    headers: { accept: "application/json", "user-agent": USER_AGENT },
  });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`ClinicalTrials.gov lookup failed with HTTP ${res.status}`);
  return summarizeStudy((await res.json()) as CtgStudy, near, true, area);
}
