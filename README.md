<h1 align="center">PikaSite<br>&#8203;<sub>Pick a site. See if it fits a <mark>data center</mark>.</sub>&#8203;</h1>

<p align="center"><strong>English</strong> &middot; <a href="README.ja.md">日本語</a></p>

<p align="center">
  <a href="https://cloneisjun.github.io/PikaSite/">
    <img src="docs/images/try-pikasite-button.png" alt="Try PikaSite" width="184" height="52" />
  </a>
</p>

<p align="center">
  <img src="docs/images/pikasite-banner.webp" alt="Pikachu overlooks an illustrated data center campus in rural Japan, with the candidate parcel outlined in amber." width="100%" />
</p>

<h2 align="center">Screen <mark>data center</mark> sites in Japan before you commit to the land.</h2>

Can the grid serve the site, and when? Which permits will you need? Is there enough water? The answers sit with the power utility, local authorities, and the water provider. Developers often have to call or email each office to find out.

Pick a parcel on the map. PikaSite checks flood risk, zoning, and nearby power infrastructure, then shows who to contact and drafts the questions to ask. That helps you spot early deal-breakers and focus your calls on the answers you still need.

[Live demo](https://cloneisjun.github.io/PikaSite/) · [Get started](#run) · [Features](#use)

### What it does

- **Delegate site inquiries.** An AI agent calls the power utility, local authorities, and water provider on your behalf. It asks about grid capacity, connection timing and costs, permits, and water supply, then brings the answers back to your site report.
- **Screen parcels.** Pick a block or draw a boundary. Check flood risk, terrain, zoning, and nearby power infrastructure.
- **Test-fit in 3D.** Edit a campus, small-building, or container layout and estimate IT capacity.
- **Export a summary.** Print a two-page feasibility report with an optional inquiry appendix.

![PikaSite evaluates the Inzai upland sample, shows the 3D campus, and opens the Power view.](docs/screens/pikasite-site-screening.gif)

### Quick demo

**New home screen:** open [PikaSite](https://cloneisjun.github.io/PikaSite/) without a hash or query string. The composer is the default entry. The map walkthrough below intentionally skips it.

1. Open the [live map](https://cloneisjun.github.io/PikaSite/#map), then **Sites → Inzai upland**.
2. In **Inquiries & calls**, open a one-page **Packet** with the office’s contact details and source excerpts.
3. Log a sample reply, reload, and reopen the candidate. Open **Report** to see the reply alongside public-data estimates.

### Screening limits

- The editable starting assumptions are 0.5 ha for a campus, 0.1 ha and up to 5 MW for a small building, and 0.05 ha for a container site. Check equipment dimensions, battery and fuel setbacks, and permit requirements with suppliers and local authorities.
- Inzai includes sourced rules quoted in Japanese. Other municipalities get a generic checklist. Replies stay with the candidate and appear as recorded answers in the report.
- **Email** opens a drafted inquiry in your mail app after confirmation. **Call** starts a voice call in which the AI agent asks the office your questions and saves the answers to the candidate. Calls run through the [voice service](voice/README.md).

### Software Factory

![PikaSite saves AI call answers to the candidate after the call ends, updates the parcel pin and answer card on the map, and verifies the flow with regression tests.](diagrams/pikasite-software-factory.png)

![PikaSite’s Inzai map shows the parcel pin turn green and the card display Saved after test call answers are stored.](docs/screens/software-factory-map-update.gif)

[Read the Software Factory details](docs/SOFTWARE_FACTORY.md)

## Run

Use **Node.js 22.12+**.

```sh
npm ci
npm run dev
```

Open the local URL printed by Vite and enter a request such as “5 MW in Hokkaido”. The animated agents screen bundled data and prepare inquiry drafts. **Open on the map** carries the parcel and requirements into the map workspace. No `iteration` parameter is needed. `/?workspace=research` opens the separate web-research workspace. You can also open `/?workspace=map` or `/#map` directly and choose samples from **Sites**.

### Local AI and web research

Run `npm run build && npm start` for the combined local app at `http://127.0.0.1:5173/`. With an OpenAI key, the interpretation API reads region and capacity from your request; bundled screening still works without a key.

Set `OPENAI_API_KEY` in the server environment, a gitignored `.env.local`, or `~/.config/pikasite/openai.env`. Never prefix a secret with `VITE_`. **Web research** under the screening result opens the separate conversation and cited research workspace at `/?workspace=research`; its **Connect AI** form stores a key only in server memory. Missing credentials or provider failures never produce substitute AI answers. This server does not send emails or dial phones; the [voice service](voice/README.md) handles calls.

### Build and preview

```sh
npm run build
npm run preview
```

Use `npm run build:pages` for GitHub Pages. It sets Vite's base path to `/PikaSite/`. The standard build serves from the root path. `npm run preview` adds CSP and referrer headers and serves gzip-compressed data; static hosts must configure compression and response-only protections such as `frame-ancestors` themselves.

### Data and offline coverage

- Bundled samples work offline in five areas: Ishikari, Inzai–Shiroi, Tama–Sagamihara, Osaka Ibaraki–Keihanna, and Kitakyushu. Kitakyushu also has an offshore sample for an underwater data center concept.
- Live public services are on by default and can be turned off in **Map layers**. GSI provides address, terrain, and hazard data. Overpass supplies mapped power and existing features. Missing coverage or a failed request is marked **unknown** or **unavailable**.
- Run `node scripts/prepare-inzai.mjs` to regenerate `public/data/municipal/inzai.json` with selected general rules and their sources. The original PDFs are kept outside the app.

## Use

### Pick or draw a parcel

Select a region or sample. Use **Pick block** to trace a block bounded by mapped roads, railways, or waterways, up to 30 ha. Confirm legal boundaries separately. You can also draw a polygon or place a rectangle and edit its vertices on the map or by coordinates.

### Review evidence and adjust assumptions

Expand an evidence row to see the value, source, retrieval date, and confidence. Check mapped road crossings and buildings before planning a layout. Use **Assumptions** to recalculate the fit. Rack capacity and the IT load the supporting equipment can serve are shown separately.

### Explore and edit the 3D layout

Drag to pan. Right-drag or Ctrl-drag to rotate and tilt. Use **Power**, **Cooling**, **Building**, **Civil**, or **Access** to inspect one part of the design.

Open **Test-fit** → **Edit layout** to try layouts A/B/C, move modules, or add and remove halls. Invalid placements snap back with a reason. Valid edits update the capacity estimate and carry into saved candidates and reports.

### Save, compare, and report

Use **Save candidate** to keep a site in this browser and **Compare sites** to review your shortlist. Open **Report** for a printable summary or **Utility draft** for a copyable inquiry. Switch between Japanese and English using **JA / EN**.

## Checks

```sh
npm run lint
npm test
npm run build
npx playwright install chromium
npm run factory:check -- factory/requests/004-team-integration.md
```

The [software factory](factory/README.md) records request/checkout hashes, runs unit and local server tests, builds the app and checks the agent, research, map, 3D layout and inquiry workflows at two desktop sizes. Playwright owns preview port **5191**, leaving the review app on **5173**. Synthetic AI, voice and public-service responses are test fixtures, **not live-provider evidence**. Review the logs and screenshots before merging.

The build fails if gzipped JavaScript exceeds the budgets in `vite.config.ts` (700,000 bytes in total).

## Real data and refresh

Bundled datasets are in `public/data/`; manifests retain original URLs, exact queries, bounding boxes, retrieval timestamps and coverage/status.

```sh
npm run fetch:power
npm run fetch:tiles
npm run fetch:zoning
```

Each command refreshes one source, then reprocesses the bundled data.

Parcels outside the bundled regions get power and surroundings from public Overpass servers at run time. Those servers rate-limit and go down, so before a demo save the places you will show:

```sh
npm run cache:overpass -- "東京都港区芝公園四丁目=139.747635,35.65646"
npm run cache:overpass -- --list
```

The copy goes to `public/data/overpass/` and ships with the site; a parcel within about 400 m of a saved centre uses it, and the app shows its retrieval date. Without a copy the app tries several servers, retries with backoff, and keeps a browser copy for 14 days.

[Data sources and refresh](docs/DATA.md) covers what each script fetches, how the sample parcels were drawn, and how to add a demo region.

Attribution: [GSI](https://maps.gsi.go.jp/development/ichiran.html), [Hazard Map Portal](https://disaportal.gsi.go.jp/hazardmapportal/hazardmap/copyright/opendata.html), [MLIT National Land Numerical Information A29](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A29-v2_1.html), [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL 1.0.

## Evaluation boundaries

This is first-pass screening, not an engineering design, municipal determination or utility response.

- **Grid capacity and connection timing are always unknown.** Power scores compare distance to mapped equipment and indicative voltage bands, never available utility capacity. Missing OSM equipment does not prove absence.
- **Unknown is not a pass.** Missing hazard or terrain evidence keeps a site from **Promising**. Lying outside a published hazard area is estimated evidence, not measured safety.
- **Thresholds are screening assumptions** set in `src/config.ts`, not statutory approval criteria. Zoning comes from a 2019 national dataset, not current legal confirmation.
- **Test-fit layouts are indicative.** Sample parcels are illustrative, not cadastral boundaries or listings. Public-road access, cooling redundancy and fire approvals remain unverified.
- Usable/diverse fiber, geotechnics, route rights, construction permits, current zoning and land ownership require further investigation.

[Screening method and limits](docs/SCREENING.md) explains each check and threshold. Delivery evidence, assumptions and acceptance status are in [`docs/STATUS.md`](docs/STATUS.md).

### Optional invite-only login and feedback

Leave the settings blank for the public demo. Feedback can be copied locally. It is sent remotely only when a visitor chooses Send on a configured deployment.

1. Run `supabase/migrations/0001_pikasite.sql` in a new Supabase project. For existing tables, verify their schema, grants and row policies against the migration. As the owner, add each invited address in lowercase to `pikasite_allowed_emails`. The default plan is `unlimited`.
2. Enable email magic links in Supabase Auth. Allow the deployed origin and base path (including the trailing slash, for example `https://your-host.invalid/PikaSite/`) as a redirect URL. If signups are disabled, provision invited Auth users first.
3. Set `VITE_SUPABASE_URL` to the project URL and `VITE_SUPABASE_PUBLISHABLE_KEY` to its public publishable key. Set `VITE_REQUIRE_LOGIN=1` to require an invitation. With either connection setting missing, the demo opens directly. With both present and login optional, visitors can send anonymous feedback.
4. For the included GitHub Pages workflow, set the three repository Actions variables with the same names. Rebuild and deploy. These variables are public build-time settings. Keep privileged keys out of the frontend. The Supabase browser SDK is bundled and loaded on demand. A hosting-level CSP must also allow connections to the configured project.

The gate controls the browser workspace. Client data access follows the migration’s row policies. Feedback has no client read policy. Signed-in usage records carry a truncated SHA-256 site identifier. Feedback includes the displayed site name and view. The location checkbox adds the site point to the message.

### Workspaces

After applying `supabase/migrations/0006_pikasite_workspaces.sql`, create each workspace and its memberships in the Supabase SQL editor. Add the administrator to every workspace they need to open. Use lowercase sign-in addresses; members can be added before their first sign-in. If the deployment restricts access by invitation, keep its existing login rules as well.

```sql
with workspace as (
  insert into public.pikasite_workspaces (slug, name)
  values ('example', '{"ja":"サンプル企業","en":"Example Co."}')
  returning id
)
insert into public.pikasite_workspace_members (workspace_id, email, role)
select id, lower('<owner sign-in address>'), 'owner' from workspace
union all
select id, lower('<member sign-in address>'), 'member' from workspace;
```

To add another member later, insert into `pikasite_workspace_members` using the ID from `pikasite_workspaces` for that slug. Workspace roles can edit the workspace’s project data; only administrators with database access can manage settings and membership. In PikaSite, switch under **Account → Workspace**, or open `/?ws=example` after signing in. **Personal** keeps its existing data; nothing is copied into a workspace.

Optional `settings` JSON (example values are configuration inputs):

```json
{
  "focus": { "center": [137.734, 34.703], "zoom": 13 },
  "tools": ["bulk", "corridor", "matching", "envelope", "faults", "welcome"],
  "corridor": { "region": "hamamatsu", "line": "shinkansen" },
  "disclosure": { "mode": "full", "previewTopN": 3 },
  "seed": {
    "requirementProfiles": [
      { "id": "demo", "name": "Demo profile", "locations": ["22"], "checks": [] }
    ]
  },
  "note": "Example screening workspace"
}
```

`focus` sets the starting map camera (`[longitude, latitude]`, zoom 3–19). `tools` orders the shortcuts at the top of **Sites**. `corridor` accepts `hamamatsu`, `shizuoka`, or `nagoya` and `shinkansen` or `main` (`chuo` is available in Nagoya). `note` is plain text. Optionally add `seed.candidatesCsv` with the same headers as the bulk import template. **Load demo candidates** appears in an empty workspace after sync; it imports only when clicked and never replaces an existing profile. Language and external-services consent are browser preferences. Other people on a shared device should use separate browser profiles.

After an administrator applies `0007_pikasite_workspace_trials.sql`, set `role = 'trial'` and an `expires_at` timestamp on the workspace membership, then share its `?ws=<slug>` sign-in URL. For an account-wide deadline, also set `expires_at` on its allowed-email row. `NULL` means no deadline; use an explicit time zone (for example, 23:59:59 JST on the final day). Owners do not expire in workspaces they own.

`disclosure.mode` defaults to `full`. Set it to `preview` to limit corridor results for the `trial` role only. `previewTopN` is a whole number from 0 through 20, defaulting to 3. It opens the top-ranked lots and all lots in their open-land clusters. Other lots show a size band, municipality and approximate map marker. Downloads retain the overall scan summary but omit locked lots. `0` produces a summary-only export. Owners and regular members retain full details.

Preview is a UI limit: the static app still computes results from downloadable public data, and scans with different inputs can surface different lots. To enforce disclosure, compute and authorize results on the server and serve only approved geometries, details, sheets and exports to each trial account.
