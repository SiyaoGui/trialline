import { wholeArea } from "./areas";
import { describePlace, geocode, type Place } from "./geo";
import { getTrial, searchTrials } from "./trials";

export type ToolRunner = (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

export interface ToolDeps {
  fetcher?: typeof fetch;
  radiusMiles?: number;
}

/** Most searches a single call can reuse. A call rarely asks about more than a few conditions. */
const MAX_CACHED_RESULTS = 20;

/** Executes the function calls the model asks for. Errors come back as data so the model can explain them. */
export function createToolRunner(deps: ToolDeps = {}): ToolRunner {
  const fetcher = deps.fetcher ?? fetch;
  const placeCache = new Map<string, Place | null>();
  // Registry answers for this call only. Callers often ask again ("say that again", "what was the
  // second one?") and the model then repeats the same search; reusing the answer skips a
  // second registry round trip, so the caller waits less after the filler line. Errors are
  // never cached, so a retry really retries. The runner lives as long as one call, so
  // listings cannot go stale here.
  const resultCache = new Map<string, Record<string, unknown>>();

  function remember(key: string, value: Record<string, unknown>): Record<string, unknown> {
    if (resultCache.size >= MAX_CACHED_RESULTS) {
      const oldest = resultCache.keys().next().value;
      if (oldest !== undefined) resultCache.delete(oldest);
    }
    resultCache.set(key, value);
    return value;
  }

  async function locate(text: unknown): Promise<Place | null> {
    if (typeof text !== "string" || !text.trim()) return null;
    const key = text.trim().toLowerCase();
    if (!placeCache.has(key)) placeCache.set(key, await geocode(text, fetcher));
    return placeCache.get(key) ?? null;
  }

  return async (name, args) => {
    try {
      if (name === "find_trials") {
        const condition = typeof args.condition === "string" ? args.condition.trim() : "";
        if (!condition) return { error: "No condition given. Ask the caller which condition." };
        const location = typeof args.location === "string" ? args.location.trim() : "";
        if (!location) {
          return { error: "No location given. Ask which city they are in, or which country or U.S. state for a wider search." };
        }
        const age = typeof args.age === "number" && args.age > 0 && args.age < 120 ? args.age : undefined;
        const sex = args.sex === "male" || args.sex === "female" ? args.sex : undefined;
        const area = wholeArea(location);
        if (area) {
          const key = JSON.stringify(["area", condition.toLowerCase(), area.kind, area.name, age ?? null, sex ?? null]);
          const cached = resultCache.get(key);
          if (cached) return cached;
          const result = await searchTrials({ condition, area, age, sex, limit: 3 }, fetcher);
          return remember(key, {
            searchedIn: `anywhere in ${area.spoken}`,
            scope: area.kind,
            note:
              `The caller named a whole ${area.kind === "country" ? "country" : "state"}, so these results cover all of ${area.spoken}, ` +
              "not the area near them. Say that, and offer to search near their city instead for closer sites.",
            ...result,
          });
        }
        const place = await locate(location);
        if (!place) {
          return { error: `Could not find a place called "${String(args.location ?? "")}". Ask for a nearby larger city.` };
        }
        const key = JSON.stringify(["find", condition.toLowerCase(), place.lat, place.lon, age ?? null, sex ?? null]);
        const cached = resultCache.get(key);
        if (cached) return cached;
        const result = await searchTrials(
          { condition, near: place, radiusMiles: deps.radiusMiles ?? 75, age, sex, limit: 3 },
          fetcher,
        );
        return remember(key, {
          searchedNear: describePlace(place),
          radiusMiles: deps.radiusMiles ?? 75,
          ...result,
        });
      }
      if (name === "trial_details") {
        const id = typeof args.nct_id === "string" ? args.nct_id.replace(/\s+/g, "") : "";
        // A caller who only named a country or state gets a site there, not the first site
        // worldwide, and the geocoder is skipped so "Denmark" never becomes a small U.S. town.
        const area = typeof args.location === "string" ? wholeArea(args.location) : undefined;
        const place = area ? null : await locate(args.location);
        const key = JSON.stringify([
          "details",
          id.toUpperCase(),
          area ? `${area.kind}:${area.name}` : null,
          place?.lat ?? null,
          place?.lon ?? null,
        ]);
        const cached = resultCache.get(key);
        if (cached) return cached;
        const trial = await getTrial(id, place ?? undefined, fetcher, area);
        if (!trial) return { error: `No trial found with number ${id}.` };
        if (area && trial.nearestSite?.outsideArea) {
          return remember(key, {
            trial,
            note: `This trial lists no site in ${area.spoken}. Say so, and name the site given here only as the closest listed option.`,
          });
        }
        return remember(key, area ? { trial, siteIn: area.spoken } : { trial });
      }
      return { error: `Unknown tool ${name}` };
    } catch (err) {
      return { error: `The registry lookup failed: ${(err as Error).message}. Apologise and offer to try again.` };
    }
  };
}
import { wholeArea } from "./areas";
import { describePlace, geocode, type Place } from "./geo";
import { getTrial, searchTrials } from "./trials";

export type ToolRunner = (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

export interface ToolDeps {
  fetcher?: typeof fetch;
  radiusMiles?: number;
}

/** Most searches a single call can reuse. A call rarely asks about more than a few conditions. */
const MAX_CACHED_RESULTS = 20;

/** Executes the function calls the model asks for. Errors come back as data so the model can explain them. */
export function createToolRunner(deps: ToolDeps = {}): ToolRunner {
  const fetcher = deps.fetcher ?? fetch;
  const placeCache = new Map<string, Place | null>();
  // Registry answers for this call only. Callers often ask again ("say that again", "what was the
  // second one?") and the model then repeats the same search; reusing the answer skips a
  // second registry round trip, so the caller waits less after the filler line. Errors are
  // never cached, so a retry really retries. The runner lives as long as one call, so
  // listings cannot go stale here.
  const resultCache = new Map<string, Record<string, unknown>>();

  function remember(key: string, value: Record<string, unknown>): Record<string, unknown> {
    if (resultCache.size >= MAX_CACHED_RESULTS) {
      const oldest = resultCache.keys().next().value;
      if (oldest !== undefined) resultCache.delete(oldest);
    }
    resultCache.set(key, value);
    return value;
  }

  async function locate(text: unknown): Promise<Place | null> {
    if (typeof text !== "string" || !text.trim()) return null;
    const key = text.trim().toLowerCase();
    if (!placeCache.has(key)) placeCache.set(key, await geocode(text, fetcher));
    return placeCache.get(key) ?? null;
  }

  return async (name, args) => {
    try {
      if (name === "find_trials") {
        const condition = typeof args.condition === "string" ? args.condition.trim() : "";
        if (!condition) return { error: "No condition given. Ask the caller which condition." };
        const location = typeof args.location === "string" ? args.location.trim() : "";
        if (!location) {
          return { error: "No location given. Ask which city they are in, or which country or U.S. state for a wider search." };
        }
        const age = typeof args.age === "number" && args.age > 0 && args.age < 120 ? args.age : undefined;
        const sex = args.sex === "male" || args.sex === "female" ? args.sex : undefined;
        const area = wholeArea(location);
        if (area) {
          const key = JSON.stringify(["area", condition.toLowerCase(), area.kind, area.name, age ?? null, sex ?? null]);
          const cached = resultCache.get(key);
          if (cached) return cached;
          const result = await searchTrials({ condition, area, age, sex, limit: 3 }, fetcher);
          return remember(key, {
            searchedIn: `anywhere in ${area.spoken}`,
            scope: area.kind,
            note:
              `The caller named a whole ${area.kind === "country" ? "country" : "state"}, so these results cover all of ${area.spoken}, ` +
              "not the area near them. Say that, and offer to search near their city instead for closer sites.",
            ...result,
          });
        }
        const place = await locate(location);
        if (!place) {
          return { error: `Could not find a place called "${String(args.location ?? "")}". Ask for a nearby larger city.` };
        }
        const key = JSON.stringify(["find", condition.toLowerCase(), place.lat, place.lon, age ?? null, sex ?? null]);
        const cached = resultCache.get(key);
        if (cached) return cached;
        const result = await searchTrials(
          { condition, near: place, radiusMiles: deps.radiusMiles ?? 75, age, sex, limit: 3 },
          fetcher,
        );
        return remember(key, {
          searchedNear: describePlace(place),
          radiusMiles: deps.radiusMiles ?? 75,
          ...result,
        });
      }
      if (name === "trial_details") {
        const id = typeof args.nct_id === "string" ? args.nct_id.replace(/\s+/g, "") : "";
        const place = await locate(args.location);
        const key = JSON.stringify(["details", id.toUpperCase(), place?.lat ?? null, place?.lon ?? null]);
        const cached = resultCache.get(key);
        if (cached) return cached;
        const trial = await getTrial(id, place ?? undefined, fetcher);
        if (!trial) return { error: `No trial found with number ${id}.` };
        return remember(key, { trial });
      }
      return { error: `Unknown tool ${name}` };
    } catch (err) {
      return { error: `The registry lookup failed: ${(err as Error).message}. Apologise and offer to try again.` };
    }
  };
}
