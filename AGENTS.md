# AGENTS.md: start here

PikaSite helps people who want to build a data center in Japan screen candidate sites. It runs at `pikasite.jinai.md`.

## Principles: read the one that fits your change

| File | Read it before |
| --- | --- |
| `PRODUCT.md` | changing what PikaSite does, or choosing between two ways to do it |
| `DESIGN.md` | changing a screen or its text |
| `SECURITY.md` | touching sign-in, saved data, outside services, usage events or logs |

## Where things are

| Path | What |
| --- | --- |
| `src/engine/` | Screening, inquiries, reports: the calculations |
| `src/components/`, `src/App.tsx` | Screens |
| `src/backend/`, `supabase/` | Sign-in, saved data, database rules, functions |
| `server/` | Local agent server, not part of the published site |
| `public/data/`, `scripts/` | Bundled public data and how it is prepared |
| `tests/` | Browser tests (`*.spec.ts`) and unit tests |

## Run and check

`npm run dev` starts the app. Before saying a change is done, run the `verify` skill
(`.claude/skills/verify/SKILL.md`).

## Rules

- Ask Yu before sending email. Once the change is verified, pull requests, merging and deploying need no separate OK (Yu, 2026-12-24).
  A push to `main` publishes the site.
- This repository is public. Do not commit keys, customer or prospect names, or descriptions of unfixed weaknesses.
- Never call or email a real institution while testing.
