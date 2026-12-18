/**
 * Callers sometimes name only a country ("I'm in Denmark") or a U.S. state
 * ("somewhere in Ohio"). The geocoder can match that to a town with the
 * same name (there is a Denmark in South Carolina), and the search would then
 * look 75 miles around the wrong place. This module spots those answers so
 * the search can cover the whole country or state instead, and say so.
 *
 * Names on the right are spelled the way ClinicalTrials.gov stores them in
 * a site's `country` or `state` field.
 */

export interface Area {
  kind: "country" | "state";
  /** Registry spelling, e.g. "United States", "Korea, Republic of", "Texas". */
  name: string;
  /** How the voice should say it, e.g. "South Korea". */
  spoken: string;
}

const COUNTRIES: Record<string, [registry: string, spoken?: string]> = {
  "united states": ["United States"],
  "united states of america": ["United States", "the United States"],
  usa: ["United States", "the United States"],
  us: ["United States", "the United States"],
  america: ["United States", "the United States"],
  "united kingdom": ["United Kingdom", "the United Kingdom"],
  uk: ["United Kingdom", "the United Kingdom"],
  britain: ["United Kingdom", "the United Kingdom"],
  "great britain": ["United Kingdom", "the United Kingdom"],
  england: ["United Kingdom", "the United Kingdom"],
  scotland: ["United Kingdom", "the United Kingdom"],
  wales: ["United Kingdom", "the United Kingdom"],
  canada: ["Canada"],
  mexico: ["Mexico"],
  brazil: ["Brazil"],
  argentina: ["Argentina"],
  chile: ["Chile"],
  colombia: ["Colombia"],
  peru: ["Peru"],
  "puerto rico": ["Puerto Rico"],
  spain: ["Spain"],
  france: ["France"],
  germany: ["Germany"],
  italy: ["Italy"],
  portugal: ["Portugal"],
  netherlands: ["Netherlands", "the Netherlands"],
  holland: ["Netherlands", "the Netherlands"],
  belgium: ["Belgium"],
  switzerland: ["Switzerland"],
  austria: ["Austria"],
  ireland: ["Ireland"],
  denmark: ["Denmark"],
  sweden: ["Sweden"],
  norway: ["Norway"],
  finland: ["Finland"],
  iceland: ["Iceland"],
  poland: ["Poland"],
  "czech republic": ["Czechia", "the Czech Republic"],
  czechia: ["Czechia"],
  hungary: ["Hungary"],
  greece: ["Greece"],
  turkey: ["Turkey"],
  türkiye: ["Turkey"],
  israel: ["Israel"],
  egypt: ["Egypt"],
  "south africa": ["South Africa"],
  india: ["India"],
  china: ["China"],
  japan: ["Japan"],
  "south korea": ["Korea, Republic of", "South Korea"],
  korea: ["Korea, Republic of", "South Korea"],
  taiwan: ["Taiwan"],
  singapore: ["Singapore"],
  australia: ["Australia"],
  "new zealand": ["New Zealand"],
  // Spanish names, since the line also takes calls in Spanish.
  "estados unidos": ["United States", "Estados Unidos"],
  méxico: ["Mexico", "México"],
  españa: ["Spain", "España"],
  "perú": ["Peru", "Perú"],
};

const US_STATES = [
  "Alabama", "Alaska", "Arizona", "Arkansas", "California", "Colorado", "Connecticut", "Delaware",
  "Florida", "Georgia", "Hawaii", "Idaho", "Illinois", "Indiana", "Iowa", "Kansas", "Kentucky",
  "Louisiana", "Maine", "Maryland", "Massachusetts", "Michigan", "Minnesota", "Mississippi",
  "Missouri", "Montana", "Nebraska", "Nevada", "New Hampshire", "New Jersey", "New Mexico",
  "New York", "North Carolina", "North Dakota", "Ohio", "Oklahoma", "Oregon", "Pennsylvania",
  "Rhode Island", "South Carolina", "South Dakota", "Tennessee", "Texas", "Utah", "Vermont",
  "Virginia", "Washington", "West Virginia", "Wisconsin", "Wyoming",
];

/**
 * Callers who say "New York" or "Washington" usually mean the city, so these
 * count as a whole state only when the caller says "state" ("New York State",
 * "the state of Washington").
 */
const CITY_FIRST = new Set(["new york", "washington"]);

/** Strips filler like "I'm in" and "somewhere in", and punctuation. */
function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[.!?]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(i'?m |i am |we'?re |we are )?(living |based )?(somewhere |anywhere )?(in |en )?/, "")
    .replace(/^the (?!state of )/, "")
    .trim();
}

/**
 * Returns the country or U.S. state when the caller's answer is only that,
 * otherwise undefined so the normal city search runs.
 */
export function wholeArea(location: string): Area | undefined {
  const key = normalise(location);
  if (!key) return undefined;
  const country = COUNTRIES[key];
  if (country) return { kind: "country", name: country[0], spoken: country[1] ?? country[0] };
  const saidState = /^(the )?state of /.test(key) || / state$/.test(key);
  const bare = key.replace(/^(the )?state of /, "").replace(/ state$/, "").replace(/,? (usa|us|united states)$/, "");
  const state = US_STATES.find((s) => s.toLowerCase() === bare);
  if (!state) return undefined;
  if (CITY_FIRST.has(bare) && !saidState) return undefined;
  return { kind: "state", name: state, spoken: state };
}
