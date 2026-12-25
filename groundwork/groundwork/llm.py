"""One small client for Ollama, OpenAI, Gemini and Anthropic.

All four expose an OpenAI-style chat endpoint, so no provider SDK is needed.
Model names are never hardcoded: they come from the provider's live list or LAB_MODEL.
"""
from __future__ import annotations

import json
import os
import re

import httpx


class LLMError(RuntimeError):
    """Raised with a message that is safe and useful to show to the user."""


PROVIDERS = {
    "ollama": ("", None),
    "openai": ("https://api.openai.com/v1", "OPENAI_API_KEY"),
    "gemini": ("https://generativelanguage.googleapis.com/v1beta/openai", "GEMINI_API_KEY"),
    "anthropic": ("https://api.anthropic.com/v1", "ANTHROPIC_API_KEY"),
}


def available() -> list[str]:
    return [p for p, (_, key) in PROVIDERS.items() if key is None or os.environ.get(key)]


def default_provider() -> str:
    chosen = os.environ.get("LAB_PROVIDER", "").strip().lower()
    return chosen if chosen in PROVIDERS else "ollama"


def _endpoint(provider: str) -> tuple[str, dict]:
    if provider not in PROVIDERS:
        raise LLMError(f"Unknown provider: {provider}")
    base, key_name = PROVIDERS[provider]
    if provider == "ollama":
        host = os.environ.get("OLLAMA_HOST") or "http://127.0.0.1:11434"
        if "://" not in host:
            host = "http://" + host
        # Ollama's own server setting 0.0.0.0 is a listen address, not one to call.
        return host.rstrip("/").replace("0.0.0.0", "127.0.0.1") + "/v1", {}
    key = os.environ.get(key_name, "")
    if not key:
        raise LLMError(f"{key_name} is not set. Add it to .env and restart.")
    headers = {"Authorization": f"Bearer {key}"}
    if provider == "anthropic":
        headers |= {"x-api-key": key, "anthropic-version": "2023-06-01"}
    return base, headers


async def list_models(provider: str) -> list[str]:
    base, headers = _endpoint(provider)
    try:
        async with httpx.AsyncClient(timeout=8) as c:
            r = await c.get(f"{base}/models", headers=headers)
            r.raise_for_status()
            names = [m["id"].removeprefix("models/") for m in r.json().get("data") or []]
    except httpx.ConnectError as e:
        hint = "Start Ollama and try again." if provider == "ollama" else "Check your connection."
        raise LLMError(f"Can't reach {provider}. {hint}") from e
    except (httpx.HTTPError, ValueError, KeyError) as e:
        raise LLMError(f"{provider} did not return a model list ({type(e).__name__}).") from e
    skip = ("embed", "whisper", "tts", "image", "dall-e", "moderation", "audio", "realtime", "veo", "transcribe")
    return sorted(n for n in names if not any(s in n.lower() for s in skip))


async def chat(system: str, user: str, provider: str = "", model: str = "") -> str:
    provider = provider or default_provider()
    base, headers = _endpoint(provider)
    model = model or os.environ.get("LAB_MODEL", "")
    if not model:
        names = await list_models(provider)
        if provider != "ollama" or not names:
            raise LLMError("Choose a model at the top of the page." if names else
                           "No models are installed. Run: ollama pull <model>")
        model = names[0]
    body = {"model": model, "messages": [{"role": "system", "content": system},
                                         {"role": "user", "content": user}]}
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(300, connect=8)) as c:
            r = await c.post(f"{base}/chat/completions", headers=headers, json=body)
            r.raise_for_status()
            text = r.json()["choices"][0]["message"]["content"]
    except httpx.ConnectError as e:
        raise LLMError(f"Can't reach {provider}. Is it running?") from e
    except httpx.TimeoutException as e:
        raise LLMError(f"{model} took longer than 5 minutes. Try a smaller model.") from e
    except httpx.HTTPStatusError as e:
        raise LLMError(f"{provider} refused the request (HTTP {e.response.status_code}).") from e
    except (httpx.HTTPError, ValueError, KeyError, IndexError) as e:
        raise LLMError(f"{provider} sent an unexpected answer ({type(e).__name__}).") from e
    if not text:
        raise LLMError(f"{model} returned an empty answer.")
    return re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()


def parse_json(text: str):
    """First JSON object in a reply, ignoring prose and code fences around it."""
    decoder = json.JSONDecoder()
    for m in re.finditer(r"\{", text):
        try:
            return decoder.raw_decode(text[m.start():])[0]
        except ValueError:
            continue
    raise LLMError("The model did not return valid JSON. Try again or use a larger model.")


async def chat_json(system: str, user: str, provider: str = "", model: str = "") -> dict:
    return parse_json(await chat(system + "\nReply with one JSON object and nothing else.", user, provider, model))
