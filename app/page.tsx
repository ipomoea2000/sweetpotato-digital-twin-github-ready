"use client";

import Image from "next/image";
import { useEffect, useMemo, useState } from "react";

const DAY_MS = 86_400_000;
const BASE_TEMP_F = 60;
const NIGHT_MIN_F = 60;
const PLANTING_CHECK_DAYS = 10;
const MAX_WATER_DEFICIT_PENALTY = 0.50;
const BASE_POTENTIAL_YIELD = 575;
const TARGET_HARVEST_GDD = 2000;
const TODAY = new Date();
TODAY.setHours(12, 0, 0, 0);

const plantingWindowStart = new Date(TODAY.getFullYear(), 3, 15);
const plantingWindowEnd = new Date(TODAY.getFullYear(), 6, 15);

const stages = [
  { maxGdd: 250, name: "Establishment", short: "Establishment", image: "/stages/01-establishment.svg", canopy: [5, 18] as [number, number] },
  { maxGdd: 550, name: "Storage-root initiation", short: "Root initiation", image: "/stages/02-initiation.svg", canopy: [18, 48] as [number, number] },
  { maxGdd: 1050, name: "Early bulking", short: "Early bulking", image: "/stages/03-early-bulking.svg", canopy: [48, 82] as [number, number] },
  { maxGdd: 1650, name: "Mid bulking", short: "Mid bulking", image: "/stages/04-mid-bulking.svg", canopy: [82, 96] as [number, number] },
  { maxGdd: Infinity, name: "Late bulking / harvest window", short: "Harvest window", image: "/stages/05-harvest.svg", canopy: [96, 88] as [number, number] },
];

type WeatherDay = {
  date: string;
  tminF: number;
  tmaxF: number;
  rainIn: number;
  source: "NOAA observed" | "NWS forecast" | "seasonal projection";
};

type WeatherResponse = {
  location: { name: string; latitude: number; longitude: number };
  generatedAt: string;
  forecastDays: number;
  warnings: string[];
  daily: WeatherDay[];
};

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function localIsoDate(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function dateToDayIndex(date: Date) {
  return Math.round((date.getTime() - plantingWindowStart.getTime()) / DAY_MS);
}

function dayIndexToDate(index: number) {
  return new Date(plantingWindowStart.getTime() + index * DAY_MS);
}

function gddForDay(day: WeatherDay) {
  return Math.max(0, (day.tmaxF + day.tminF) / 2 - BASE_TEMP_F);
}

function stageFromGdd(gdd: number) {
  let lowerBound = 0;
  for (let index = 0; index < stages.length; index += 1) {
    const stage = stages[index];
    if (gdd <= stage.maxGdd) {
      const upperBound = Number.isFinite(stage.maxGdd) ? stage.maxGdd : TARGET_HARVEST_GDD;
      const progress = clamp((gdd - lowerBound) / Math.max(1, upperBound - lowerBound), 0, 1);
      return { ...stage, progress, index };
    }
    lowerBound = stage.maxGdd;
  }
  return { ...stages[stages.length - 1], progress: 1, index: stages.length - 1 };
}

function interpolate(range: [number, number], t: number) {
  return range[0] + (range[1] - range[0]) * t;
}

function weeklyWaterTargetForDap(dap: number) {
  if (dap <= 20) return 0.65;
  if (dap <= 40) return 0.85;
  if (dap <= 70) return 1.125;
  if (dap <= 100) return 1.375;
  return 0.875;
}

function cumulativeWaterRequirement(dap: number) {
  let total = 0;
  for (let day = 1; day <= dap; day += 1) total += weeklyWaterTargetForDap(day) / 7;
  return total;
}

function formatDate(date: Date, includeYear = true) {
  return date.toLocaleDateString("en-US", includeYear
    ? { month: "short", day: "numeric", year: "numeric" }
    : { month: "short", day: "numeric" });
}

function Gauge({ value, label, detail }: { value: number; label: string; detail: string }) {
  const safe = clamp(value, 0, 100);
  return (
    <div className="gaugeCard">
      <div className="gauge" style={{ "--gauge": `${safe * 3.6}deg` } as React.CSSProperties}>
        <div><strong>{Math.round(safe)}%</strong><span>{label}</span></div>
      </div>
      <small>{detail}</small>
    </div>
  );
}

export default function Home() {
  const maxSlider = dateToDayIndex(plantingWindowEnd);
  const defaultDate = new Date(TODAY.getFullYear(), 4, 10);
  const [plantingDayIndex, setPlantingDayIndex] = useState(clamp(dateToDayIndex(defaultDate), 0, maxSlider));
  const [irrigationPerWeek, setIrrigationPerWeek] = useState(0);
  const [weather, setWeather] = useState<WeatherResponse | null>(null);
  const [weatherError, setWeatherError] = useState("");

  useEffect(() => {
    fetch("/api/weather")
      .then((response) => {
        if (!response.ok) throw new Error(`Weather request failed (${response.status})`);
        return response.json();
      })
      .then(setWeather)
      .catch((error) => setWeatherError(error instanceof Error ? error.message : "Weather data unavailable"));
  }, []);

  const model = useMemo(() => {
    const plantingDate = dayIndexToDate(plantingDayIndex);
    const dap = Math.max(0, Math.floor((TODAY.getTime() - plantingDate.getTime()) / DAY_MS));
    const daily = weather?.daily ?? [];
    const map = new Map(daily.map((day) => [day.date, day]));

    const plantingNights: WeatherDay[] = [];
    for (let i = 0; i < PLANTING_CHECK_DAYS; i += 1) {
      const date = new Date(plantingDate.getTime() + i * DAY_MS);
      const record = map.get(localIsoDate(date));
      if (record) plantingNights.push(record);
    }

    const completeCheck = plantingNights.length === PLANTING_CHECK_DAYS;
    const coldestNight = plantingNights.length ? Math.min(...plantingNights.map((day) => day.tminF)) : null;
    const suitable = completeCheck && plantingNights.every((day) => day.tminF >= NIGHT_MIN_F);
    const projectedNights = plantingNights.filter((day) => day.source === "seasonal projection").length;
    const forecastNights = plantingNights.filter((day) => day.source === "NWS forecast").length;
    const observedNights = plantingNights.filter((day) => day.source === "NOAA observed").length;

    let rawGdd = 0;
    let cumulativeRain = 0;
    let observedGddDays = 0;
    let totalGddDays = 0;
    if (suitable && plantingDate <= TODAY) {
      for (let cursor = new Date(plantingDate); cursor <= TODAY; cursor = new Date(cursor.getTime() + DAY_MS)) {
        const record = map.get(localIsoDate(cursor));
        if (!record) continue;
        rawGdd += gddForDay(record);
        cumulativeRain += record.rainIn;
        totalGddDays += 1;
        if (record.source === "NOAA observed") observedGddDays += 1;
      }
    }

    const gdd = Math.round(rawGdd);
    const stage = stageFromGdd(gdd);
    const canopyCover = suitable ? Math.round(interpolate(stage.canopy, stage.progress)) : 0;
    const thermalProgress = clamp(gdd / TARGET_HARVEST_GDD, 0, 1);
    const sigmoid = 1 / (1 + Math.exp(-9 * (thermalProgress - 0.58)));
    const normalizedSigmoid = clamp((sigmoid - 0.0054) / (0.978 - 0.0054), 0, 1);
    const thermalYield = suitable ? BASE_POTENTIAL_YIELD * normalizedSigmoid : 0;

    const targetWater = suitable ? cumulativeWaterRequirement(dap) : 0;
    const cumulativeIrrigation = suitable ? (dap / 7) * irrigationPerWeek : 0;
    const currentWeeklyWaterTarget = suitable ? weeklyWaterTargetForDap(dap) : 0;
    const totalWater = cumulativeRain + cumulativeIrrigation;
    const waterAdequacy = targetWater > 0 ? clamp(totalWater / targetWater, 0, 1) : 1;
    const rainOnlyAdequacy = targetWater > 0 ? clamp(cumulativeRain / targetWater, 0, 1) : 1;
    const waterFactor = targetWater > 0 ? 1 - MAX_WATER_DEFICIT_PENALTY * (1 - waterAdequacy) : 1;
    const rainfedWaterFactor = targetWater > 0 ? 1 - MAX_WATER_DEFICIT_PENALTY * (1 - rainOnlyAdequacy) : 1;
    const estimatedYield = suitable ? Math.round(thermalYield * waterFactor) : 0;
    const rainfedYield = suitable ? Math.round(thermalYield * rainfedWaterFactor) : 0;
    const irrigationYieldGain = Math.max(0, estimatedYield - rainfedYield);
    const yieldPotential = Math.round(100 * clamp(estimatedYield / BASE_POTENTIAL_YIELD, 0, 1));
    const waterPercent = Math.round(waterAdequacy * 100);
    const waterDeficit = Math.max(0, targetWater - totalWater);
    const rainOnlyDeficit = Math.max(0, targetWater - cumulativeRain);
    const elapsedWeeks = Math.max(dap / 7, 0.01);
    const irrigationNeededPerWeek = suitable ? rainOnlyDeficit / elapsedWeeks : 0;
    const irrigationHasEffect = suitable && rainOnlyDeficit > 0.01;

    let harvestDate = new Date(plantingDate.getTime() + 150 * DAY_MS);
    if (suitable) {
      let projectedGdd = 0;
      for (let cursor = new Date(plantingDate); cursor < new Date(plantingDate.getTime() + 260 * DAY_MS); cursor = new Date(cursor.getTime() + DAY_MS)) {
        const record = map.get(localIsoDate(cursor));
        if (!record) continue;
        projectedGdd += gddForDay(record);
        if (projectedGdd >= TARGET_HARVEST_GDD) {
          harvestDate = cursor;
          break;
        }
      }
    }

    const daysToHarvest = suitable ? Math.max(0, Math.ceil((harvestDate.getTime() - TODAY.getTime()) / DAY_MS)) : 0;
    const confidence = totalGddDays ? Math.round((observedGddDays / totalGddDays) * 100) : 0;
    const harvestProgress = Math.round(thermalProgress * 100);

    let suitabilityLabel = "Checking weather…";
    let suitabilityClass = "pending";
    if (weather) {
      if (!completeCheck) {
        suitabilityLabel = "Insufficient weather data";
        suitabilityClass = "marginal";
      } else if (suitable) {
        suitabilityLabel = "Suitable planting window";
        suitabilityClass = "suitable";
      } else {
        suitabilityLabel = "Too cool to plant";
        suitabilityClass = "unsuitable";
      }
    }

    return {
      plantingDate, dap, gdd, stage, canopyCover, estimatedYield, yieldPotential, harvestDate, daysToHarvest,
      confidence, suitable, coldestNight, projectedNights, forecastNights, observedNights, suitabilityLabel, suitabilityClass,
      cumulativeRain, cumulativeIrrigation, totalWater, targetWater, currentWeeklyWaterTarget, waterPercent, waterDeficit, waterFactor,
      rainfedYield, irrigationYieldGain, irrigationNeededPerWeek, irrigationHasEffect, harvestProgress,
    };
  }, [plantingDayIndex, irrigationPerWeek, weather]);

  return (
    <main className="shell">
      <header className="topbar">
        <div>
          <p className="eyebrow">NOAA-connected developmental model</p>
          <h1>Sweetpotato Digital Twin</h1>
          <p className="demoNotice">For Demonstration Purposes. See Disclaimer below.</p>
          <p className="subtitle">A weather-driven view of what the crop should look like today—and where it is headed.</p>
        </div>
        <div className="locationCard">
          <span>Field location</span><strong>{weather?.location.name ?? "Winnsboro, Louisiana"}</strong>
          <span>Twin date</span><strong>{formatDate(TODAY)}</strong>
          <i className={weatherError ? "offline" : "online"}>{weatherError ? "Weather fallback active" : weather ? "NOAA connected" : "Connecting…"}</i>
        </div>
      </header>

      <section className="masterControls">
        <div className="controlBlock plantingControl">
          <div className="controlTitle"><span>Planting date</span><strong>{formatDate(model.plantingDate)}</strong></div>
          <input className="range" type="range" min={0} max={maxSlider} value={plantingDayIndex} onChange={(event) => setPlantingDayIndex(Number(event.target.value))} aria-label="Planting date" />
          <div className="rangeLabels"><span>Apr 15</span><span>Jul 15</span></div>
        </div>
        <div className="controlBlock irrigationControl">
          <div className="controlTitle"><span>Supplemental irrigation</span><strong>{irrigationPerWeek.toFixed(2)} in/week</strong></div>
          <input className="range" type="range" min={0} max={1.5} step={0.05} value={irrigationPerWeek} onChange={(event) => setIrrigationPerWeek(Number(event.target.value))} aria-label="Supplemental irrigation per week" />
          <div className="rangeLabels"><span>Rainfed</span><span>1.5 in/week</span></div>
        </div>
        <div className={`plantingStatus ${model.suitabilityClass}`}>
          <span>{model.suitabilityLabel}</span>
          <strong>{model.coldestNight === null ? "—" : `${Math.round(model.coldestNight)} °F`}</strong>
          <small>Coldest of the first 10 nights</small>
        </div>
      </section>

      <section className={`mirror ${model.suitable ? "" : "locked"}`}>
        <article className="cropMirror">
          <div className="sectionHeading">
            <div><span>Today’s crop</span><h2>{model.suitable ? model.stage.name : "Planting threshold not met"}</h2></div>
            <div className="dapBadge">{model.suitable ? `${model.dap} DAP` : "GDD = 0"}</div>
          </div>

          <div className="cropVisual">
            <Image key={model.suitable ? model.stage.image : "locked"} src={model.suitable ? model.stage.image : "/stages/01-establishment.svg"} alt="Sweetpotato developmental stage" fill priority sizes="(max-width: 900px) 100vw, 60vw" />
            <div className="visualOverlay">
              <span>Canopy cover</span><strong>{model.canopyCover}%</strong>
            </div>
            {!model.suitable && <div className="lockMessage">Select a planting date with 10 consecutive nights at or above 60 °F.</div>}
          </div>

          <div className="timeline" aria-label="Crop developmental timeline">
            <div className="timelineTrack"><div className="timelineFill" style={{ width: `${model.harvestProgress}%` }} /><div className="timelineMarker" style={{ left: `${model.harvestProgress}%` }} /></div>
            <div className="timelineLabels">
              {stages.map((stage, index) => <span key={stage.short} className={model.stage.index === index && model.suitable ? "active" : ""}>{stage.short}</span>)}
            </div>
          </div>

          <div className="mirrorFacts">
            <div><span>Accumulated GDD</span><strong>{model.gdd.toLocaleString()}</strong><small>of {TARGET_HARVEST_GDD.toLocaleString()}</small></div>
            <div><span>Projected harvest</span><strong>{model.suitable ? formatDate(model.harvestDate, false) : "—"}</strong><small>{model.suitable ? `${model.daysToHarvest} days remaining` : "Waiting for planting window"}</small></div>
            <div><span>Weather confidence</span><strong>{model.confidence}%</strong><small>elapsed days supported by observations</small></div>
          </div>
        </article>

        <aside className="statusPanel">
          <article className="yieldHero">
            <span>Estimated marketable yield</span>
            <div><strong>{model.estimatedYield}</strong><em>bu/A</em></div>
            <p>{model.irrigationYieldGain > 0 ? `Supplemental irrigation adds an estimated ${model.irrigationYieldGain} bu/A.` : "No modeled irrigation gain at the current water balance."}</p>
          </article>

          <div className="gaugeGrid">
            <Gauge value={model.harvestProgress} label="Thermal time" detail={`${model.gdd.toLocaleString()} / ${TARGET_HARVEST_GDD.toLocaleString()} GDD`} />
            <Gauge value={model.waterPercent} label="Water status" detail={`${model.totalWater.toFixed(1)} / ${model.targetWater.toFixed(1)} in`} />
            <Gauge value={model.yieldPotential} label="Yield potential" detail={`${model.estimatedYield} of ${BASE_POTENTIAL_YIELD} bu/A`} />
            <Gauge value={model.harvestProgress} label="Harvest progress" detail={`${model.daysToHarvest} days remaining`} />
          </div>

          <article className="waterCard">
            <div className="sectionHeading compact"><div><span>Seasonal water balance</span><h3>{model.waterDeficit > 0 ? `${model.waterDeficit.toFixed(1)} in deficit` : "Requirement met"}</h3></div><b>{model.waterPercent}%</b></div>
            <div className="waterBar"><div className="rainPart" style={{ width: `${Math.min(100, model.targetWater ? model.cumulativeRain / model.targetWater * 100 : 0)}%` }} /><div className="irrigationPart" style={{ width: `${Math.min(100, model.targetWater ? model.cumulativeIrrigation / model.targetWater * 100 : 0)}%` }} /></div>
            <div className="waterLegend">
              <span><i className="rainDot" />NOAA rainfall <strong>{model.cumulativeRain.toFixed(1)} in</strong></span>
              <span><i className="irrigationDot" />Irrigation <strong>{model.cumulativeIrrigation.toFixed(1)} in</strong></span>
              <span><i className="targetDot" />Required <strong>{model.targetWater.toFixed(1)} in</strong></span>
            </div>
            <p>{model.irrigationHasEffect ? `About ${model.irrigationNeededPerWeek.toFixed(2)} in/week would close the current seasonal deficit.` : "Observed rainfall already meets the cumulative crop-stage requirement."}</p>
          </article>
        </aside>
      </section>

      <section className="dataRibbon">
        <div><span>Planting weather basis</span><strong>{model.observedNights} observed · {model.forecastNights} forecast · {model.projectedNights} projected</strong></div>
        <div><span>Current weekly water target</span><strong>{model.suitable ? `${model.currentWeeklyWaterTarget.toFixed(2)} in/week` : "—"}</strong></div>
        <div><span>Rainfed yield estimate</span><strong>{model.rainfedYield} bu/A</strong></div>
        <div><span>Water factor</span><strong>{Math.round(model.waterFactor * 100)}%</strong></div>
      </section>

      <footer className="disclaimer">
        <div className="disclaimerTitle">Disclaimer — Demonstration Use Only</div>
        <p>This Sweetpotato Digital Twin is a prototype intended for education, stakeholder discussion, and demonstration. Crop stage, canopy cover, water requirement, projected harvest date, and yield estimates are based on provisional relationships and have not yet been validated for commercial decision-making. NOAA and NWS observations and forecasts may be incomplete, delayed, or revised. Do not use this tool as the sole basis for planting, irrigation, harvest, marketing, or other production decisions. Consult current LSU AgCenter recommendations, field observations, and qualified crop advisors.</p>
        <p className="assumptionText"><strong>Current prototype assumptions:</strong> 10 nighttime minimums at or above 60 °F; planting dates beginning April 15; a 2,000-GDD harvest target; a stage-specific running water balance; and a maximum modeled yield reduction of 50% under complete water deficit. These relationships will be updated as LSU cultivar-specific field data become available.</p>
        {weather?.warnings?.length ? <div className="weatherNote">Weather service note: {weather.warnings.join("; ")}</div> : null}
      </footer>
    </main>
  );
}
