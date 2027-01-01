"""In-process API checks. External worker readiness and LiveKit RPCs are simulated."""

import asyncio
import os
from pathlib import Path
import secrets
import tempfile
import unittest
from unittest.mock import AsyncMock, MagicMock, patch
from urllib.parse import parse_qs, urlsplit
from uuid import uuid4

import httpx2

from server import app as service
from verify_contract import verify


class VoiceContract(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        env = {
            "LIVEKIT_API_KEY": "devkey",
            "LIVEKIT_API_SECRET": secrets.token_hex(32),
            "VOICE_AGENT_NAME": "test-agent",
            "VOICE_INTERNAL_TOKEN": secrets.token_hex(32),
        }
        self.enterContext(patch.dict(os.environ, env, clear=True))
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.calls = Path(directory)
        self.enterContext(patch.object(service, "CALLS", self.calls))
        self.enterContext(patch.object(service, "states", {}))
        self.enterContext(patch.object(service, "locks", {}))
        self.enterContext(patch.object(service, "end_tasks", {}))
        self.enterContext(
            patch.object(service.api, "LiveKitAPI", return_value=AsyncMock())
        )
        client = MagicMock()
        client.get.return_value.__aenter__.return_value.status = 200
        self.enterContext(
            patch.object(service.aiohttp, "ClientSession")
        ).return_value.__aenter__.return_value = client
        self.transport = httpx2.ASGITransport(app=service.app)

    async def test_local_contract(self):
        os.environ["VOICE_LOCAL_OPEN"] = "1"
        async with service.lifespan(service.app):
            await verify(transport=self.transport, calls_dir=self.calls)

    async def check_access(self, *, required, status, code=None):
        """Check what /health reports and how creating and ending a call answer."""
        body = {
            "office": "Demo",
            "topic": "Demo",
            "questions": [{"id": "q", "text": "Question?"}],
        }
        headers = {} if code is None else {"X-Pika-Access-Code": code}
        async with (
            service.lifespan(service.app),
            httpx2.AsyncClient(
                transport=self.transport, base_url="http://127.0.0.1:8787"
            ) as client,
        ):
            health = (await client.get("/health")).json()
            self.assertIs(health["accessCodeRequired"], required)
            created = await client.post("/calls", json=body, headers=headers)
            self.assertEqual(created.status_code, status)
            known = created.status_code == 201
            call_id = created.json()["callId"] if known else str(uuid4())
            ended = await client.post(f"/calls/{call_id}/end", headers=headers)
            self.assertEqual(ended.status_code, 200 if known else status)
            self.assertEqual(len(service.states), 1 if known else 0)

    async def test_missing_code_refuses_everyone(self):
        for code in (None, "", "guess"):
            with self.subTest(code=code):
                await self.check_access(required=True, status=503, code=code)

    async def test_empty_code_refuses_everyone(self):
        os.environ["VOICE_ACCESS_CODE"] = ""
        await self.check_access(required=True, status=503, code="")

    async def test_local_open_needs_the_exact_setting(self):
        for value in ("", "0", "false", "true"):
            with self.subTest(value=value):
                os.environ["VOICE_LOCAL_OPEN"] = value
                await self.check_access(required=True, status=503)

    async def test_local_open_allows_calls_without_a_code(self):
        os.environ["VOICE_LOCAL_OPEN"] = "1"
        await self.check_access(required=False, status=201)

    async def test_local_open_is_ignored_in_the_cloud(self):
        os.environ["VOICE_LOCAL_OPEN"] = "1"
        self.enterContext(patch.object(service, "CLOUD", True))
        await self.check_access(required=True, status=503)

    async def test_code_wins_over_local_open(self):
        os.environ.update(VOICE_LOCAL_OPEN="1", VOICE_ACCESS_CODE="test-code")
        await self.check_access(required=True, status=401)

    async def test_correct_code_allows_calls(self):
        os.environ["VOICE_ACCESS_CODE"] = "test-code"
        await self.check_access(required=True, status=201, code="test-code")

    async def test_cloud(self):
        origin = "https://cloneisjun.github.io"
        code = secrets.token_hex(16)
        os.environ.update(
            VOICE_ACCESS_CODE=code, VOICE_PUBLIC_URL="https://pikasite-voice.fly.dev"
        )
        self.enterContext(patch.object(service, "CLOUD", True))
        self.enterContext(patch.object(service, "ALLOWED_ORIGINS", [origin]))
        # Middleware captures configuration when instantiated.
        cors = next(
            m for m in service.app.user_middleware if m.cls is service.CORSMiddleware
        )
        self.enterContext(patch.dict(cors.kwargs, allow_origins=[origin]))
        self.enterContext(patch.object(service.app, "middleware_stack", None))
        body = {
            "office": "Demo",
            "topic": "Demo",
            "questions": [{"id": "q", "text": "Question?"}],
        }
        async with (
            service.lifespan(service.app),
            httpx2.AsyncClient(
                transport=self.transport, base_url=os.environ["VOICE_PUBLIC_URL"]
            ) as client,
        ):
            self.assertTrue((await client.get("/health")).json()["accessCodeRequired"])
            preflight = await client.options(
                "/calls",
                headers={
                    "Origin": origin,
                    "Access-Control-Request-Method": "POST",
                    "Access-Control-Request-Headers": "X-Pika-Access-Code, Content-Type",
                },
            )
            self.assertEqual(preflight.headers["Access-Control-Allow-Origin"], origin)
            self.assertEqual((await client.post("/calls", json=body)).status_code, 401)
            headers = {"Origin": origin, "X-Pika-Access-Code": code}
            denied = await client.post(
                "/calls", json=body, headers={**headers, "Origin": origin + ".example"}
            )
            self.assertEqual(denied.status_code, 403)
            results = await asyncio.gather(
                *(client.post("/calls", json=body, headers=headers) for _ in range(4))
            )
            self.assertEqual(
                sorted(r.status_code for r in results), [201, 201, 201, 429]
            )
            calls = [r.json() for r in results if r.status_code == 201]
            call = calls[0]
            path = "/calls/" + call["callId"]
            self.assertEqual((await client.get(path)).status_code, 200)
            self.assertEqual(
                (
                    await client.post(
                        path + "/end", headers={"X-Pika-Access-Code": "incorrect"}
                    )
                ).status_code,
                401,
            )
            link = urlsplit(call["officeJoinUrl"])
            self.assertEqual(link.hostname, "pikasite-voice.fly.dev")
            self.assertEqual((await client.get(call["officeJoinUrl"])).status_code, 200)
            office_token = parse_qs(link.query)["token"][0]
            office_headers = {"Authorization": "Bearer " + office_token}
            self.assertEqual(
                (
                    await client.post(
                        "/office/" + calls[1]["callId"] + "/end", headers=office_headers
                    )
                ).status_code,
                403,
            )
            self.assertEqual(
                (
                    await client.post(
                        "/office/" + call["callId"] + "/end", headers=office_headers
                    )
                ).status_code,
                200,
            )
            self.assertEqual(
                (await client.post(path + "/end", headers=headers)).status_code, 200
            )
            internal_path = "/internal" + path
            internal_headers = {"x-voice-internal": os.environ["VOICE_INTERNAL_TOKEN"]}
            self.assertEqual(
                (await client.get(internal_path, headers=internal_headers)).status_code,
                200,
            )
            async with httpx2.AsyncClient(
                transport=httpx2.ASGITransport(
                    app=service.app, client=("203.0.113.1", 80)
                ),
                base_url=os.environ["VOICE_PUBLIC_URL"],
            ) as external:
                self.assertEqual(
                    (
                        await external.get(internal_path, headers=internal_headers)
                    ).status_code,
                    403,
                )
            active_id = calls[1]["callId"]
            service.states[active_id]["status"] = "in_progress"
            with patch.object(
                service.asyncio, "sleep", new_callable=AsyncMock
            ) as sleep:
                await service.expire_call(active_id)
                sleep.assert_awaited_once_with(300)
            self.assertEqual(service.states[active_id]["status"], "ended")
            for i in range(27):
                service.states[str(i)] = {
                    "status": "ended",
                    "createdAt": service.states[active_id]["createdAt"],
                }
            self.assertEqual(
                (await client.post("/calls", json=body, headers=headers)).status_code,
                429,
            )


if __name__ == "__main__":
    unittest.main()
