"""Thin wrapper around the google-genai SDK.

Every call: temperature 0, JSON response validated against a Pydantic schema,
one retry with a correction prompt, 60 s timeout, friendly error message.
"""
from __future__ import annotations

import io
import logging
import os
import time
from typing import List, Optional, Type, TypeVar

from PIL import Image
from pydantic import BaseModel, ValidationError

log = logging.getLogger("packpilot.llm")
T = TypeVar("T", bound=BaseModel)

MAX_PROMPT_CHARS = 24_000
MAX_IMAGE_EDGE = 2000


class LLMError(Exception):
    """User-presentable failure."""


def demo_mode() -> bool:
    return os.getenv("DEMO_MODE", "false").strip().lower() in {"1", "true", "yes"}


DEFAULT_MODEL = "gemini-3-flash-preview"
CALL_BUDGET_S = 75  # stop moving to fallback models once a call has used this long
_dead_models: set = set()
_no_thinking_models: set = set()
last_model_used: Optional[str] = None


def thinking_level() -> Optional[str]:
    """'low' by default: ~6 s vs ~80 s per vision call on gemini-3-flash-preview. Set 'none' to omit."""
    v = os.getenv("GEMINI_THINKING_LEVEL", "low").strip().lower()
    return None if v in ("", "none", "off", "default") else v


def model_name() -> str:
    return os.getenv("GEMINI_MODEL", DEFAULT_MODEL).strip() or DEFAULT_MODEL


def models() -> List[str]:
    """Primary model first, then GEMINI_FALLBACK_MODELS (comma-separated), de-duplicated."""
    fallbacks = [m.strip() for m in os.getenv("GEMINI_FALLBACK_MODELS", "").split(",") if m.strip()]
    return list(dict.fromkeys([model_name(), *fallbacks]))


def available() -> bool:
    return bool(os.getenv("GEMINI_API_KEY", "").strip()) and not demo_mode()


def unavailable_reason() -> str:
    if demo_mode():
        return "DEMO_MODE is on, Gemini calls are disabled"
    return "GEMINI_API_KEY is not set"


_client = None


def _get_client():
    global _client
    if _client is None:
        from google import genai
        from google.genai import types

        _client = genai.Client(
            api_key=os.environ["GEMINI_API_KEY"].strip(),
            http_options=types.HttpOptions(timeout=60_000),
        )
    return _client


def downscale_png(png_bytes: bytes, max_edge: int = MAX_IMAGE_EDGE) -> bytes:
    img = Image.open(io.BytesIO(png_bytes))
    img.load()
    if max(img.size) > max_edge:
        scale = max_edge / max(img.size)
        img = img.resize((max(1, int(img.width * scale)), max(1, int(img.height * scale))), Image.LANCZOS)
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="PNG", optimize=True)
    return buf.getvalue()


def _permanent(e: Exception) -> bool:
    m = str(e)
    return any(s in m for s in ("NOT_FOUND", "PERMISSION_DENIED", "UNAUTHENTICATED", "API key not valid", "API_KEY_INVALID"))


def _overloaded(e: Optional[Exception]) -> bool:
    m = str(e or "")
    return "UNAVAILABLE" in m or " 503" in m or "overloaded" in m.lower()


def generate(prompt: str, schema: Type[T], images: Optional[List[bytes]] = None, purpose: str = "request",
             optional: bool = False) -> T:
    """Structured generation with one corrective retry. Raises LLMError.

    optional=True is for nice-to-have passes (AI review): primary model only, one try, 30 s timeout,
    so a slow or overloaded Gemini never holds up the brief."""
    if not available():
        raise LLMError(f"Gemini unavailable: {unavailable_reason()}")
    from google.genai import types

    if len(prompt) > MAX_PROMPT_CHARS:
        prompt = prompt[:MAX_PROMPT_CHARS] + "\n[...truncated]"
    parts = [types.Part.from_bytes(data=downscale_png(b), mime_type="image/png") for b in (images or [])]
    def config_for(model: str):
        kw = dict(temperature=0, response_mime_type="application/json", response_schema=schema)
        level = thinking_level()
        if level and model not in _no_thinking_models:
            kw["thinking_config"] = types.ThinkingConfig(thinking_level=level)
        if optional:
            kw["http_options"] = types.HttpOptions(timeout=30_000)
        return types.GenerateContentConfig(**kw)

    global last_model_used
    last_err: Exception | None = None
    tried: List[str] = []
    quota_hit = False
    started = time.monotonic()
    for model in models():
        if model in _dead_models:
            continue
        if tried and (optional or time.monotonic() - started > CALL_BUDGET_S):
            break  # keep the whole call bounded; rules take over
        tried.append(model)
        attempt_prompt = prompt
        for attempt in range(1 if optional else 2):
            try:
                resp = _get_client().models.generate_content(model=model, contents=[*parts, attempt_prompt], config=config_for(model))
                result = schema.model_validate_json(resp.text or "")
                last_model_used = model
                return result
            except ValidationError as e:  # same model, one corrective retry
                last_err = e
                attempt_prompt = (
                    prompt
                    + "\n\nYour previous answer did not match the required JSON schema. "
                    + f"Validation errors: {str(e)[:800]}\nReturn ONLY valid JSON matching the schema."
                )
            except Exception as e:  # network, auth, quota, overload, timeout
                last_err = e
                if "RESOURCE_EXHAUSTED" in str(e) or " 429" in str(e):
                    quota_hit = True
                log.warning("Gemini %s on %s failed (attempt %d): %s", purpose, model, attempt + 1, str(e)[:200])
                m = str(e)
                if "NOT_FOUND" in m:
                    _dead_models.add(model)  # retired for this key: skip it from now on
                if "INVALID_ARGUMENT" in m and "thinking" in m.lower() and model not in _no_thinking_models:
                    _no_thinking_models.add(model)  # model doesn't support thinking_level: retry without it
                    continue
                if _permanent(e) or _overloaded(e) or "DEADLINE_EXCEEDED" in m or "timed out" in m.lower():
                    break  # try the next model instead of hammering this one
        if last_err and ("API key" in str(last_err) or "UNAUTHENTICATED" in str(last_err) or "PERMISSION" in str(last_err)):
            break  # a bad key fails on every model
    msg = str(last_err) if last_err else "no usable model"
    if not tried:
        friendly = "none of the configured Gemini models are available for this key; update GEMINI_MODEL"
    elif quota_hit:
        friendly = "Gemini quota or rate limit reached for this API key"
    elif _overloaded(last_err):
        friendly = f"Gemini is overloaded right now (tried {', '.join(tried)})"
    elif "NOT_FOUND" in msg or " 404" in msg:
        friendly = f"Gemini model(s) {', '.join(tried)} are not available for this key; set GEMINI_MODEL to a current model"
    elif "API key" in msg or "PERMISSION" in msg.upper() or "UNAUTHENTICATED" in msg:
        friendly = "Gemini rejected the API key"
    elif "RESOURCE_EXHAUSTED" in msg or " 429" in msg:
        friendly = "Gemini quota or rate limit reached"
    elif "DEADLINE_EXCEEDED" in msg or "timeout" in msg.lower() or "timed out" in msg.lower():
        friendly = f"Gemini timed out after {30 if optional else 60} s"
    elif isinstance(last_err, ValidationError):
        friendly = "Gemini returned output that did not match the schema twice"
    else:
        friendly = f"Gemini call failed ({msg[:120]})"
    raise LLMError(f"{friendly} during {purpose}")
