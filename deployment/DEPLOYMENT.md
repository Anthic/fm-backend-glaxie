# Backend deployment (api.thecrystaltrader.com)

How this Express + Prisma API is built, configured and put live on the client's cPanel.
No passwords, keys or database URLs belong in this file. Use cPanel > App Env for those.

## How it runs in production

| Item | Value |
| --- | --- |
| Live URL | https://api.thecrystaltrader.com/api/v1 |
| Stack | Node 22, Express, TypeScript, Prisma 6, PostgreSQL (Neon), Redis, BullMQ |
| Hosting | cPanel > Websites & Apps > `api.thecrystaltrader.com` (a Node.js app, port 3000 inside the container) |
| Build | `npm run build` (`tsc`) writes `dist/` |
| Start | `npm run start` (`node ./dist/server.js`) |
| `postinstall` | `npx prisma generate` runs after every `npm install` |
| Files and pictures | Admin uploads go to DigitalOcean Spaces (S3 API). The local `uploads/` folder is only a fallback |

Good to know:

- The app code is not in `public_html`. cPanel keeps it in its own app folder.
- **Redeploy** rebuilds the source cPanel already has. New code goes in through the **Deploy a Node.js app** wizard (Upload a file).
- On start, in production, the server runs `prisma migrate deploy` itself (`src/utils/autoMigrate.ts`). It only applies migrations that are not applied yet and never drops data. Turn it off with `AUTO_MIGRATE=false`.

## Environment variables (names only)

Set under cPanel > App Env. Values are never stored in Git. `.env` is ignored by Git.

- App: `NODE_ENV=production`, `PORT`, `APP_NAME`, `FRONTEND_URL`, `BACKEND_IMAGE_URL`, `RESET_PASS_LINK`
- Database: `DATABASE_URL` (Neon **pooled** host, with `pgbouncer=true`), `DIRECT_URL` (Neon **direct** host, no `-pooler`; used by migrations)
- Auth: `JWT_SECRET`, `EXPIRES_IN`, `REFRESH_TOKEN_SECRET`, `REFRESH_TOKEN_EXPIRES_IN`, `RESET_PASS_TOKEN`, `RESET_PASS_TOKEN_EXPIRES_IN`
- Mail: `SMTP_HOST`, `SMTP_PORT`, `EMAIL` (must be a valid email address), `APP_PASS`, `MAIL_REPLY_TO`, `ORDER_COPY_EMAIL`; `SMTP_CONNECT_HOST=host.containers.internal` is for the cPanel container only (leave it empty on a local machine)
- Redis: `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_TLS`
- Payments: `STRIPE_PUBLISHABLE_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_MODE`
- File storage (not listed in `.env.example`): `AWS_REGION`, `AWS_BUCKET_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` (Spaces endpoint is built as `https://<region>.digitaloceanspaces.com`)
- Free gift: `FREE_GIFT_URL`, `FREE_GIFT_COPY_EMAIL`, `FREE_GIFT_AUTO_SEND`, `TURNSTILE_SECRET_KEY`
- Admin seed: `SUPER_ADMIN_EMAIL`, `SUPER_ADMIN_PASSWORD`
- Optional: `SENTRY_DSN`, `AUTO_MIGRATE`

The server checks the required ones at start (zod). A bad value stops the start and the reason is printed in App Logs
(for example `EMAIL: Invalid email`, or a missing `DATABASE_URL`, `JWT_SECRET` or `REFRESH_TOKEN_SECRET`).
Passwords you generate for env settings should use letters and numbers only (symbols cause errors).

## Release steps

1. **Check the code** (in `fm-backend`):
   ```bash
   git pull
   npm install
   npm run typecheck
   npm test
   npm run build
   ```
2. **Make the zip** from the project folder. Include: `dist`, `prisma` (schema and `migrations`), `package.json`, `package-lock.json`.
   If the cPanel app's build command is `npm run build` (check App configuration), also include `src` and `tsconfig.json`, so the server can compile.
   Never include: `node_modules`, `.env`, `.git`, `logs`, `uploads`, `.neon`, `.client-requirements`, old zips.
3. **Upload to cPanel**: Websites & Apps > Deploy a Node.js app > Upload a file > domain `api.thecrystaltrader.com` > Continue.
   Keep the App Env values. Start command: `npm run start`.
4. **Restart** the app and open **App Logs**.
5. **Verify** (below).

Keep the zip small (a few MB). A zip with `node_modules` is too big, and the server runs `npm install` itself.

## Verify after every deploy

A healthy start in App Logs looks like this, in this order:

```
Redis connected successfully....
Prisma connected to the database successfully!
Auto migrate finished: No pending migrations to apply.
Server is running on port 3000
Outbox worker started
```

Then check from a browser:

- https://api.thecrystaltrader.com/api/v1/catalog-items?limit=2 returns data (the catalog has 108 items).
- https://api.thecrystaltrader.com/api/v1/categories returns 6 categories with the uploaded `imageUrl`s.
- Admin: upload a category picture. A new URL on `digitaloceanspaces.com` should appear on `/shop`. If upload fails, App Logs shows `S3 Multipart Upload Error`.
- Free gift flow: signup, confirm, gift email sent (App Logs: `Free gift email sent for signup ...`).

## Database rules

- Never run `prisma migrate reset`, `prisma db push` or `prisma migrate dev` against the live database. Do not edit `prisma/migrations`.
- Do not run `npm run seed` on live data. The seed overwrites the category pictures the client uploaded.
- Neon Free has monthly limits. When the project is over quota, every connection fails with "exceeded the quota". Upgrade the plan or wait for the monthly reset.
- Use the direct (non-pooler) Neon host for `pg_dump`, `pg_restore` and migrations.

## Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| App does not start, App Logs show a zod error | A required env variable is missing or invalid. Fix it in App Env and Restart. |
| `Auto migrate skipped: prisma CLI not found` | `npm install` did not install `prisma` on the server. Install dependencies again. |
| `getaddrinfo ENOTFOUND host.containers.internal` | `SMTP_CONNECT_HOST` is set outside the cPanel container. Clear it locally. |
| Mail error 535 (Gmail) | Local `EMAIL` and `APP_PASS` are not a valid Gmail app password. Live uses `mail.giniel.com`. |
| Prisma P1001 / quota error | Neon project is over quota or suspended. |
| Free gift sign-up ignored | The hidden field `contactRef` was filled in (bot check) or `openedMs` is missing. Use the current frontend build. |
| Pictures do not save in admin | Check the `AWS_*` values and the Spaces bucket. Look for `S3 Multipart Upload Error` in App Logs. |
