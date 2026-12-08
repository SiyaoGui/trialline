export const USER_AGENT = "TrialLine/0.1 (+https://github.com/SiyaoGui/trialline)";

export interface LatLon {
  lat: number;
  lon: number;
}

export interface Place extends LatLon {
  name: string;
  region?: string;
  country?: string;
}

const EARTH_RADIUS_MILES = 3958.8;

export function haversineMiles(a: LatLon, b: LatLon): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.min(1, Math.sqrt(h)));
}

interface OpenMeteoResult {
  name: string;
  latitude: number;
  longitude: number;
  country?: string;
  country_code?: string;
  admin1?: string;
}

/**
 * Turns what the caller said ("Austin, Texas", "Copenhagen") into coordinates
 * with the free Open-Meteo geocoding API. The text before the first comma is
 * the place name; anything after it is used to pick between places with the
 * same name (Paris, Texas vs Paris, France).
 */
export async function geocode(query: string, fetcher: typeof fetch = fetch): Promise<Place | null> {
  const [name, ...rest] = query
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!name) return null;
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.searchParams.set("name", name);
  url.searchParams.set("count", "10");
  url.searchParams.set("language", "en");
  url.searchParams.set("format", "json");
  const res = await fetcher(url.toString(), { headers: { "user-agent": USER_AGENT } });
  if (!res.ok) throw new Error(`geocoding failed with HTTP ${res.status}`);
  const data = (await res.json()) as { results?: OpenMeteoResult[] };
  const results = data.results ?? [];
  if (results.length === 0) return null;
  const hint = rest.join(" ").toLowerCase();
  const matchesHint = (r: OpenMeteoResult) =>
    [r.admin1, r.country].some((v) => v !== undefined && hint.includes(v.toLowerCase())) ||
    (r.country_code !== undefined && hint.split(/\s+/).includes(r.country_code.toLowerCase()));
  const pick = (hint ? results.find(matchesHint) : undefined) ?? results[0]!;
  return {
    name: pick.name,
    region: pick.admin1,
    country: pick.country,
    lat: pick.latitude,
    lon: pick.longitude,
  };
}

export function describePlace(p: Place): string {
  return [p.name, p.region, p.country].filter((v, i, a) => v && a.indexOf(v) === i).join(", ");
}
