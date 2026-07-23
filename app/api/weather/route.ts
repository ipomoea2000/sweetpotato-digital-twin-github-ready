import { NextResponse } from "next/server";

export const revalidate = 21_600;

const LAT = 32.1632;
const LON = -91.7207;
const LOCATION_NAME = "Winnsboro, Louisiana";
const DAY_MS = 86_400_000;

type DailyWeather = {
  date: string;
  tminF: number;
  tmaxF: number;
  rainIn: number;
  source: "NOAA observed" | "NWS forecast" | "seasonal projection";
};

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function dayOfYear(date: Date) {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  return Math.floor((date.getTime() - start) / DAY_MS);
}

function seasonalWeather(date: Date) {
  const doy = dayOfYear(date);
  const mean = 72 + 12 * Math.sin(((doy - 115) / 365) * 2 * Math.PI);
  return {
    tminF: Math.round((mean - 9) * 10) / 10,
    tmaxF: Math.round((mean + 9) * 10) / 10,
    rainIn: 1 / 7,
  };
}

function distanceSquared(lat1: number, lon1: number, lat2: number, lon2: number) {
  return (lat1 - lat2) ** 2 + (lon1 - lon2) ** 2;
}

function parseIsoDurationHours(value: string) {
  const match = value.match(/P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/);
  if (!match) return 0;
  return Number(match[1] ?? 0) * 24 + Number(match[2] ?? 0) + Number(match[3] ?? 0) / 60;
}

function distributeGridPrecipitation(values: Array<{ validTime?: string; value?: number | null }>) {
  const dailyMm = new Map<string, number>();

  for (const item of values) {
    if (!item.validTime || item.value === null || item.value === undefined) continue;
    const [startText, durationText = "PT1H"] = item.validTime.split("/");
    const start = new Date(startText);
    const hours = Math.max(1, parseIsoDurationHours(durationText));
    const mmPerHour = Number(item.value) / hours;

    for (let hour = 0; hour < Math.ceil(hours); hour += 1) {
      const timestamp = new Date(start.getTime() + hour * 3_600_000);
      const date = isoDate(timestamp);
      const fraction = Math.min(1, hours - hour);
      dailyMm.set(date, (dailyMm.get(date) ?? 0) + mmPerHour * fraction);
    }
  }

  return dailyMm;
}

async function fetchObserved(startDate: string, endDate: string): Promise<DailyWeather[]> {
  const params = new URLSearchParams({
    dataset: "daily-summaries",
    dataTypes: "TMAX,TMIN,PRCP",
    startDate,
    endDate,
    boundingBox: "32.50,-92.10,31.85,-91.30",
    format: "json",
    units: "standard",
    includeAttributes: "false",
    includeStationName: "true",
    includeStationLocation: "true",
  });

  const response = await fetch(`https://www.ncei.noaa.gov/access/services/data/v1?${params}`, {
    next: { revalidate },
  });
  if (!response.ok) throw new Error(`NCEI request failed (${response.status})`);

  const rows = (await response.json()) as Record<string, string>[];
  const stations = new Map<string, { rows: Record<string, string>[]; lat: number; lon: number }>();

  for (const row of rows) {
    if (!row.STATION || !row.DATE) continue;
    const lat = Number(row.LATITUDE);
    const lon = Number(row.LONGITUDE);
    const existing = stations.get(row.STATION) ?? { rows: [], lat, lon };
    existing.rows.push(row);
    stations.set(row.STATION, existing);
  }

  const candidates = [...stations.entries()]
    .map(([id, station]) => ({
      id,
      ...station,
      complete: station.rows.filter((row) => Number.isFinite(Number(row.TMIN)) && Number.isFinite(Number(row.TMAX))).length,
      distance: distanceSquared(station.lat, station.lon, LAT, LON),
    }))
    .sort((a, b) => b.complete - a.complete || a.distance - b.distance);

  const selected = candidates[0];
  if (!selected) return [];

  return selected.rows
    .filter((row) => Number.isFinite(Number(row.TMIN)) && Number.isFinite(Number(row.TMAX)))
    .map((row) => ({
      date: row.DATE.slice(0, 10),
      tminF: Number(row.TMIN),
      tmaxF: Number(row.TMAX),
      rainIn: Number.isFinite(Number(row.PRCP)) ? Math.max(0, Number(row.PRCP)) : 0,
      source: "NOAA observed" as const,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

async function fetchForecast(): Promise<DailyWeather[]> {
  const pointResponse = await fetch(`https://api.weather.gov/points/${LAT},${LON}`, {
    headers: { "User-Agent": "sweetpotato-digital-mirror/1.2 (LSU AgCenter educational prototype)" },
    next: { revalidate: 3_600 },
  });
  if (!pointResponse.ok) throw new Error(`NWS points request failed (${pointResponse.status})`);
  const point = await pointResponse.json();
  const forecastUrl = point?.properties?.forecast;
  const gridUrl = point?.properties?.forecastGridData;
  if (!forecastUrl) throw new Error("NWS forecast URL unavailable");

  const [forecastResponse, gridResponse] = await Promise.all([
    fetch(forecastUrl, {
      headers: { "User-Agent": "sweetpotato-digital-mirror/1.2 (LSU AgCenter educational prototype)" },
      next: { revalidate: 3_600 },
    }),
    gridUrl
      ? fetch(gridUrl, {
          headers: { "User-Agent": "sweetpotato-digital-mirror/1.2 (LSU AgCenter educational prototype)" },
          next: { revalidate: 3_600 },
        })
      : Promise.resolve(null),
  ]);

  if (!forecastResponse.ok) throw new Error(`NWS forecast request failed (${forecastResponse.status})`);
  const forecast = await forecastResponse.json();
  const periods = forecast?.properties?.periods ?? [];
  const byDate = new Map<string, { day?: number; night?: number }>();

  for (const period of periods) {
    const date = String(period.startTime).slice(0, 10);
    const entry = byDate.get(date) ?? {};
    const temp = Number(period.temperature);
    if (!Number.isFinite(temp)) continue;
    if (period.isDaytime) entry.day = temp;
    else entry.night = temp;
    byDate.set(date, entry);
  }

  let rainByDate = new Map<string, number>();
  if (gridResponse?.ok) {
    const grid = await gridResponse.json();
    rainByDate = distributeGridPrecipitation(grid?.properties?.quantitativePrecipitation?.values ?? []);
  }

  return [...byDate.entries()]
    .filter(([, values]) => values.day !== undefined || values.night !== undefined)
    .map(([date, values]) => {
      const fallback = seasonalWeather(new Date(`${date}T12:00:00Z`));
      return {
        date,
        tminF: values.night ?? Math.min(values.day ?? fallback.tminF, fallback.tminF),
        tmaxF: values.day ?? Math.max(values.night ?? fallback.tmaxF, fallback.tmaxF),
        rainIn: Math.round(((rainByDate.get(date) ?? 0) / 25.4) * 100) / 100,
        source: "NWS forecast" as const,
      };
    })
    .sort((a, b) => a.date.localeCompare(b.date));
}

export async function GET() {
  const today = new Date();
  today.setUTCHours(12, 0, 0, 0);
  const start = new Date(Date.UTC(today.getUTCFullYear(), 3, 15));
  const observedEnd = new Date(today.getTime() - DAY_MS);
  const projectionEnd = new Date(today.getTime() + 260 * DAY_MS);

  let observed: DailyWeather[] = [];
  let forecast: DailyWeather[] = [];
  const warnings: string[] = [];

  try {
    observed = await fetchObserved(isoDate(start), isoDate(observedEnd));
  } catch (error) {
    warnings.push(error instanceof Error ? error.message : "NOAA observations unavailable");
  }

  try {
    forecast = await fetchForecast();
  } catch (error) {
    warnings.push(error instanceof Error ? error.message : "NWS forecast unavailable");
  }

  const observedMap = new Map(observed.map((entry) => [entry.date, entry]));
  const forecastMap = new Map(forecast.map((entry) => [entry.date, entry]));
  const daily: DailyWeather[] = [];

  for (let cursor = new Date(start); cursor <= projectionEnd; cursor = new Date(cursor.getTime() + DAY_MS)) {
    const date = isoDate(cursor);
    const record = observedMap.get(date) ?? forecastMap.get(date);
    if (record) {
      daily.push(record);
    } else {
      const seasonal = seasonalWeather(cursor);
      daily.push({ date, ...seasonal, source: "seasonal projection" });
    }
  }

  return NextResponse.json({
    location: { name: LOCATION_NAME, latitude: LAT, longitude: LON },
    generatedAt: new Date().toISOString(),
    forecastDays: forecast.length,
    warnings,
    daily,
  });
}
