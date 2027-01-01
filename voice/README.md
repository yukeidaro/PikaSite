# PikaSite voice inquiry demo

The service lives in `voice/` and powers the main app’s inquiry dialog. This is a real
LiveKit voice agent and a real browser audio call, **not a telephone call**.
The office is a consenting human teammate on `/office`, not a government office
or utility. There is no SIP client, telephone number, or dial-out code.

## Run

From the repository root:

```sh
VOICE_LOCAL_OPEN=1 ./voice/start.sh
# Open http://localhost:8787/test in Chrome.
# Confirm "Call Inzai fire department", then open the office invitation in
# another Chrome tab/window and click Answer. Allow microphone access.
./voice/stop.sh
```

`VOICE_LOCAL_OPEN=1` lets anyone who can reach the service create and end calls
without an access code, so use it only on your own computer. Without it, set
`VOICE_ACCESS_CODE`; with neither, creating and ending calls is refused.

Use headphones, particularly with two pages on the same machine. The test page
joins as a **listen-only** participant; only the office page publishes microphone
audio. Browser autoplay restrictions are handled by an Enable audio button.
Office captions and test-page live captions use LiveKit's `lk.transcription`
streams. Committed transcript entries and structured answers are also polled
from the API. The office page offers an optional text-answer panel using
`lk.chat`; text answers reach the same running agent, not a mock response.

Requirements: Python 3.11+ or `uv`, Node/npm, and an OpenAI key with model access.
`start.sh` creates `voice/.venv/`, installs pinned dependencies, and installs the
browser SDK under `voice/node_modules/`. With `uv`, Python and caches are kept
under `voice/`. If no LiveKit connection is configured, it installs missing
`livekit` via Homebrew and starts `livekit-server --dev` with the documented
public development credentials (`devkey` / `secret`), `ws://localhost:7880`.
Development credentials are not for production.

If **all three** `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` are
nonempty, it uses that LiveKit server/Cloud instead and starts no local LiveKit.
A partial configuration is an error. Existing ports/processes are not taken
over. Ports used: API **8787**, loopback worker health **8788**; local LiveKit
7880/7881/7882. Ports 4173 and 5191 are never used.

The scripts track only their own PIDs and process creation times under
`voice/.run/`. `stop.sh` drains and stops those processes and their children,
never processes selected by name. It does not stop a LiveKit Cloud service.
Redacted service logs are in `voice/logs/`.

### Another device with LiveKit Cloud

In Cloud mode, startup also serves the **same API/state** over HTTPS on **8789**
and prints a LAN URL. Open that URL's `/test` from the teammate's device on the
same LAN; office invitations use the HTTPS address. Trust the temporary
self-signed certificate in Chrome before answering, since microphones require
a secure context. The machine/firewall must permit incoming 8789 connections.
The generated certificate/key are local TLS assets, not provider credentials.

For a public or properly trusted HTTPS endpoint, set `VOICE_PUBLIC_URL` to its
origin and configure a reverse proxy to port 8787, or provide your own
`VOICE_TLS_CERT`/`VOICE_TLS_KEY`. This build does **not** automatically publish a
public tunnel. Local LiveKit mode is intentionally same-machine only.
Local mode also refuses calls unless you set `VOICE_ACCESS_CODE`, or
`VOICE_LOCAL_OPEN=1` for development on your own computer. When other devices can
reach the service, set a code instead.

## Cloud (Fly.io)

From the repository root, use an authenticated Fly CLI and an environment with
the named values already provided by your secret manager. Use a LiveKit Cloud
`wss://` origin without embedded credentials. Set a nonempty demo access code:
without it the deployment refuses every call, and `VOICE_LOCAL_OPEN` is ignored.
ElevenLabs is optional.

```sh
cd voice
set +x
fly apps create pikasite-voice  # first deployment only, if the app does not exist
fly secrets set --stage LIVEKIT_URL="${LIVEKIT_URL:?}" LIVEKIT_API_KEY="${LIVEKIT_API_KEY:?}" LIVEKIT_API_SECRET="${LIVEKIT_API_SECRET:?}" OPENAI_API_KEY="${OPENAI_API_KEY:?}" VOICE_ACCESS_CODE="${VOICE_ACCESS_CODE:?}"
# Optional ElevenLabs speech
fly secrets set --stage ELEVENLABS_API_KEY="${ELEVENLABS_API_KEY:?}"
fly deploy --ha=false
```

The configuration keeps one 1 GB shared-CPU Machine running in Tokyo (`nrt`).
Keep one Machine because the API and worker share local call state.
Fly terminates HTTPS at `https://pikasite-voice.fly.dev` and forwards to port
8787. The image builds the browser SDK assets and prepares plugin files before
startup. The worker, its health listener and its authenticated callbacks use
loopback. The container generates the internal callback credential on startup.

Public routes include `/health`, the demo `/test` page, browser assets, and the
call API. Creating and ending a call requires `X-Pika-Access-Code`.
Anyone holding the random call UUID can read its results.
Office participants use their signed invitation to answer and hang up.
Cloud calls last at most five minutes from creation, including ringing.
The API accepts three active calls and 30 creations per rolling hour on the
Machine. JSON state in `/tmp/pikasite-calls` is ephemeral across replacements.

`fly.toml` sets `VOICE_PUBLIC_URL=https://pikasite-voice.fly.dev` for office links
and `VOICE_ALLOWED_ORIGINS=https://cloneisjun.github.io` for browser requests.
The latter accepts comma-separated origins. The Pages build defaults to this
Fly API. Set the optional build-time `VITE_VOICE_API_URL` to use another API.
Build the updated frontend with `npm run build:pages` at the repository root
and publish its `dist/` output to GitHub Pages. On localhost,
the frontend probes port 8787 first and falls back to the configured cloud API.

## Environment

Secrets come only from the environment. `start.sh` additionally **sources**
`../../openai.env` and `../../voice.env` relative to `voice/`, if present, without
copying their contents. Already nonempty process values for the five provider
variables below win over those files. Shell tracing is disabled.

| Variable | Meaning/default |
| --- | --- |
| `OPENAI_API_KEY` | Required; used directly with OpenAI, not LiveKit Inference billing |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` | All set: use the supplied LiveKit server; all empty: local dev server |
| `ELEVENLABS_API_KEY` | Optional; prefer ElevenLabs speech output when nonempty |
| `ELEVENLABS_VOICE_ID` | Default `ODq5zmih8GrVes37Dizd` |
| `ELEVENLABS_MODEL` | Default `eleven_multilingual_v2` |
| `OPENAI_REALTIME_MODEL` | Default `gpt-realtime-2.1` |
| `OPENAI_REALTIME_VOICE` | Default `marin` |
| `VOICE_MODEL_MODE` | `auto` (default): realtime, then pipeline after a fatal realtime failure; `pipeline`: force STT/LLM/TTS; `realtime`: disable pipeline fallback |
| `OPENAI_STT_MODEL` | Default `gpt-4o-mini-transcribe`, with call language |
| `OPENAI_LLM_MODEL` | Pipeline default `gpt-4.1-mini` |
| `OPENAI_TTS_MODEL`, `OPENAI_TTS_VOICE` | Pipeline/fallback defaults `gpt-4o-mini-tts`, `coral` |
| `VOICE_ACCESS_CODE` | Code callers send as `X-Pika-Access-Code` to create or end a call. Unset or empty: those requests are refused |
| `VOICE_LOCAL_OPEN` | Local development only: `1` allows calls without a code when `VOICE_ACCESS_CODE` is unset. Any other value, or the cloud deployment, ignores it |
| `VOICE_PUBLIC_URL` | Public HTTPS origin for office invitations, if configured |
| `VOICE_HTTPS` | Cloud mode defaults to `1`; `0` disables the additional LAN HTTPS listener |
| `VOICE_TLS_CERT`, `VOICE_TLS_KEY` | Optional existing TLS certificate/private-key paths for port 8789 |

When ElevenLabs is set, OpenAI realtime handles listening/reasoning with
text-only responses and ElevenLabs voices the replies. If that TTS fails, an
OpenAI TTS fallback preserves the call and the provider failure is logged.
Without ElevenLabs, realtime produces OpenAI speech directly. Pipeline mode
uses OpenAI STT + OpenAI LLM + the selected TTS with local Silero VAD.

Keys never appear in call JSON, logs, invitation links, or browser code.
Invitation URLs contain short-lived **participant access tokens**, not provider
API keys. Treat these invitation links and caller tokens as capabilities;
do not publish them. The office page clears its token from the address bar after
loading and sends no referrer. Reload by reopening the original invitation.

## HTTP contract

Base URL: `http://localhost:8787`. JSON request/response bodies.
CORS allows `http://localhost[:port]`, `http://127.0.0.1[:port]`, and configured origins.
Same-origin office/test requests work over LAN HTTPS without cross-origin CORS.
Mutating requests with an unrelated browser Origin are rejected.

### `GET /health`

```json
{"ok":true,"livekitUrl":"ws://localhost:7880","accessCodeRequired":true}
```

`accessCodeRequired` is `false` only when `VOICE_LOCAL_OPEN=1` is in effect. It is
`true` even when no code is configured, because calls are then refused.

This is API liveness; call creation also checks the agent worker's health.

### `POST /calls` → HTTP 201

This endpoint is called **only after the app user confirms “Call <office>”**.
One request creates one unique room and explicitly dispatches the agent.

```json
{
  "office": "印西地区消防組合（デモ）",
  "division": "予防課",
  "topic": "データセンター候補地の消防事前相談",
  "language": "ja",
  "site": {
    "name": "Inzai demo candidate A",
    "municipality": "Inzai, Chiba, Japan",
    "proposed_use": "Data center",
    "fuel_quantity": "Not yet finalized"
  },
  "questions": [
    {
      "id": "consultation",
      "text": "設計前に消防の事前相談は必要でしょうか。",
      "prediction": "事前相談が必要"
    }
  ],
  "documents": [{"name":"Preliminary site plan","available":true}]
}
```

`office`, `topic`, and 1–30 `questions` are required. Question IDs must be unique;
each question requires `id` and `text`; `prediction` is optional/null.
`division` defaults to `""`, `language` to `"ja"` (only `"ja"`/`"en"` accepted),
`site` to `{}`, `documents` to `[]`. Documents are strings or metadata objects;
links are **not fetched** and filenames are not treated as document contents.
Unknown top-level/question fields are rejected. Requests are limited to 100 KB,
50 document entries, and four simultaneous active demo calls locally (three on Fly).

```json
{
  "callId":"<uuid>",
  "room":"pika-<uuid>",
  "livekitUrl":"ws://localhost:7880",
  "callerToken":"<listen-only participant JWT>",
  "officeJoinUrl":"http://localhost:8787/office?room=pika-<uuid>&token=<office participant JWT>"
}
```

Tokens expire in five minutes on Fly and two hours locally and are scoped to their room. The caller token has
`canSubscribe:true`, `canPublish:false`, and `canPublishData:false`; the office
token can publish only microphone tracks plus text/data. The agent stays
`ringing` until that exact office participant joins after Answer.

### `GET /calls/:id`

```json
{
  "status":"ended",
  "transcript":[
    {"speaker":"agent","text":"...","t":1796450000000},
    {"speaker":"office","text":"...","t":1796450001000}
  ],
  "answers":[
    {
      "question_id":"consultation",
      "answer":"...",
      "matches_prediction":"matches",
      "note":""
    }
  ],
  "summary":"...",
  "next_steps":["..."],
  "error":null
}
```

Status is exactly `"ringing" | "in_progress" | "ended"`.
Transcript `t` is Unix epoch **milliseconds**, assigned when the message is
committed/persisted (not per-word audio timing). Speakers are exactly `"agent"`
or `"office"`. Comparison values are exactly `"matches" | "differs" | "new_info"`.
During the call `summary` starts as `""`, `next_steps` and `answers` as `[]`.
`error` is an additional explicit diagnostic field: null normally, otherwise a
redacted service error. An ended call is not necessarily a completed inquiry;
consult `error`, `summary`, and unanswered questions.

### `POST /calls/:id/end`

No request body. Returns the same result shape as `GET /calls/:id`.
Requests a final summary, waits up to 25 seconds for the agent to wrap up,
then disconnects participants/deletes the room. Repeated end requests are safe.
If unanswered, interrupted, or failed, it preserves confirmed answers and
returns an honest incomplete summary plus remaining follow-ups, not invented
answers. Natural completion uses `finish_call`, drains the goodbye, saves the
result, and deletes the room. An unanswered invitation times out after five
minutes.

Validation errors: HTTP 422; unknown call: 404; invalid office invitation or
untrusted browser Origin: 403; max active calls: 429; unavailable worker: 503;
incorrect or missing access code: 401; no access code configured: 503;
LiveKit dispatch/cleanup failure: 502.

### Pages/assets and persistence

`GET /office?room=...&token=...` verifies the office invitation and serves the
teammate page. `GET /test` serves the standalone Inzai sample.
`GET /assets/:name` serves only the allowlisted local SDK/UI assets.
Worker callbacks under `/internal/` require a random, environment-only
capability plus a loopback client; browsers do not receive it.

State lives in memory and is atomically mirrored to
`voice/calls/<callId>.json` after each update. No participant tokens are stored.
After restart, completed results are reloaded; interrupted calls are marked
ended/incomplete and old rooms are cleaned up. This is a small demo store, not
a production database. Call content is sensitive; keep `voice/calls/` private.

## Main-app integration

After confirmation, post the site's office/department, facts, question IDs and
predictions to `/calls`. Connect a LiveKit `Room` using `callerToken` without
enabling any microphone; subscribe to audio and `lk.transcription`. Show the
`officeJoinUrl` to the teammate. Poll `/calls/:id` while the call runs. When it
ends, write `answers`, `summary`, `next_steps`, and call status into that
existing inquiry record. `/test` demonstrates the API/listen-in/result loop.
The hosted app opens the returned office link and imports the finished result into its inquiry record.

## Verification

Run `cd voice && .venv/bin/python test_cloud.py` for in-process local contract,
cloud access, CORS, office invitation, rate-limit and deadline checks. The tests
simulate the worker and LiveKit RPCs.

With the local services started with `VOICE_LOCAL_OPEN=1` and no access code:

```sh
cd voice
.venv/bin/python verify_contract.py
.venv/bin/python verify.py --language ja
.venv/bin/python verify.py --language en --early-end
.venv/bin/python verify.py --language en --ask-unknown
# macOS only: publish synthesized office speech as a real microphone track
.venv/bin/python verify.py --language ja --audio-office
```

The verifier receives actual LiveKit audio and checks for non-silent PCM frames,
committed agent/office transcripts, questions spoken in sequence, tool-produced
answers, live caption streams at the listen-only participant, final summary
and disk persistence. Ordinary mode injects office text
through the documented LiveKit SDK. Audio mode uses macOS `say` to publish
synthesized speech. It does not claim a human/browser-microphone test.
Evidence is kept in `voice/.run/verification-*.json`; see `STATUS.md` for what
was actually verified in this build. `stop.sh` leaves these results in place.

## Current documentation and versions

Consulted official docs and registries on **2026-12-05 before implementation**:

- [Voice AI quickstart](https://docs.livekit.io/agents/start/voice-ai.md)
- [OpenAI realtime](https://docs.livekit.io/agents/models/realtime/openai.md)
- [Agent dispatch](https://docs.livekit.io/agents/server/agent-dispatch.md)
- [Function tools](https://docs.livekit.io/agents/logic/tools/definition.md)
- [Text/transcriptions](https://docs.livekit.io/agents/multimodality/text.md)
- [ElevenLabs TTS](https://docs.livekit.io/agents/models/tts/elevenlabs.md)
- [Local LiveKit](https://docs.livekit.io/transport/self-hosting/local.md)
- [Raw audio tracks](https://docs.livekit.io/transport/media/raw-tracks.md)
- [PyPI LiveKit Agents](https://pypi.org/pypi/livekit-agents/json): `1.9.1`
- [npm browser SDK](https://registry.npmjs.org/livekit-client/latest): `2.26.2`
- LiveKit API `2.0.1`; Homebrew local server installed for verification `1.13.11`.

## TODO: LiveKit SIP outbound — intentionally NOT implemented

In a separate, explicitly authorized production build, add a LiveKit SIP
outbound trunk and `CreateSIPParticipant` dispatch, with approved phone numbers,
per-call confirmation, consent/AI disclosure, office hours, rate limiting,
audit trails, and call-outcome handling. Never route this hackathon's “Call”
button to a real government office or utility. No dial-out exists here.
