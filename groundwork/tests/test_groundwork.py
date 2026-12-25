import asyncio
import json
from datetime import timedelta
from email.utils import format_datetime
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from groundwork import app as server
from groundwork import evidence, llm, radar, sources, venture

SAMPLES = {p.stem: p.read_text(encoding="utf-8") for p in sorted((Path(__file__).parent.parent / "samples").glob("*.txt"))}


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(server, "STORE", tmp_path / "d" / "documents.json")
    return TestClient(server.app)


def facts():
    return evidence.merge([f for n, t in SAMPLES.items() for f in evidence.read_land_record(n, t)])


def test_every_fact_points_at_its_exact_text():
    for f in facts():
        assert f["value"] in " ".join(SAMPLES[f["doc"]][f["start"]:f["end"]].split()) or f["predicate"] == "mentioned in"


def test_finds_the_planted_disagreements_and_no_false_owner_change():
    found = {(c["subject"], c["predicate"]) for c in evidence.conflicts(facts())}
    assert ("Survey 112/3", "extent") in found
    assert ("Survey 112/4", "extent") in found
    assert ("Survey 112/3", "west boundary") in found
    assert ("Survey 112/3", "owner") not in found  # "Smt." alone is not a different person
    assert ("Survey 112/3", "village") not in found


def test_equal_areas_in_different_units_agree():
    f = lambda d, v: evidence.fact(d, "Survey 1", "extent", v, 0, 1, "rules")
    assert evidence.conflicts(evidence.merge([f("a", "2 acres 15 cents"), f("b", "10,406 sq yards"), f("c", "2.15 acres")])) == []


def test_neighbouring_survey_is_not_the_subject():
    assert {f["subject"] for f in evidence.read_land_record("1 Sale deed 2014", SAMPLES["1 Sale deed 2014"])} == {"Survey 112/3"}


def test_model_facts_with_invented_quotes_are_rejected(monkeypatch):
    async def fake(*_):
        return {"facts": [
            {"subject": "Acme", "predicate": "founded", "value": "2020", "quote": "Acme was founded  in 2020"},
            {"subject": "Acme", "predicate": "revenue", "value": "$9M", "quote": "Acme earned $9M"},
            {"subject": "Acme", "predicate": "founded", "value": "1999", "quote": "Acme was founded in 2020"}, "junk"]}
    monkeypatch.setattr(llm, "chat_json", fake)
    kept, rejected = asyncio.run(evidence.read_with_model("d", "Note: Acme was founded in 2020.", "", ""))
    assert [f["value"] for f in kept] == ["2020"] and rejected == 3


def test_radar_drops_stale_and_undated_and_reports_failures(monkeypatch):
    t = sources.now()
    rows = [(1, "Robot learns to fold laundry"), (500, "Old robot story")]
    xml = "<rss><channel>" + "".join(
        f"<item><title>{n} - Wire</title><link>https://e.com/{h}</link><source>Wire</source><pubDate>{format_datetime(t - timedelta(hours=h))}</pubDate></item>"
        for h, n in rows) + "<item><title>No date</title><link>https://e.com/x</link></item></channel></rss>"

    async def news(*_):
        return sources.parse_news(xml)

    async def hn(*_):
        raise TimeoutError
    monkeypatch.setattr(sources, "news", news)
    monkeypatch.setattr(sources, "hn", hn)
    out = asyncio.run(radar.scan("video_topics"))
    assert [i["title"] for i in out["items"]] == ["Robot learns to fold laundry"]
    assert any(not s["ok"] and s["error"] == "TimeoutError" for s in out["status"])
    i = out["items"][0]
    assert i["score"] == sum(i["parts"].values()) <= 100


def test_script_links_are_refused():
    assert sources.item("t", "javascript:alert(1)", "s", "p", sources.now()) is None


def test_projection_by_hand():
    a = dict(customers=100, price_usd=10, growth_pct=10, churn_pct=5, margin_pct=50, cac_usd=20, fixed_costs_usd=1000, raise_usd=2000)
    r = venture.project(a)["base"]
    # Cash by month: 1325, 666, 25, then below zero. Month 1: +10 -5 = 105 customers, revenue 1050, margin 525, less 1000 fixed and 200 to win 10 customers.
    assert r["rows"][0] == {"month": 1, "customers": 105, "mrr": 1050, "cash": 1325}
    assert r["cash_out_month"] == 4 and r["ltv_cac"] == 5.0


def test_audit_flags_fake_citations_and_unsourced_numbers():
    a = venture.audit("Growing 40% a year [2]. The market is $9 billion. Rivals exist [1, 9].", 3)
    assert a == {"cited": [1, 2], "invalid": [9], "unsourced": ["The market is $9 billion."]}


def test_verdict_total_is_computed_and_missing_scores_fail():
    v = {"scores": {d: {"score": 3, "reason": "x"} for d in venture.DIMENSIONS}, "total": 99}
    assert venture.verdict(v)["total"] == 50
    with pytest.raises(llm.LLMError):
        venture.verdict({"scores": {}})


def test_json_is_found_inside_chatter():
    assert llm.parse_json('Sure {not json} ```json\n{"a": {"b": 1}}\n``` done') == {"a": {"b": 1}}


def test_server_flow_without_a_model(client, monkeypatch):
    monkeypatch.setenv("OLLAMA_HOST", "http://127.0.0.1:9")
    assert client.get("/").status_code == 200
    assert len(client.post("/api/evidence/samples").json()["docs"]) == 3
    a = client.post("/api/evidence/ask", json={"question": "What is the extent of 112/3?"}).json()
    assert a["facts"] and "Can't reach ollama" in a["model_error"]
    r = client.post("/api/evidence/upload", files=[("files", ("scan.pdf", b"%PDF-1.4 broken")), ("files", ("../../n.txt", b"Survey No: 9/1\nExtent: 1 acre"))]).json()
    assert len(r["problems"]) == 1 and "n.txt" in r["docs"]


def test_other_sites_are_blocked(client):
    assert client.post("/api/evidence/clear", headers={"origin": "https://evil.example"}).status_code == 403
    assert client.get("/api/evidence", headers={"host": "evil.example"}).status_code == 400


def test_venture_stream_without_a_model_still_gives_numbers(client, monkeypatch):
    monkeypatch.setenv("OLLAMA_HOST", "http://127.0.0.1:9")

    async def none(*_):
        return [], []
    monkeypatch.setattr(sources, "gather", none)
    r = client.post("/api/venture/run", json={"idea": "Land title checks for buyers", "market": "India"})
    kinds = [json.loads(x)["type"] for x in r.text.splitlines()]
    assert "finance" in kinds and "evidence" in kinds and kinds[-1] == "error"
