#!/usr/bin/env python3
"""End-to-end reproduction harness for the "Agent video generation fails" report.

What it does, in order, against a live AragonRouter:

  1. GET /api/v1/capabilities/ai_video/guide   (what the Agent reads first)
  2. POST /api/v1/media/videos/generations     N times, back to back, with a UTF-8 body file
  3. GET  /api/v1/media/jobs/<id>              once the job is created and then every few seconds
  4. writes every answer to a JSON trace, so a failure keeps its evidence

Every number it prints is also written to the trace file, so a failed run can be compared
against a green one without re-running the billable call.

Usage (from the repository root, with the key the user supplied):

    python docs/diagnoses/agent-video-submission-unknown/evidence/repro/repro.py \
        --key "$SR_KEY" --submits 3 --out trace.json

Only the standard library is used: the point is that anyone can run it.
"""
from __future__ import annotations

import argparse
import json
import time
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_BASE = "https://skillrouter.net"
HERE = Path(__file__).resolve().parent


def call(method: str, url: str, key: str, body: bytes | None, timeout: float) -> dict:
    """One HTTP call. Returns {status, seconds, json|text} and never raises on 4xx/5xx."""
    request = urllib.request.Request(url, data=body, method=method)
    request.add_header("Authorization", f"Bearer {key}")
    if body is not None:
        request.add_header("Content-Type", "application/json")
    started = time.monotonic()
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read()
            status = response.status
    except urllib.error.HTTPError as error:  # a refusal is an answer, not a crash
        raw = error.read()
        status = error.code
    except Exception as error:  # network-level failure: keep the reason
        return {"status": 0, "seconds": time.monotonic() - started, "error": repr(error)}
    seconds = time.monotonic() - started
    text = raw.decode("utf-8", "replace")
    try:
        return {"status": status, "seconds": round(seconds, 3), "json": json.loads(text)}
    except json.JSONDecodeError:
        return {"status": status, "seconds": round(seconds, 3), "text": text}


def describe_job(answer: dict) -> dict:
    """The small, comparable subset the diagnosis cares about.

    `body` keeps the verbatim answer (bounded) because a refusal carries its reason only in
    the body: a 429 that prints `too_many_inflight` and one that prints `upstream_rate_limited`
    are the same status and a different diagnosis.
    """
    job = (answer.get("json") or {}).get("data", {}).get("job") or {}
    error = job.get("error") or {}
    top = (answer.get("json") or {}).get("error") or {}
    return {
        "http": answer.get("status"),
        "seconds": answer.get("seconds"),
        "job": job.get("id"),
        "state": job.get("status"),
        "phase": job.get("phase"),
        "code": error.get("code") or top.get("code"),
        "message": error.get("message") or top.get("message"),
        "model": job.get("model"),
        "asset": (job.get("asset") or {}).get("url"),
        "body": answer.get("text", "")[:1200] or None,
    }


def poll(base: str, key: str, job_id: str, deadline_s: float, interval_s: float) -> list[dict]:
    """Poll one job until it leaves queued/running, or the deadline passes."""
    trace: list[dict] = []
    stop = time.monotonic() + deadline_s
    while time.monotonic() < stop:
        answer = call("GET", f"{base}/api/v1/media/jobs/{job_id}", key, None, 60)
        job = (answer.get("json") or {}).get("data", {}).get("job") or {}
        trace.append(
            {
                "at": round(time.time(), 3),
                "http": answer.get("status"),
                "seconds": answer.get("seconds"),
                "state": job.get("status"),
                "phase": job.get("phase"),
                "code": (job.get("error") or {}).get("code"),
                "asset": (job.get("asset") or {}).get("url"),
            }
        )
        print(f"    poll: {job.get('status'):9s} phase={job.get('phase')} code="
              f"{(job.get('error') or {}).get('code')}")
        if job.get("status") not in ("queued", "running"):
            return trace
        time.sleep(interval_s)
    return trace


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base", default=DEFAULT_BASE)
    parser.add_argument("--key", required=True)
    parser.add_argument("--submits", type=int, default=3)
    parser.add_argument("--body-file", default=str(HERE / "video_body.json"))
    parser.add_argument("--out", default=str(HERE / "trace.json"))
    parser.add_argument("--poll-deadline", type=float, default=300.0)
    parser.add_argument("--poll-interval", type=float, default=10.0)
    parser.add_argument("--skip-poll", action="store_true")
    args = parser.parse_args()

    body = Path(args.body_file).read_bytes()
    trace: dict = {"base": args.base, "bodyBytes": len(body), "submits": [], "startedAt": time.time()}

    guide = call("GET", f"{args.base}/api/v1/capabilities/ai_video/guide?lang=zh-CN", args.key, None, 30)
    trace["guide"] = {"http": guide.get("status"), "seconds": guide.get("seconds"),
                      "bytes": len(guide.get("text", ""))}
    print(f"guide: HTTP {guide.get('status')} in {guide.get('seconds')}s")

    jobs: list[str] = []
    for index in range(args.submits):
        answer = call("POST", f"{args.base}/api/v1/media/videos/generations", args.key, body, 90)
        summary = describe_job(answer)
        trace["submits"].append(summary)
        print(f"submit {index + 1}: HTTP {summary['http']} in {summary['seconds']}s "
              f"job={summary['job']} state={summary['state']} code={summary['code']}")
        if summary["job"]:
            jobs.append(summary["job"])
        # A body that cannot be parsed is itself evidence, keep it verbatim.
        if "json" not in answer and "text" in answer:
            summary["rawText"] = answer["text"][:2000]

    if not args.skip_poll:
        trace["polls"] = {}
        for job_id in jobs:
            state = next(s for s in trace["submits"] if s["job"] == job_id)["state"]
            if state not in ("queued", "running"):
                print(f"poll {job_id}: already terminal ({state})")
                continue
            print(f"poll {job_id}:")
            trace["polls"][job_id] = poll(args.base, args.key, job_id, args.poll_deadline,
                                          args.poll_interval)

    Path(args.out).write_text(json.dumps(trace, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"trace written to {args.out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
