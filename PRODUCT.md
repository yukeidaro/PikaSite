# PikaSite

<!-- impeccable:product-schema 1 -->

Checked against the code on 2026-12-24. Decisions carry the date they were made.

## Platform
Web application at `pikasite.jinai.md`, built and published from `main` by `.github/workflows/deploy-pages.yml`.

## Product Purpose
Help people who want to build a data center in Japan screen the next candidate sites early, and turn open questions into
decisions. PikaSite does not promise to speed up a project that is already under way (2026-12-13).

## Operating Context
- **A login service, not an open demo.** People sign up themselves with an email link. No invitation is needed, and
  almost all of the product is behind login (2026-12-07, 2026-12-10). Production requires login; a local build without
  the login settings opens directly.
- **Designed for desktop.** Phones are not a target, but pages must not break at phone widths.
- **Japanese and English** have the same features, and controls stay in the same place in both.
- **Preserve these workflows:** parcel screening, corridor screening, saved sites, comparison, reports and inquiries.

## Capabilities and Constraints
- Screening runs on bundled public data and needs no AI key. It is a calculation, not live research.
- Detailed evidence covers the bundled Japanese regions. A wider map view is not parcel-level evidence.
- Estimates and predictions from public data are not utility commitments, legal decisions, surveys or completed inquiries.
- AI can prepare or revise inquiry text. A person applies the change and decides whether to send it.
- In the call demo a teammate who agreed to it plays the office. Never call a real institution.
- Never label test data as a real search, reply or call.

## Brand Commitments
A quiet interface after shadcn-admin (2026-12-10). Yellow belongs to the Pika mascot only. The rules are in `DESIGN.md`.

## Evidence on Hand
Source data, municipal evidence and tests are in this repository. `docs/DATA.md` describes the data and
`docs/SCREENING.md` the method.

## Product Principles
1. **Unknown stays unknown.** Show what is missing. Never fill a gap with a guess.
2. **Never swap the site.** If an address cannot be found, say so. Do not open another parcel or a sample instead
   (2026-12-14).
3. **A survey is finished only when the ordinances, laws and official pages or PDFs that apply were read and are
   cited.** Hazard results alone are not a survey (2026-12-07).
4. **Follow the real grid.** Grid connection follows the transmission network, not a straight line, and slope is visible
   on the map (2026-12-06).
5. **Answers change the decision.** Refusals, available capacity and the energisation date affect the result, and each
   question is tracked separately (2026-12-14).
6. **Help decide, do not add scores.** Prefer turning inquiries into decisions over new evaluation features
   (2026-12-14), and changes that came from user interviews over a longer feature list (2026-12-18).
7. **Ask one useful question at a time,** and show map or detail when it helps the current task.
8. **Fix odd, unclear or needlessly complex screens** when you find them (2026-12-09).

## How we work
Ask Yu before creating a pull request, publishing to production or sending email (2026-12-24). Run the `verify` skill
(`.claude/skills/verify/SKILL.md`) before saying a change is done.

## Open questions
- How far should phone layouts be supported?
