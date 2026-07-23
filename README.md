# Sweetpotato Digital Twin

A NOAA-connected Next.js demonstration prototype representing the expected developmental state of a Louisiana sweetpotato crop from planting date, thermal time, rainfall, and supplemental irrigation.

> **For demonstration purposes only.** Crop-stage, yield, irrigation, and harvest estimates are provisional and should not be used as the sole basis for production decisions.

## Current features

- Large **Today’s Crop** visualization
- Planting-date control beginning April 15
- NOAA/NWS temperature and rainfall connection
- Growing degree day calculations with a 2,000-GDD harvest target
- Developmental timeline from establishment through harvest
- Running seasonal water balance
- Supplemental-irrigation control
- Rainfall- and irrigation-adjusted yield estimate
- Projected harvest date and harvest countdown
- Responsive layout for mobile and field-day demonstrations

## Demonstration assumptions

- First 10 nighttime minimum temperatures must be at least 60 °F
- GDD base temperature = 60 °F
- Harvest target = 2,000 GDD
- Baseline potential yield = 575 bu/A
- Weekly water requirement varies by crop stage
- Complete modeled water deficit can reduce estimated yield by up to 50%

These assumptions should ultimately be replaced or refined using validated LSU AgCenter cultivar- and environment-specific relationships.

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Upload to GitHub

Upload the **contents of this folder**, not the ZIP file. The `.gitignore` file excludes `node_modules`, `.next`, and other generated files.

For the GitHub web uploader, select the following source files and folders:

- `app/`
- `public/`
- `.gitignore`
- `next-env.d.ts`
- `package.json`
- `README.md`
- `tsconfig.json`

## Deploy to Vercel

1. Create or open the GitHub repository.
2. Import the repository into Vercel.
3. Keep the detected framework as **Next.js**.
4. Use the project root as the root directory.
5. Deploy.

The weather API route is server-side and currently uses NOAA/NWS services without exposing a browser API key.
