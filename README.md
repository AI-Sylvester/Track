# Lourdhu Madha Anbiyam — Christmas Carols Tracker

Simple manual live progress tracker (stops **1 to 32**) with no GPS or interactive map. One admin updates the team's progress manually, and families view live updates on their phones.

## Quick Start (Local)

1. Copy `.env.example` to `.env` (optional) and set your admin PIN:
   ```bash
   PORT=3000
   ADMIN_PIN=1225
   ```
2. Start the server:
   ```bash
   npm start
   ```
3. Open:
   - **Public Tracker (for families):** `http://localhost:3000/`
   - **Admin Control (1 admin):** `http://localhost:3000/admin` (default PIN: `1225`)

## Deploy to Netlify

This project is preconfigured for Netlify via [netlify.toml](netlify.toml) and [netlify/functions/api.mjs](netlify/functions/api.mjs) using **Netlify Blobs** (`@netlify/blobs`) for persistent storage:

1. Push to GitHub/GitLab and import the repo in Netlify (or deploy via Netlify CLI / Netlify plugin).
2. In **Site configuration → Environment variables**, set `ADMIN_PIN` to your chosen PIN (e.g. `4321`).
3. Deploy — `/` serves the public tracker, `/admin` serves the admin panel, and `/api/*` persists state in Netlify Blobs with automatic 4-second live polling.

## Admin Flow

1. **Start Carols** — begins the event and sets Stop #1 to **Next Location**.
2. **On Location** — marks the current stop as arrived.
3. **Completed** — marks the current stop as completed with timestamp.
4. **Next Location / Prev / Choose #** — moves to the next house, steps backwards (`18 → 17 → 16`), or picks/queues any stop `1–32` (`7 → 2`).
5. **Undo / Skip / Focus / Reset** — available for quick corrections during the walk.

## Running Tests

```bash
npm test
```
