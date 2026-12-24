# Deployment notes (free tier, no card)

The app runs as a single Node server (`server/index.js`) with SQLite, or with Postgres when
`DATABASE_URL` is set. `db.js` is the only place that knows the difference.

## What blocks a plain container host

- Hugging Face Spaces: Docker and Gradio Spaces now need PRO ($9/mo). Out.
- Render free web service: asks for a card at signup ("temporary $1 authorization"). Out.

## Target: Vercel or Netlify (static + serverless) with Neon or Supabase Postgres

Changes needed for a serverless host (none of them touch the domain logic):

1. **Entry point.** Wrap the Express app in `api/index.js` exporting the app as a handler, and
   route every `/api/*` request to it. Static assets under `public/` are served by the platform.
2. **Database.** Set `DATABASE_URL` to the free Postgres connection string (Neon/Supabase, no
   card). `initDb()` picks the pg driver automatically. Keep `PGSSL=on`.
3. **Job progress without a background worker.** Serverless has no long-lived loop. Call
   `tick()` from `GET /api/projects/:id` and `GET /api/jobs/:id` when `SERVERLESS=1`; the client
   already polls every 3.5s while a job is active, so the poll drives submit → poll → finish.
4. **Video storage.** No persistent disk on free serverless. Store the provider's own video URL
   on the scene (`videoUrl`) instead of downloading, and skip the copy in `jobs.js` when
   `STORAGE=remote`. HF Space file URLs live as long as the Space keeps the file.
5. **Export.** ffmpeg cannot run in a serverless function. Two options:
   - client-side render (canvas + MediaRecorder, subtitles drawn on canvas), or
   - keep export on a host with a container (see below) and link the two.

## Fallback: Cloudflare Pages/Workers

Free, no card, D1 database, static assets. Same adaptations as above (item 3 to 5), plus
`node:sqlite` → D1 binding and scrypt → PBKDF2 via WebCrypto.

## Local / container

`node server/index.js` with `APP_SECRET`, `PUBLIC_BASE_URL`, optional `DATABASE_URL`.
Dockerfile builds with ffmpeg + Noto fonts and listens on 7860.
