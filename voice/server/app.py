import asyncio
from contextlib import asynccontextmanager
from datetime import timedelta
import json
import logging
import os
from pathlib import Path
import re
import secrets
import time
from typing import Any, Literal
from urllib.parse import urlencode
from uuid import UUID, uuid4

import aiohttp
import jwt
from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from livekit import api
from pydantic import BaseModel, ConfigDict, Field, model_validator

from redact import protect_logs, redact

protect_logs()
logger = logging.getLogger("pikasite.voice.api")
ROOT = Path(__file__).resolve().parents[1]
CLOUD = os.environ.get("VOICE_CLOUD") == "1"
CALLS = Path("/tmp/pikasite-calls") if CLOUD else ROOT / "calls"
LOCAL_ORIGIN = r"http://(?:localhost|127\.0\.0\.1)(?::[0-9]+)?"
ALLOWED_ORIGINS = [
    origin.strip().rstrip("/")
    for origin in os.getenv("VOICE_ALLOWED_ORIGINS", "").split(",")
    if origin.strip()
]
LIVEKIT_URL = os.environ.get("LIVEKIT_URL", "ws://localhost:7880")
states: dict[str, dict[str, Any]] = {}
locks: dict[str, asyncio.Lock] = {}
end_tasks: dict[str, asyncio.Task] = {}
deadlines: set[asyncio.Task] = set()
lk: api.LiveKitAPI | None = None


class Question(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=120)
    text: str = Field(min_length=1, max_length=4000)
    prediction: str | None = Field(default=None, max_length=4000)


class CallRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    office: str = Field(min_length=1, max_length=500)
    division: str = Field(default="", max_length=500)
    topic: str = Field(min_length=1, max_length=4000)
    language: Literal["ja", "en"] = "ja"
    site: dict[str, Any] = Field(default_factory=dict)
    questions: list[Question] = Field(min_length=1, max_length=30)
    documents: list[str | dict[str, Any]] = Field(default_factory=list, max_length=50)

    @model_validator(mode="after")
    def unique_ids(self):
        ids = [question.id for question in self.questions]
        if len(set(ids)) != len(ids):
            raise ValueError("Question IDs must be unique")
        if len(self.model_dump_json()) > 100_000:
            raise ValueError("Call request must be smaller than 100 KB")
        return self


class Answer(BaseModel):
    model_config = ConfigDict(extra="forbid")
    question_id: str
    answer: str = Field(min_length=1, max_length=12000)
    matches_prediction: Literal["matches", "differs", "new_info"]
    note: str = Field(default="", max_length=4000)


class Event(BaseModel):
    model_config = ConfigDict(extra="forbid")
    kind: Literal[
        "joined",
        "started",
        "transcript",
        "answer",
        "finalizing",
        "finish",
        "error",
        "fallback",
    ]
    speaker: Literal["agent", "office"] | None = None
    text: str | None = Field(default=None, max_length=16000)
    item_id: str | None = None
    answer: Answer | None = None
    summary: str | None = Field(default=None, max_length=16000)
    next_steps: list[str] | None = Field(default=None, max_length=100)


def persist(state: dict) -> None:
    CALLS.mkdir(exist_ok=True)
    path = CALLS / f"{state['callId']}.json"
    temporary = path.with_suffix(".json.tmp")
    temporary.write_text(redact(json.dumps(state, ensure_ascii=False, indent=2)))
    temporary.replace(path)


def find(call_id: str) -> dict:
    try:
        UUID(call_id)
    except ValueError:
        raise HTTPException(404, "Call not found") from None
    if call_id not in states:
        raise HTTPException(404, "Call not found")
    return states[call_id]


def result(state: dict) -> dict:
    return {
        key: state[key]
        for key in ("status", "transcript", "answers", "summary", "next_steps", "error")
    }


def partial_summary(state: dict, reason: str) -> None:
    language = state["request"]["language"]
    answered = {answer["question_id"] for answer in state["answers"]}
    remaining = [
        q["text"] for q in state["request"]["questions"] if q["id"] not in answered
    ]
    if not state["summary"]:
        prefix = (
            "通話は完了していません。"
            if language == "ja"
            else "The inquiry is incomplete."
        )
        state["summary"] = f"{prefix} {reason}"
    if not state["next_steps"]:
        state["next_steps"] = [
            ("未確認: " if language == "ja" else "Confirm: ") + text
            for text in remaining
        ]


async def delete_room(state: dict) -> None:
    assert lk is not None
    try:
        await lk.room.delete_room(api.DeleteRoomRequest(room=state["room"]))
    except api.TwirpError as error:
        if error.code != "not_found":
            logger.error("Room cleanup failed for %s: %s", state["callId"], error)
            state["error"] = (
                "LiveKit room cleanup failed; restart services to retry cleanup."
            )
            persist(state)
            raise HTTPException(502, state["error"]) from None


async def end_call(call_id: str, *, immediate: bool = False) -> None:
    state = find(call_id)
    if state["status"] == "ended":
        await delete_room(state)
        return
    state["end_requested"] = True
    persist(state)
    if state["status"] == "in_progress" and not immediate:
        deadline = time.monotonic() + 25
        while state["status"] != "ended" and time.monotonic() < deadline:
            await asyncio.sleep(0.25)
    async with locks[call_id]:
        if state["status"] != "ended":
            partial_summary(
                state, "The call was ended before all questions were confirmed."
            )
            state["status"] = "ended"
            state["endedAt"] = int(time.time() * 1000)
            persist(state)
    await delete_room(state)


async def expire_call(call_id: str) -> None:
    await asyncio.sleep(300)
    state = find(call_id)
    while True:
        try:
            # Delete even an ended room in case its earlier cleanup failed.
            await end_call(call_id, immediate=True)
            if state.pop("cleanup_pending", False):
                persist(state)
            return
        except (HTTPException, aiohttp.ClientError, TimeoutError):
            state["cleanup_pending"] = True
            persist(state)
            await asyncio.sleep(5)


@asynccontextmanager
async def lifespan(app: FastAPI):
    global lk
    CALLS.mkdir(exist_ok=True)
    lk = api.LiveKitAPI()
    for path in CALLS.glob("*.json"):
        state = json.loads(path.read_text())
        states[state["callId"]] = state
        locks[state["callId"]] = asyncio.Lock()
        if state["status"] != "ended":
            partial_summary(state, "Voice services restarted during this call.")
            state["error"] = "Voice services restarted; create a new call."
            state["status"] = "ended"
            state["cleanup_pending"] = True
            persist(state)
        if state.get("cleanup_pending"):
            await delete_room(state)
            state.pop("cleanup_pending")
            persist(state)
    yield
    for task in deadlines:
        task.cancel()
    await asyncio.gather(*deadlines, return_exceptions=True)
    for call_id, state in list(states.items()):
        if state["status"] != "ended":
            await end_call(call_id)
    await lk.aclose()


app = FastAPI(title="PikaSite browser voice inquiry demo", lifespan=lifespan)
app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=LOCAL_ORIGIN,
    allow_origins=ALLOWED_ORIGINS,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "X-Pika-Access-Code"],
    allow_credentials=False,
)


@app.middleware("http")
async def browser_safety(request: Request, call_next):
    origin = request.headers.get("origin")
    if request.method == "POST" and origin:
        public_origin = os.environ.get("VOICE_PUBLIC_URL", "").rstrip("/")
        same_origin = origin == (
            public_origin if CLOUD else str(request.base_url).rstrip("/")
        )
        if not (
            re.fullmatch(LOCAL_ORIGIN, origin)
            or same_origin
            or origin in ALLOWED_ORIGINS
        ):
            return JSONResponse(
                {"detail": "Cross-origin request not allowed"}, status_code=403
            )
    response = await call_next(request)
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Permissions-Policy"] = "microphone=(self), camera=()"
    return response


async def internal(request: Request) -> None:
    expected = os.environ.get("VOICE_INTERNAL_TOKEN", "")
    supplied = request.headers.get("x-voice-internal", "")
    if (
        not expected
        or not secrets.compare_digest(expected.encode(), supplied.encode())
        or request.client is None
        or request.client.host not in ("127.0.0.1", "::1")
    ):
        raise HTTPException(403, "Internal endpoint")


def open_without_code() -> bool:
    """Only an explicit local-development setting opens calls without a code."""
    return (
        not CLOUD
        and not os.getenv("VOICE_ACCESS_CODE")
        and os.getenv("VOICE_LOCAL_OPEN") == "1"
    )


def require_code(request: Request) -> None:
    if open_without_code():
        return
    expected = os.getenv("VOICE_ACCESS_CODE", "")
    if not expected:
        raise HTTPException(
            503,
            "VOICE_ACCESS_CODE is not set, so calls are refused; "
            "see voice/README.md for local development",
        )
    supplied = request.headers.get("x-pika-access-code", "")
    if not secrets.compare_digest(expected.encode(), supplied.encode()):
        raise HTTPException(401, "access code incorrect")


@app.get("/health")
async def health():
    return {
        "ok": True,
        "livekitUrl": LIVEKIT_URL,
        "accessCodeRequired": not open_without_code(),
    }


def token(room: str, identity: str, publish: bool) -> str:
    return (
        api.AccessToken()
        .with_identity(identity)
        .with_name("Office teammate" if publish else "PikaSite listen-only")
        .with_ttl(timedelta(minutes=5) if CLOUD else timedelta(hours=2))
        .with_grants(
            api.VideoGrants(
                room_join=True,
                room=room,
                can_publish=publish,
                can_publish_data=publish,
                can_subscribe=True,
                can_publish_sources=["microphone"] if publish else [],
            )
        )
        .to_jwt()
    )


@app.post("/calls", status_code=201, dependencies=[Depends(require_code)])
async def create_call(body: CallRequest, request: Request):
    assert lk is not None
    try:
        async with aiohttp.ClientSession() as client:
            async with client.get(
                os.environ.get("VOICE_WORKER_URL", "http://127.0.0.1:8788"),
                timeout=aiohttp.ClientTimeout(total=3),
            ) as response:
                if response.status != 200:
                    raise HTTPException(503, "Agent worker is not ready")
    except (aiohttp.ClientError, TimeoutError):
        raise HTTPException(
            503, "Agent worker is not running; run voice/start.sh"
        ) from None
    # Reserve synchronously after the worker probe so concurrent requests see each other.
    limit = 3 if CLOUD else 4
    if sum(s["status"] != "ended" for s in states.values()) >= limit:
        raise HTTPException(429, f"Maximum {limit} active demo calls")
    cutoff = time.time() * 1000 - 3_600_000
    if CLOUD and sum(s["createdAt"] > cutoff for s in states.values()) >= 30:
        raise HTTPException(429, "Maximum 30 calls per hour")
    call_id = str(uuid4())
    room = f"pika-{call_id}"
    state = {
        "callId": call_id,
        "room": room,
        "request": body.model_dump(),
        "status": "ringing",
        "transcript": [],
        "answers": [],
        "summary": "",
        "next_steps": [],
        "error": None,
        "end_requested": False,
        "createdAt": int(time.time() * 1000),
        "agent_joined": False,
        "transcript_ids": [],
        "fallback": None,
    }
    states[call_id], locks[call_id] = state, asyncio.Lock()
    persist(state)
    if CLOUD:
        deadline = asyncio.create_task(expire_call(call_id))
        deadlines.add(deadline)
        deadline.add_done_callback(deadlines.discard)
    try:
        await lk.room.create_room(
            api.CreateRoomRequest(name=room, empty_timeout=300, max_participants=8)
        )
        await lk.agent_dispatch.create_dispatch(
            api.CreateAgentDispatchRequest(
                room=room,
                agent_name=os.environ["VOICE_AGENT_NAME"],
                metadata=json.dumps({"callId": call_id}),
            )
        )
    except api.TwirpError as error:
        logger.error("Dispatch failed for %s: %s", call_id, error)
        state["error"] = "LiveKit could not dispatch the agent."
        state["status"] = "ended"
        partial_summary(state, state["error"])
        persist(state)
        await delete_room(state)
        raise HTTPException(502, state["error"]) from None
    caller_token = token(room, f"caller-{call_id}-{secrets.token_hex(4)}", False)
    office_token = token(room, f"office-{call_id}", True)
    base = os.environ.get("VOICE_PUBLIC_URL", str(request.base_url).rstrip("/"))
    if base.startswith(("http://localhost:", "http://127.0.0.1:")) and os.environ.get(
        "VOICE_LAN_URL"
    ):
        base = os.environ["VOICE_LAN_URL"]
    return {
        "callId": call_id,
        "room": room,
        "livekitUrl": LIVEKIT_URL,
        "callerToken": caller_token,
        "officeJoinUrl": f"{base}/office?{urlencode({'room': room, 'token': office_token})}",
    }


@app.get("/calls/{call_id}")
async def get_call(call_id: str):
    return result(find(call_id))


@app.post("/calls/{call_id}/end", dependencies=[Depends(require_code)])
async def request_end(call_id: str):
    find(call_id)
    task = end_tasks.get(call_id)
    if task is None or task.done():
        task = asyncio.create_task(end_call(call_id))
        end_tasks[call_id] = task
    await asyncio.shield(task)
    return result(find(call_id))


@app.get("/internal/calls/{call_id}", dependencies=[Depends(internal)])
async def get_internal_call(call_id: str):
    return find(call_id)


@app.post("/internal/calls/{call_id}/events", dependencies=[Depends(internal)])
async def event(call_id: str, body: Event):
    state = find(call_id)
    async with locks[call_id]:
        if body.kind == "transcript" and body.text and body.speaker:
            if body.item_id not in state["transcript_ids"]:
                state["transcript"].append(
                    {
                        "speaker": body.speaker,
                        "text": redact(body.text),
                        "t": int(time.time() * 1000),
                    }
                )
                state["transcript_ids"].append(body.item_id)
        elif state["status"] != "ended":
            if body.kind == "joined":
                state["agent_joined"] = True
            elif body.kind == "started":
                state["status"] = "in_progress"
            elif body.kind == "answer" and body.answer:
                if body.answer.question_id not in {
                    q["id"] for q in state["request"]["questions"]
                }:
                    raise HTTPException(422, "Unknown question_id")
                answers = state["answers"]
                existing = next(
                    (
                        i
                        for i, answer in enumerate(answers)
                        if answer["question_id"] == body.answer.question_id
                    ),
                    None,
                )
                value = json.loads(redact(body.answer.model_dump_json()))
                if existing is None:
                    answers.append(value)
                else:
                    answers[existing] = value
            elif body.kind in ("finalizing", "finish"):
                if not body.summary:
                    raise HTTPException(422, "finish requires summary")
                state["summary"] = redact(body.summary)
                state["next_steps"] = [redact(s) for s in (body.next_steps or [])]
                if body.kind == "finish":
                    state["status"] = "ended"
                    state["endedAt"] = int(time.time() * 1000)
            elif body.kind == "error":
                state["error"] = redact(body.text or "Agent failed")
            elif body.kind == "fallback":
                state["fallback"] = redact(body.text or "pipeline")
        persist(state)
    return {"ok": True}


def verify_office(room: str, token: str):
    try:
        claims = api.TokenVerifier().verify(token)
        call_id = room.removeprefix("pika-")
        find(call_id)
        if (
            claims.identity != f"office-{call_id}"
            or claims.video is None
            or claims.video.room != room
        ):
            raise ValueError("Wrong office token")
    except (ValueError, jwt.InvalidTokenError):
        raise HTTPException(403, "Office invitation is invalid or expired") from None


@app.get("/office")
async def office(room: str, token: str):
    verify_office(room, token)
    return FileResponse(ROOT / "web" / "office.html")


@app.post("/office/{call_id}/end")
async def office_end(call_id: str, request: Request):
    verify_office(
        f"pika-{call_id}",
        request.headers.get("authorization", "").removeprefix("Bearer "),
    )
    return await request_end(call_id)


@app.get("/test")
async def test_page():
    return FileResponse(ROOT / "web" / "test.html")


@app.get("/assets/{name}")
async def asset(name: str):
    paths = {
        "livekit.js": ROOT / "node_modules/livekit-client/dist/livekit-client.umd.js",
        "common.js": ROOT / "web/common.js",
        "office.js": ROOT / "web/office.js",
        "test.js": ROOT / "web/test.js",
        "style.css": ROOT / "web/style.css",
    }
    if name not in paths:
        raise HTTPException(404)
    return FileResponse(paths[name])
