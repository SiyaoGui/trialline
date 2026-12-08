import { describePlace, geocode, type Place } from "./geo";
import { getTrial, searchTrials } from "./trials";

export type ToolRunner = (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;

export interface ToolDeps {
  fetcher?: typeof fetch;
  radiusMiles?: number;
}

/** Executes the function calls the model asks for. Errors come back as data so the model can explain them. */
export function createToolRunner(deps: ToolDeps = {}): ToolRunner {
  const fetcher = deps.fetcher ?? fetch;
  const placeCache = new Map<string, Place | null>();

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
        const place = await locate(args.location);
        if (!place) {
          return { error: `Could not find a place called "${String(args.location ?? "")}". Ask for a nearby larger city.` };
        }
        const age = typeof args.age === "number" && args.age > 0 && args.age < 120 ? args.age : undefined;
        const sex = args.sex === "male" || args.sex === "female" ? args.sex : undefined;
        const result = await searchTrials(
          { condition, near: place, radiusMiles: deps.radiusMiles ?? 75, age, sex, limit: 3 },
          fetcher,
        );
        return {
          searchedNear: describePlace(place),
          radiusMiles: deps.radiusMiles ?? 75,
          ...result,
        };
      }
      if (name === "trial_details") {
        const id = typeof args.nct_id === "string" ? args.nct_id.replace(/\s+/g, "") : "";
        const place = await locate(args.location);
        const trial = await getTrial(id, place ?? undefined, fetcher);
        if (!trial) return { error: `No trial found with number ${id}.` };
        return { trial };
      }
      return { error: `Unknown tool ${name}` };
    } catch (err) {
      return { error: `The registry lookup failed: ${(err as Error).message}. Apologise and offer to try again.` };
    }
  };
}
