"""Live, keyless data sources. Every item has a real publish time; undated items are dropped."""
from __future__ import annotations

import asyncio
import os
import re
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from urllib.parse import urlsplit

import httpx
from defusedxml import ElementTree

UA = {"User-Agent": "groundwork/1.0 (personal research tool)"}
REGIONS = {"US": {"hl": "en-US", "gl": "US", "ceid": "US:en"},
           "IN": {"hl": "en-IN", "gl": "IN", "ceid": "IN:en"},
           "TE": {"hl": "te", "gl": "IN", "ceid": "IN:te"}}


def now() -> datetime:
    return datetime.now(timezone.utc)


def item(title, url, source, publisher, published: datetime | None, **extra) -> dict | None:
    if not title or not published or urlsplit(url or "").scheme not in ("http", "https"):
        return None
    if published.tzinfo is None:
        published = published.replace(tzinfo=timezone.utc)
    return {"title": " ".join(title.split()), "url": url, "source": source, "publisher": publisher,
            "published": published.astimezone(timezone.utc).isoformat(), "summary": "",
            "points": 0, "comments": 0, **extra}


def iso(s: str) -> datetime | None:
    try:
        return datetime.fromisoformat((s or "").replace("Z", "+00:00"))
    except ValueError:
        return None


def parse_news(xml: bytes | str) -> list[dict]:
    out = []
    for n in ElementTree.fromstring(xml).iter("item"):
        publisher = (n.findtext("source") or "").strip()
        title = (n.findtext("title") or "").removesuffix(f" - {publisher}")
        try:
            when = parsedate_to_datetime(n.findtext("pubDate") or "")
        except (TypeError, ValueError):
            when = None
        out.append(item(title, n.findtext("link"), "Google News", publisher or "Unknown publisher", when))
    return [i for i in out if i]


def parse_hn(data: dict) -> list[dict]:
    out = []
    for h in data.get("hits") or []:
        thread = f"https://news.ycombinator.com/item?id={h.get('objectID')}"
        out.append(item(h.get("title"), h.get("url") or thread, "Hacker News",
                        urlsplit(h.get("url") or thread).netloc.removeprefix("www."), iso(h.get("created_at")),
                        points=h.get("points") or 0, comments=h.get("num_comments") or 0, thread=thread))
    return [i for i in out if i]


def parse_github(data: dict) -> list[dict]:
    return [i for r in data.get("items") or [] if (i := item(
        r.get("full_name"), r.get("html_url"), "GitHub", r.get("language") or "Repository",
        iso(r.get("created_at")), points=r.get("stargazers_count") or 0, summary=(r.get("description") or "")[:300]))]


def parse_arxiv(xml: bytes | str) -> list[dict]:
    a = "{http://www.w3.org/2005/Atom}"
    return [i for e in ElementTree.fromstring(xml).iter(f"{a}entry") if (i := item(
        e.findtext(f"{a}title"), (e.findtext(f"{a}id") or "").replace("http://", "https://"), "arXiv", "arXiv",
        iso(e.findtext(f"{a}published")), summary=" ".join((e.findtext(f"{a}summary") or "").split())[:400]))]


async def news(c: httpx.AsyncClient, query: str, region: str, hours: int) -> list[dict]:
    span = f"{hours}h" if hours <= 48 else f"{round(hours / 24)}d"
    r = await c.get("https://news.google.com/rss/search",
                    params={"q": f"{query} when:{span}", **REGIONS[region]})
    r.raise_for_status()
    return parse_news(r.content)


async def hn(c, query: str, hours: int) -> list[dict]:
    since = int((now() - timedelta(hours=hours)).timestamp())
    r = await c.get("https://hn.algolia.com/api/v1/search", params={
        "query": query, "tags": "story", "hitsPerPage": 25, "numericFilters": f"created_at_i>{since},points>4"})
    r.raise_for_status()
    return parse_hn(r.json())


async def github(c, query: str, hours: int) -> list[dict]:
    since = (now() - timedelta(hours=max(hours, 24 * 14))).date()
    token = os.environ.get("GITHUB_SEARCH_TOKEN")
    r = await c.get("https://api.github.com/search/repositories",
                    params={"q": f"{query} created:>{since}", "sort": "stars", "per_page": 15},
                    headers={"Authorization": f"Bearer {token}"} if token else {})
    r.raise_for_status()
    return parse_github(r.json())


async def arxiv(c, query: str, hours: int) -> list[dict]:
    r = await c.get("https://export.arxiv.org/api/query", params={
        "search_query": query, "sortBy": "submittedDate", "sortOrder": "descending", "max_results": 15})
    r.raise_for_status()
    return parse_arxiv(r.content)


async def gather(jobs: list[dict], hours: int) -> tuple[list[dict], list[dict]]:
    """Run jobs like {"kind": "news", "query": "...", "region": "US"}. Returns items and per-job status."""
    async with httpx.AsyncClient(timeout=15, headers=UA, follow_redirects=True) as c:
        async def run(j):
            if j["kind"] == "news":
                return await news(c, j["query"], j.get("region", "US"), hours)
            return await {"hn": hn, "github": github, "arxiv": arxiv}[j["kind"]](c, j["query"], hours)
        results = await asyncio.gather(*(run(j) for j in jobs), return_exceptions=True)
    items, status, seen = [], [], set()
    for n, (j, r) in enumerate(zip(jobs, results)):
        row = {"source": j["kind"], "query": j["query"], "ok": not isinstance(r, BaseException)}
        if row["ok"]:
            limit = max(hours, 24 * 14) if j["kind"] == "github" else hours
            fresh = [i for i in r if age_hours(i) <= limit]
            row |= {"count": len(fresh), "stale_dropped": len(r) - len(fresh)}
            for i in fresh:
                key = re.sub(r"\W+", "", i["title"].lower())
                if key not in seen:
                    seen.add(key)
                    items.append({**i, "job": n})
        else:
            code = getattr(getattr(r, "response", None), "status_code", None)
            row["error"] = f"HTTP {code}" if code else type(r).__name__
        status.append(row)
    return items, status


def age_hours(i: dict) -> float:
    return max(0.0, (now() - datetime.fromisoformat(i["published"])).total_seconds() / 3600)
