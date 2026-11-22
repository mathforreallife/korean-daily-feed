# Korean Daily Feed

A personal web app with a fresh 10-minute Korean lesson every day. See `PLAN.md` for the full plan and `CLAUDE.md` for the working rules.

## Requirements
- Node.js 22.18 or newer (developed on Node 26 LTS, see `.nvmrc`)

## First-time setup
```sh
npm install
npm run test:e2e:install   # downloads WebKit + Chromium for the UI tests
cp .env.example .env.local # then fill in the values (from step 2 on)
```

## Everyday commands
| Command | What it does |
|---|---|
| `npm run dev` | Dev server on http://localhost:5173 (also reachable from an iPhone on the same Wi-Fi via the "Network" address it prints) |
| `npm run build` | Typecheck the app and build the static site into `dist/` |
| `npm run preview` | Serve the built `dist/` on http://localhost:4173 |
| `npm run typecheck` | TypeScript check of app, scripts and tests |
| `npm run lint` | ESLint |
| `npm test` | Unit tests (Vitest) |
| `npm run test:e2e` | UI tests (Playwright): WebKit as an iPhone 12 and Chromium as a desktop |
| `npm run check` | All of the above checks in one go |

## Folders
| Folder | Contents |
|---|---|
| `src/app` | App shell and hash routing (`#/lesson`, `#/review`, …) |
| `src/screens` | One component per screen |
| `src/components` | Shared UI pieces |
| `src/lib` | Pure logic: Hangul composer, grading, review scheduling, lesson validation |
| `src/styles` | Global CSS |
| `data` | Curriculum, grammar, words and Hangul JSON |
| `scripts` | Node scripts for the lesson generator (`gen:context`, `validate:lesson`, `gen:save`) |
| `supabase/migrations` | Database schema and Row Level Security |
| `tests/e2e` | Playwright UI tests |
| `docs` | Notes such as `curriculum-sources.md` |
| `.claude` | Agents and skills for Claude Code |

## Secrets
Keys live only in `.env.local` (ignored by git) or in the scheduled task's environment. The Gemini key is entered in the app's Settings page. Never commit keys.

## Supabase setup (once)
1. Create a free project at supabase.com (region: West EU, Paris or Ireland). Save the database password.
2. Fill in `.env.local`:
   - **Project Settings → API Keys**: the project URL, the `anon` (publishable) key and the `service_role` (secret) key
   - **Connect → Session pooler**: the connection string, with your database password filled in
3. **Authentication → Users → Add user → Create new user**: your email and a password, with "Auto Confirm User" ticked.
4. **Authentication → Sign In / Providers**: turn off "Allow new users to sign up".
5. Run `npm run db:migrate`, then `npm run db:check`, which should end with "All good".
6. For the live site, add `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as repository **variables** (Settings → Secrets and variables → Actions → Variables) and re-run the deploy.
