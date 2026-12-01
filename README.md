# SkillBridge

SkillBridge is a marketplace where makers can showcase their work and hirers
can discover talent, post opportunities, and connect with makers. The React
application is installable on supported devices as a progressive web app.

## Features

- Maker and hirer accounts, profiles, and portfolio images.
- Maker discovery, saved profiles, project requests, and messaging.
- Job posts and applications, with optional administrator tools.
- Cloudflare Worker backend with D1 and KV, or a local Node.js backend.

## Run locally

Requires Node.js 22.13 or newer.

```powershell
npm install
npm run dev
```

Open the Vite URL printed in the terminal. The local API and its SQLite data
run on your machine; this does not connect to the live marketplace.

To run the Cloudflare Worker locally, configure your own resources in
`wrangler.jsonc` first, then run:

```powershell
npm run build
npm run db:migrate:local
npm run dev:cloudflare
npm test
```

## Deployment

Replace the placeholder D1 database and KV namespace IDs in `wrangler.jsonc`
with your own resources before deploying. Apply migrations with
`npm run db:migrate:remote` and deploy with `npm run deploy:cloudflare`.
Use Cloudflare secrets for credentials; never commit them or local user data.
