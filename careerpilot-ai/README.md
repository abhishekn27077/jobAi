# CareerPilot AI – Phase 1: Dashboard & Database

Local-first personal job search, LinkedIn research, and referral outreach platform built for **Abhishek N** (MCA Graduate, AIMS Institute, Bengaluru).

## Tech Stack
- **Frontend:** React 18 + Vite (responsive, Dark & Light themes)
- **Backend:** Lightweight Node.js HTTP server (`node:http`)
- **Database:** Local SQLite (`node:sqlite` built into Node 22.5+/24)
- **Excel/CSV:** `exceljs` (read-only import of `../output/digests/Bengaluru_Networking_Pilot_2026.xlsx` and `Bengaluru_Fresher_Job_Matches_2026.xlsx`)
- **Browser Automation:** Playwright (`channel: 'chrome', headless: false` — user-directed, never stores passwords/cookies)

## SQLite Tables (`data/careerpilot.db`)
- `jobs`
- `hiring_posts`
- `contacts`
- `alumni`
- `referrals`
- `messages`
- `applications`
- `followups`
- `research_runs`
- `profile`

## Installation
Requires **Node.js 22.5+** and Google Chrome installed on Windows.

```powershell
cd d:\job\job\careerpilot-ai
$env:PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD="1"
npm install
npm run build
```

## Running the Application
- **Production server (recommended):**
  ```powershell
  cd d:\job\job\careerpilot-ai
  npm start
  ```
  Open `http://127.0.0.1:3045/`

- **Development mode (Vite + API):**
  ```powershell
  cd d:\job\job\careerpilot-ai
  npm run dev
  ```
  Open `http://127.0.0.1:5173/`

## Running Tests
```powershell
cd d:\job\job\careerpilot-ai
npm test
```

## Safety Rules
- Never stores LinkedIn passwords or browser cookies.
- Never bypasses login, CAPTCHA, or security restrictions.
- Never sends LinkedIn connection requests, DMs, emails, or job applications automatically.
