# Voice demo status

**Delivered; services STOPPED.** Finished 2026-12-05 16:52 JST, approximately
38 minutes after the request, within the 45-minute wall-clock limit.

Only files under `voice/` were created/edited. The pre-existing `voice/build.log`
was preserved. No main-app files were changed; no commit, push, or `gh` command
was used. Main-app inquiry-record wiring is deliberately left to the concurrent
app job; `/test` exercises the complete supplied HTTP/listen-in/result contract.

## What was verified for real

| Check | Actual evidence |
| --- | --- |
| Current official APIs/packages | Read docs.livekit.io and live PyPI/npm registry metadata before implementation; installed Agents/plugins 1.9.1, API 2.0.1, browser SDK 2.26.2. |
| Local LiveKit fallback | Installed missing Homebrew `livekit` 1.13.11; started `livekit-server --dev`; health returned `ws://localhost:7880`. Local Japanese call `0b4a815c-f161-41c3-a757-3041f6003803` asked all three questions in sequence and delivered 6,940 non-silent audio frames, three answers, summary and follow-ups. That local server was subsequently stopped. |
| LiveKit Cloud | Subsequent startup used the supplied nonempty LiveKit environment configuration, registered the worker with Cloud, and started no local LiveKit server. |
| Japanese realtime voice inquiry | Cloud call `acf723d7-763b-4d87-acc3-232d9ffb527e`: synthesized Japanese office speech published as an actual LiveKit microphone track; the agent listened/transcribed, disclosed its AI/developer role, asked each question in order, confirmed each answer, and closed politely. Listen-only participant received 9,695 non-silent audio frames. Three answers classified `matches`, `new_info`, `differs`; final summary/follow-ups matched disk persistence. |
| English and unknown site facts | Cloud call `abb8b31e-1e03-4470-9836-e72db96c4318`: office text sent through LiveKit `lk.chat`, not an API result stub. Asked the agent for unknown exact fuel capacity; it said “I will confirm and get back to you,” did not invent a quantity or record the office question as an answer, then completed all three questions. Received 6,505 non-silent audio frames and a final persisted result. |
| ElevenLabs | Passing Cloud worker logs show `gpt-realtime-2.1`, realtime text-only output with ElevenLabs speech preferred. No ElevenLabs failure/fallback was observed in these passing calls. Without the key, earlier local calls used OpenAI realtime speech. |
| Actual automatic pipeline fallback | Deliberately selected an unavailable realtime model. Fixed startup error handling so the worker aborts that failed connection and switches to STT + LLM + TTS instead of reconnecting indefinitely. Cloud call `c59823ff-dc52-4bb9-b399-40bf686eb202` then completed a full Japanese synthesized-microphone inquiry with OpenAI STT, `gpt-4.1-mini`, and ElevenLabs TTS; received 8,967 non-silent audio frames, three recorded answers and a saved summary. The fallback reason is persisted in its call JSON. |
| Early hang-up and final default configuration | Restored the default realtime model. Final Cloud call `20703bc6-e762-41c9-b107-ab0d0f84db93` used `/end` after the first confirmed answer: returned `ended`, preserved that answer, produced an honest incomplete summary and follow-ups for both unanswered questions. `fallback` was null. Received 2,721 non-silent audio frames. |
| Live captions to listen-only participant | The same final call delivered **121 nonempty `lk.transcription` chunks** to the actual listen-only SDK participant, in addition to the persisted transcript returned by GET. |
| HTTP contract and permission checks | `verify_contract.py` passed: health shape, static page/assets, valid/invalid office invitations, UUID lookup, duplicate question IDs and invalid language rejection, localhost-only CORS, hostile Origin rejection, protected internal callbacks, listen-only grants, microphone-only office grants, ringing/no speech before Answer, cancellation, repeat `/end`, and no participant tokens in call JSON. |
| Same-state HTTPS listener | Actual HTTPS health succeeded. GET of the completed English call over ports 8787 and 8789 returned identical state with three answers. Generated LAN HTTPS invitation URLs for Cloud mode. |
| Source checks | Python Ruff lint/format checks, all three browser JS syntax checks, shell syntax checks, and actual browser SDK exports/instance text-stream API checks passed. |
| Credentials | Scanned 44 voice source/runtime/log/result files against the running worker's provider and internal credentials: no matching secret values found. Credentials were neither copied from environment files nor stored in call files. |
| Shutdown and cleanup | `stop.sh` completed. Checked tracked PID creation times, absent PID registry, closed 8787/8788/8789 ports, every persisted call `ended`, and removal of synthesized temporary WAV files. No services are left running. |

Worker evidence is in `voice/logs/agent.log`. Structured evidence is in
`voice/calls/<callId>.json` and `voice/.run/verification-*.json` (runtime files are
ignored by the voice-local `.gitignore`). Verification files with the same
language/mode name hold the latest run; individual call JSON preserves older
runs. Deliberate invalid-model tests produced expected provider errors. The SDK
also emitted data-channel closure diagnostics during explicit room cleanup;
the passing calls still returned complete audio/transcript/result evidence.

## Not verified / not implemented

- **No manual Chrome microphone/Answer interaction or rendered UI inspection.**
  The prescribed browser CLI could not run: `/bin/bash: orca: command not found`.
  Pages/assets and SDK compatibility were checked, and actual room audio,
  transcripts, captions and tool results were verified programmatically.
- **No physical second-device session or certificate-trust interaction.**
  Cloud transport and the LAN HTTPS server/state were verified; a teammate must
  trust the temporary certificate and have LAN/firewall access to port 8789.
- **No telephone dial-out, SIP trunk, real office/utility contact, or real
  government answers.** All office answers were controlled demo fixtures
  delivered by text or synthesized microphone audio. The clearly marked SIP
  outbound TODO is in `README.md`.
- **No production authentication/database deployment and no main-app edits.**
  This is a trusted-network hackathon service with memory plus local JSON
  persistence; the API and `/test` are ready for the app job to integrate.

## Run the delivered demo

```sh
VOICE_LOCAL_OPEN=1 ./voice/start.sh
# Open http://localhost:8787/test; confirm the call, then Answer in the office page.
./voice/stop.sh
```

See `voice/README.md` for the exact HTTP contract, environment loading,
Cloud/HTTPS setup, model selection/fallback, and verification commands.
