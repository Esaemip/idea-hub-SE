"""Compare Gemini and Groq latency without printing or persisting API keys.

Run from the repository root after setting user environment variables:
  python -m backend.benchmark_grouping_providers --input request.json --runs 5
"""
import argparse
import json
import math
import os
from pathlib import Path
import re
import statistics
import time

import httpx

from backend.analysis_service import _validate
from backend.grouping_strategies import _compact_request, _gemini, _groq


def safe_provider_code(response):
    """Return a short machine-readable code without exposing response text."""
    try:
        payload = response.json()
    except (TypeError, ValueError):
        return None
    error = payload.get("error", {}) if isinstance(payload, dict) else {}
    if not isinstance(error, dict):
        return None
    for key in ("status", "code", "type"):
        value = error.get(key)
        if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.-]{1,64}", value):
            return value
    return None


def safe_error_category(response):
    """Classify common provider errors without returning the provider's message."""
    message = response.text.lower()
    if "api key" in message and any(word in message for word in ("invalid", "not valid", "incorrect")):
        return "invalid_api_key"
    if "model" in message and any(word in message for word in ("decommission", "retired", "shutdown")):
        return "model_decommissioned"
    if "model" in message and any(word in message for word in ("not found", "does not exist", "not available")):
        return "model_unavailable"
    if "billing" in message or "payment" in message:
        return "billing_required"
    if "quota" in message or "rate limit" in message:
        return "quota_or_rate_limit"
    return "invalid_request"


def percentile(values, ratio):
    ordered = sorted(values)
    return ordered[max(0, math.ceil(len(ordered) * ratio) - 1)]


def benchmark(label, provider, key, request, runs):
    durations = []
    failures = []
    payload = _compact_request(request)
    for index in range(1, runs + 1):
        started = time.monotonic()
        try:
            result = provider(payload, key)
            _validate(result, request["board_id"], request["groups"], request["target_idea_ids"])
        except httpx.HTTPStatusError as exc:
            # Status codes are enough for diagnosis; never expose provider response bodies.
            failure = {
                "run": index,
                "error": type(exc).__name__,
                "http_status": exc.response.status_code,
            }
            provider_code = safe_provider_code(exc.response)
            if provider_code:
                failure["provider_code"] = provider_code
            failure["category"] = safe_error_category(exc.response)
            failures.append(failure)
        except Exception as exc:  # Output only the exception class; details may contain user data.
            failures.append({"run": index, "error": type(exc).__name__})
        else:
            durations.append(round((time.monotonic() - started) * 1000))
    summary = {"provider": label, "runs": runs, "successes": len(durations), "failures": failures}
    if durations:
        summary.update({
            "average_ms": round(statistics.mean(durations)),
            "p95_ms": percentile(durations, 0.95),
            "maximum_ms": max(durations),
        })
    return summary


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", required=True, help="P2 analyzer request JSON")
    parser.add_argument("--runs", type=int, default=5)
    args = parser.parse_args()
    if not 1 <= args.runs <= 20:
        parser.error("--runs must be between 1 and 20")
    request = json.loads(Path(args.input).read_text(encoding="utf-8"))
    results = []
    for label, variable, provider in (
        ("gemini", "GEMINI_API_KEY", _gemini),
        ("groq", "GROQ_API_KEY", _groq),
    ):
        key = os.environ.get(variable, "").strip()
        if not key:
            results.append({"provider": label, "skipped": f"{variable} is not configured"})
            continue
        results.append(benchmark(label, provider, key, request, args.runs))
    print(json.dumps(results, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
