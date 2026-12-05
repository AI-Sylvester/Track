# Lourdhu Madha Anbiyam — Christmas Carols Tracker

Simple manual live progress tracker (stops **1 to 32**) with no GPS or interactive map. One admin updates the team's progress manually, and families view live updates on their phones.

## Quick Start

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

## Admin Flow

1. **Start Carols** — begins the event and sets Stop #1 to **Next Location**.
2. **On Location** — marks the current stop as arrived.
3. **Completed** — marks the current stop as completed with timestamp.
4. **Next Location** — moves the tracker to the next house in order (1–32).
5. **Undo / Skip / Focus / Reset** — available for quick corrections during the walk.

## Running Tests

```bash
npm test
```
