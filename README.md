# Routine Studio

Client-side university advising schedule optimizer and clash-free manual routine builder.

## Features

- **100% Local PDF Parsing**: Extracts offered courses, sections, meeting days/times, rooms, and faculty directly in the browser using `pdfjs-dist`. Nothing is uploaded to any server.
- **Auto-Plan Optimizer**: Scores and ranks clash-free routines based on days per week, max classes per day, break style, preferred/blocked times, and optional faculty preferences, with live seat-full section swapping.
- **Manual Routine Builder**: Build your own schedule with real-time clash prevention, whitespace-insensitive course search (auto-expanding single/exact matches), and live weekly timetable preview.
- **Exports**: Copy schedule as text, download calendar events (`.ics`), or print cleanly.

## Local Development

```bash
npm install
npm run dev
```

Run typechecking, tests, and production build:

```bash
npm run typecheck
npm test
npm run build
```

## Deploying to Netlify

`netlify.toml` is pre-configured for Netlify:

- **Build command**: `npm run build`
- **Publish directory**: `dist`
- **SPA fallback redirect**: `/* -> /index.html` (`200`)
- **Security headers**: `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`

Connect this repository in Netlify (Import an existing project from GitHub), and Netlify will pick up all settings automatically.
