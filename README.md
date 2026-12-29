# Asli Kamai

A mobile-first installable web app for delivery riders in India. It answers one question: **what did I really earn today, per hour?**

Platform apps show the payout. Asli Kamai subtracts petrol or EV charging, penalties and other costs, then shows take-home and the hourly rate. Data stays on the phone. There is no login, backend, or tracking.

This is a personal log. It is not official income proof and not tax advice. It is not affiliated with any delivery platform.

## Run locally

```bash
npm install
npm test
npm run dev
```

Production build:

```bash
npm run build
npm run preview
```

## How the numbers work

- Take-home is payout plus tips, minus petrol or charging, deductions and other costs. Screens show whole rupees; calculations and CSV keep paise.
- Estimates use km ÷ mileage × price per litre, or km ÷ EV range × cost of a full charge. Each shift keeps the rate it was saved with.
- A deduction is subtracted only when the rider says the payout does not already exclude it. Both kinds count toward the weekly deduction total.
- Each monthly cost is spread evenly over every day of the month, rest days included. Days still to come are not counted yet, and the app says how much is left.
- A monthly cost starts this month. Changing or stopping it leaves earlier months as they were. A typing mistake can be corrected for every month the cost already covered.
- The weekly insight looks at the last 7 days. It compares single-platform shifts or times of day with at least 2 shifts and 6 hours each, or the previous week when both weeks have 3 days and 12 hours. Shifts logged without a start time are left out of time-of-day comparisons.

## Live petrol prices

Off until the rider asks for them. The app then downloads the full public price lists from fuelrate.in and a PPAC mirror (india-petroleum-api.vercel.app), so the chosen city is never sent. Prices are cached and shown with their date and source.

## What it stores

Shifts, costs, and settings live in IndexedDB on the device, with a localStorage fallback. Backup and restore use a JSON file. CSV export is available from Insights and More. Data saved by the first version loads without changes.

## Sample data

Sample shifts are labelled in the app and can be cleared from the banner or from More.
