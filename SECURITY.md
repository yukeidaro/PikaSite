# Security principles

To report a problem, email hello@jinai.md. Please do not open a public issue for it.

This file explains how to keep PikaSite safe while changing it. This repository is public: never add keys, customer or
prospect names, workspace details, or the description of an unfixed weakness.

## What we protect
- Accounts and sessions.
- Saved sites, inquiries, drafts and workspace data. A list of candidate sites is a customer's business secret.
- Keys for outside services.

Published maps and public datasets are not secret.

## Who can reach what

| Entry | Protection |
| --- | --- |
| Web app | Sign-in in production, set at build time (`VITE_REQUIRE_LOGIN`) |
| Database | Row-level rules: personal rows belong to their owner, workspace rows to its members (`supabase/migrations/`) |
| Usage events and feedback | The browser can add rows. Signed-in people can read back only their own usage rows |
| Local agent server | This computer only; checks host and origin (`server/`) |
| Gmail | The person signs in to Google; the browser keeps the token in memory (`src/engine/googleMail.ts`) |

Everything built into the web app can be read by anyone. The sign-in screen is a gate for people. The database rules
protect the data.

## What needs a person
- Sending an inquiry: the user sees the text and confirms.
- Applying an AI suggestion to a draft.
- Turning on any automatic email, creating a pull request, or publishing to production: ask Yu first (2026-12-24).

## Privacy
- Usage events are first-party only, with no outside analytics tags. The login screen says what is recorded
  (2026-12-13). If you record something new, change that text in the same pull request.
- Record what kind of action happened, not addresses, draft text or site details.

## Rules for changes
1. New tables start with row-level rules and a test that another account is refused.
2. Hiding a control is not access control. Enforce the rule in the database or on the server.
3. Only public values may use the `VITE_` prefix. Keys stay on a server.
4. Treat text from drafts, web pages and model output as data. It must not trigger an action.
5. When something is sent to an outside service, say on screen what leaves the browser, and limit its size and use.
6. Never log tokens, keys, inquiry text or site details.
