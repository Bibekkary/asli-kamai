# Asli Kamai

A mobile-first installable web app for delivery riders in India. It answers one question: **what did I really earn today, per hour?**

Platform apps show the payout. Asli Kamai subtracts petrol or EV charging, penalties and other costs, then shows take-home and the hourly rate. Data stays on the phone. There is no login, backend, or tracking.

**[Try the app](https://golden-meadow-a6ab.apps.grok.bot)** · Tap **Skip**, then **Look around with sample data** to see it filled in.

<p>
  <img src="docs/screenshots/today.png" alt="Today screen showing ₹765 take-home and ₹139 per hour" width="260">
  <img src="docs/screenshots/insights.png" alt="Insights screen showing a month of take-home earnings" width="260">
  <img src="docs/screenshots/hindi.png" alt="Today screen in Hindi" width="260">
</p>

The screenshots use the app's built-in sample data.

## Features

- **Quick shift logging.** Enter payout, hours and running cost. The app remembers your last shift, and a built-in timer can measure your hours.
- **Running costs.** Enter what you paid for petrol or EV charging, or let the app estimate it from kilometres.
- **Other costs.** Record one-off or monthly costs such as EMI, maintenance and phone recharge.
- **Tips and deductions.** Add tips and incentives, and record penalties without counting them twice.
- **Insights.** See weekly and monthly totals, and compare take-home per hour by platform and time of day.
- **Goals.** Set an optional daily or weekly take-home goal.
- **Export and backup.** Share a weekly summary image, export CSV, and back up or restore your data.
- **Made for phones.** English and Hindi, light and dark themes, and offline use after the first visit. It can be added to the home screen.

## How the numbers work

- Take-home is payout plus tips, minus petrol or charging, deductions and other costs. Screens show whole rupees; calculations and CSV keep paise.
- Estimates use km ÷ mileage × price per litre, or km ÷ EV range × cost of a full charge. Each shift keeps the rate it was saved with.
- A deduction is subtracted only when the rider says the payout does not already exclude it. Both kinds count toward the weekly deduction total.
- Each monthly cost is spread evenly over every day of the month, rest days included. Days still to come are not counted yet, and the app says how much is left.
- A monthly cost starts this month. Changing or stopping it leaves earlier months as they were. A typing mistake can be corrected for every month the cost already covered.
- The weekly insight looks at the last 7 days. It compares single-platform shifts or times of day with at least 2 shifts and 6 hours each, or the previous week when both weeks have 3 days and 12 hours. Shifts logged without a start time are left out of time-of-day comparisons.

## Petrol prices

Off until the rider asks for them. The app then downloads the full public price lists from fuelrate.in and a PPAC mirror (india-petroleum-api.vercel.app), so the chosen city is never sent. Prices are cached and shown with their date and source.

## Data and privacy

Shifts, costs, and settings live in IndexedDB on the device, with a localStorage fallback. Backup and restore use a JSON file. CSV export is available from Insights and More.

## Sample data

Sample shifts are labelled in the app and can be cleared from the banner or from More.

## Run locally

You need Node.js 24.

```bash
git clone https://github.com/ishaanryu/asli-kamai.git
cd asli-kamai
npm ci
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Starts the development server |
| `npm test` | Runs the tests |
| `npm run build` | Type-checks and builds the app into `dist/` |
| `npm run preview` | Serves the production build, including offline support |

GitHub Actions runs the tests and the build on every pull request and on pushes to `main`. The app expects to be served from the root of a domain.

## Technology

TypeScript, Vite, Vitest, and `vite-plugin-pwa` with Workbox for offline caching. The interface is written without a UI framework.

## Project structure

```text
src/
├── app.ts          Screens and user interaction
├── calc.ts         Earnings, costs, goals and insights
├── breakdown.ts    Payout-to-take-home breakdown
├── draft.ts        Shift form state and validation
├── store.ts        On-device storage and backup parsing
├── export.ts       CSV, backup download and summary image
├── petrol.ts       Public petrol price lists
├── i18n.ts         English and Hindi text
├── format.ts       Money, hours and dates
├── sample.ts       Sample data
└── *.test.ts       Unit tests
public/             App icons
docs/screenshots/   README screenshots
```

## Disclaimer

This is a personal log. It is not official income proof and not tax advice. It is not affiliated with any delivery platform.

## License

The code is released under the [MIT License](LICENSE). The fonts are under the SIL Open Font License: [Inter](src/fonts/LICENSE-Inter.txt) and [Anek Devanagari](https://github.com/EkType/Anek).
