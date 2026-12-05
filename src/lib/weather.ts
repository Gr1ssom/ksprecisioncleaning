import "server-only";
import { APP_TZ } from "./format";

// Today's weather for My day from Open-Meteo (free, no key). Cached by Next for 30 minutes, so many
// people opening the page cost one request. Never throws: no forecast just hides the strip.

export type Hour = { t: string; temp: number; feels: number; pop: number; code: number; day: boolean; wind: number };
export type Weather = { hours: Hour[]; high: number; low: number; sunset: string | null };

export async function getWeather(lat: number, lng: number): Promise<Weather | null> {
  const q = new URLSearchParams({
    latitude: lat.toFixed(3), longitude: lng.toFixed(3), timezone: APP_TZ, forecast_days: "2",
    temperature_unit: "fahrenheit", wind_speed_unit: "mph", precipitation_unit: "inch",
    hourly: "temperature_2m,apparent_temperature,precipitation_probability,weather_code,is_day,wind_speed_10m",
    daily: "temperature_2m_max,temperature_2m_min,sunset",
  });
  try {
    const res = await fetch(`https://api.open-meteo.com/v1/forecast?${q}`, { next: { revalidate: 1800 }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) return null;
    const j = await res.json() as {
      hourly?: { time: string[]; temperature_2m: number[]; apparent_temperature: number[]; precipitation_probability: (number | null)[]; weather_code: number[]; is_day: number[]; wind_speed_10m: number[] };
      daily?: { temperature_2m_max: number[]; temperature_2m_min: number[]; sunset: string[] };
    };
    const h = j.hourly, d = j.daily;
    if (!h || !d) return null;
    const hours = h.time.map((t, i) => ({ t, temp: Math.round(h.temperature_2m[i]), feels: Math.round(h.apparent_temperature[i]), pop: h.precipitation_probability[i] ?? 0, code: h.weather_code[i], day: h.is_day[i] === 1, wind: Math.round(h.wind_speed_10m[i]) }));
    return { hours, high: Math.round(d.temperature_2m_max[0]), low: Math.round(d.temperature_2m_min[0]), sunset: d.sunset[0] ?? null };
  } catch {
    return null;
  }
}

/** A US town or ZIP → its name and coordinates (Open-Meteo geocoding), or null. */
export async function findPlace(name: string): Promise<{ name: string; lat: number; lng: number } | null> {
  const q = name.trim().slice(0, 80);
  if (!q) return null;
  try {
    // The geocoder matches a bare town name best; "Springfield, MO" → "Springfield", then prefer that state.
    const [town, state] = q.split(",").map((s) => s.trim());
    const res = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${new URLSearchParams({ name: town, count: "10", countryCode: "US", language: "en" })}`, { signal: AbortSignal.timeout(5000), cache: "no-store" });
    if (!res.ok) return null;
    const j = await res.json() as { results?: { name: string; latitude: number; longitude: number; admin1?: string; admin1_code?: string }[] };
    const rs = j.results ?? [];
    const st = state?.toLowerCase();
    const hit = (st && rs.find((r) => r.admin1?.toLowerCase() === st || r.admin1_code?.toLowerCase() === st || STATES[st]?.toLowerCase() === r.admin1?.toLowerCase())) || rs[0];
    return hit ? { name: [hit.name, hit.admin1].filter(Boolean).join(", "), lat: hit.latitude, lng: hit.longitude } : null;
  } catch {
    return null;
  }
}

const STATES: Record<string, string> = { al: "Alabama", ak: "Alaska", az: "Arizona", ar: "Arkansas", ca: "California", co: "Colorado", ct: "Connecticut", de: "Delaware", fl: "Florida", ga: "Georgia", hi: "Hawaii", id: "Idaho", il: "Illinois", in: "Indiana", ia: "Iowa", ks: "Kansas", ky: "Kentucky", la: "Louisiana", me: "Maine", md: "Maryland", ma: "Massachusetts", mi: "Michigan", mn: "Minnesota", ms: "Mississippi", mo: "Missouri", mt: "Montana", ne: "Nebraska", nv: "Nevada", nh: "New Hampshire", nj: "New Jersey", nm: "New Mexico", ny: "New York", nc: "North Carolina", nd: "North Dakota", oh: "Ohio", ok: "Oklahoma", or: "Oregon", pa: "Pennsylvania", ri: "Rhode Island", sc: "South Carolina", sd: "South Dakota", tn: "Tennessee", tx: "Texas", ut: "Utah", vt: "Vermont", va: "Virginia", wa: "Washington", wv: "West Virginia", wi: "Wisconsin", wy: "Wyoming" };
