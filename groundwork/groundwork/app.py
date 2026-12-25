"""Local web server. Listens on this computer only."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Literal

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import evidence, llm, radar, venture

ROOT = Path(__file__).parent.parent
load_dotenv(ROOT / ".env")
STORE = ROOT / "data" / "documents.json"
app = FastAPI(title="Groundwork", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "testserver"])


@app.middleware("http")
async def same_site_only(request: Request, call_next):
    """Other websites open in the same browser must not be able to use this server or its API keys."""
    if request.method != "GET":
        origin = request.headers.get("origin")
        if origin and origin != f"{request.url.scheme}://{request.headers.get('host')}":
            return JSONResponse({"detail": "Request came from another site."}, 403)
    response = await call_next(request)
    response.headers["Content-Security-Policy"] = "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'"
    response.headers["Cache-Control"] = "no-cache"
    return response


@app.exception_handler(llm.LLMError)
async def llm_error(_, e):
    return JSONResponse({"detail": str(e)}, 502)


class Model(BaseModel):
    provider: Literal["", "ollama", "openai", "gemini", "anthropic"] = ""
    model: str = Field("", max_length=200)


class Scan(BaseModel):
    lens: str
    extra: str = Field("", max_length=120)


class Brief(Model):
    story: dict
    language: str = Field("English", max_length=40)
    seconds: int = Field(60, ge=15, le=300)


class Assumptions(BaseModel):
    customers: float = Field(10, ge=0, le=1e7)
    price_usd: float = Field(99, ge=0, le=1e7)
    growth_pct: float = Field(15, ge=0, le=100)
    churn_pct: float = Field(3, ge=0, le=100)
    margin_pct: float = Field(75, ge=0, le=100)
    cac_usd: float = Field(300, ge=0, le=1e7)
    fixed_costs_usd: float = Field(25000, ge=0, le=1e9)
    raise_usd: float = Field(1000000, ge=0, le=1e10)


class Venture(Model):
    idea: str = Field(min_length=10, max_length=2000)
    market: Literal["US", "India", "US and India"] = "US"
    customer: str = Field("", max_length=300)
    assumptions: Assumptions = Assumptions()


class Question(Model):
    question: str = Field(min_length=3, max_length=500)


@app.get("/api/settings")
async def settings():
    return {"providers": llm.available(), "provider": llm.default_provider(),
            "lenses": [{"id": k, "name": v["name"], "about": v["about"], "hours": v["hours"]} for k, v in radar.LENSES.items()]}


@app.get("/api/models")
async def models(provider: str):
    return {"models": await llm.list_models(provider)}


@app.post("/api/radar/scan")
async def radar_scan(body: Scan):
    if body.lens not in radar.LENSES:
        raise HTTPException(404, "Unknown lens.")
    return await radar.scan(body.lens, body.extra)


@app.post("/api/radar/brief")
async def radar_brief(body: Brief):
    return await radar.brief(body.story, body.language, body.seconds, body.provider, body.model)


@app.post("/api/venture/numbers")
async def venture_numbers(body: Assumptions):
    return venture.project(body.model_dump())


@app.post("/api/venture/run")
async def venture_run(body: Venture):
    async def lines():
        async for event in venture.run(body.model_dump(), body.provider, body.model):
            yield json.dumps(event, ensure_ascii=False) + "\n"
    return StreamingResponse(lines(), media_type="application/x-ndjson")


def load() -> dict:
    return json.loads(STORE.read_text(encoding="utf-8")) if STORE.exists() else {"docs": {}, "facts": []}


def save(state: dict) -> None:
    STORE.parent.mkdir(exist_ok=True)
    tmp = STORE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False), encoding="utf-8")
    tmp.replace(STORE)


def view(state: dict, **extra) -> dict:
    return {**state, "conflicts": evidence.conflicts(state["facts"]), "graph": evidence.graph(state["facts"]), **extra}


def add_docs(state: dict, docs: dict[str, str]) -> None:
    for name, text in docs.items():
        state["docs"][name] = text
        state["facts"] = [f for f in state["facts"] if f["doc"] != name] + evidence.read_land_record(name, text)
    state["facts"] = evidence.merge(state["facts"])
    save(state)


@app.get("/api/evidence")
async def evidence_get():
    return view(load())


@app.post("/api/evidence/samples")
async def evidence_samples():
    state = load()
    add_docs(state, {p.stem: p.read_text(encoding="utf-8") for p in sorted((ROOT / "samples").glob("*.txt"))})
    return view(state)


@app.post("/api/evidence/upload")
async def evidence_upload(files: list[UploadFile]):
    docs, problems = {}, []
    for f in files[:20]:
        name = Path((f.filename or "document").replace("\\", "/")).name[:120]
        data = await f.read(20_000_001)
        try:
            if len(data) > 20_000_000:
                raise ValueError(f"{name} is larger than 20 MB.")
            docs[name] = evidence.read_file(name, data)
        except ValueError as e:
            problems.append(str(e))
    state = load()
    add_docs(state, docs)
    return view(state, problems=problems)


@app.post("/api/evidence/deepen")
async def evidence_deepen(body: Model):
    """Ask the model for further facts in every document, keeping only those with a real quote."""
    state, rejected, found = load(), 0, []
    for name, text in state["docs"].items():
        got, bad = await evidence.read_with_model(name, text, body.provider, body.model)
        found += got
        rejected += bad
    before = len(state["facts"])
    state["facts"] = evidence.merge(state["facts"] + found)
    save(state)
    return view(state, added=len(state["facts"]) - before, rejected=rejected)


@app.post("/api/evidence/ask")
async def evidence_ask(body: Question):
    facts = load()["facts"]
    try:
        return await evidence.answer(body.question, facts, body.provider, body.model)
    except llm.LLMError as e:
        hits = evidence.search(facts, body.question)
        return {"text": "", "facts": [f["id"] for f in hits], "invalid": [], "model_error": str(e)}


@app.post("/api/evidence/clear")
async def evidence_clear():
    save({"docs": {}, "facts": []})
    return view(load())


@app.get("/")
async def home():
    return FileResponse(ROOT / "web" / "index.html")


app.mount("/", StaticFiles(directory=ROOT / "web"))
