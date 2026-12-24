---
name: verify
description: Check that a change to PikaSite really works before calling it done. Use after changing code, screens, data or copy in this repo, before a commit is handed over, a pull request is proposed or a publish is requested, and whenever someone asks "does it work?". Runs lint, unit tests, the production build and the browser tests, opens the built site with and without login, and compares browser tests with the known failures.
---

# Verify

## 1. Run the checks

```sh
node .claude/skills/verify/verify.mjs                          # everything, about 10 minutes: run it in the background
node .claude/skills/verify/verify.mjs --only round4,site-lens  # while working: only these browser test files
node .claude/skills/verify/verify.mjs --review                 # also a read-only review of the diff by Copilot CLI
```

It needs `npm ci` first. It builds the site twice, without login and with login required against an invented backend
address, and opens both. It never publishes, pushes, emails, calls or uses a real key.

- **Exit 0:** nothing new is broken. **Exit 1:** read the log it names and fix the cause.
- Finish with a run without `--only`.
- `known-failures.txt` lists browser tests that failed before your change (none since 2026-12-24). They do not fail the run, but they also
  protect nothing: if your change touches one of those screens, check it by hand. When the script says a listed test
  passes, delete its line. Never add a line to make your own change pass.
  Lines that start with `unstable:` pass or fail by chance.
- Do not run it while another heavy job runs on the same computer: slow tests then time out and look like new failures.
- `playwright.config.ts` here is the repo's config plus graphics-card drawing on a Mac. Without it the 3D map needs
  about three processor cores per test and tests time out.

## 2. Try your change, and try to break it

The script knows nothing about your change. Run `npm run dev`, open the site and use it the way a person would:

1. Do the thing you changed, in Japanese and in English.
2. Try the bad cases that fit: an address that does not exist, an empty or very long input, a double click, reload in
   the middle, a narrow window, outside data turned off.
3. Look at the screen, not only at the code. Take a screenshot when the change is visible.
4. For a bug fix, show that the check fails without the fix.

Never send email to, or call, a real institution while checking.

## 3. Check it against the principles

Read the one that fits: `PRODUCT.md`, `DESIGN.md`, `SECURITY.md`. In particular: unknown stays unknown, and an address
that cannot be found never opens another site.

## 4. Report

Say, in this order: what you ran and what it showed, what you tried by hand, what you could not check and why. Give
numbers from the output. Treat Copilot's findings as leads: confirm each in the code before repeating or fixing it.
Never write "should work".

Ask Yu before sending email. Once the change is verified, pull requests, merging and deploying need no separate OK (Yu, 2026-12-24). A push to
`main` publishes.
