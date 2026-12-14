from __future__ import annotations

import logging
import threading
import time
import traceback
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import config
import runtime_setup

log = logging.getLogger(__name__)

STAGES = [
    {"id": "analysis", "label": "ANALYSIS / BPM + KEY"},
    {"id": "planning", "label": "CAMELOT SORT / PLAN"},
    {"id": "separation", "label": "DEMUCS / STEMS"},
    {"id": "transcription", "label": "BASIC PITCH / MIDI"},
    {"id": "rendering", "label": "TRANSITION RENDER"},
    {"id": "finalizing", "label": "MASTER / EXPORT"},
]


def _utcnow() -> str:
    return datetime.now(timezone.utc).isoformat()


@dataclass
class MixJob:
    id: str
    title: str
    input_names: list[str]
    input_paths: list[Path]
    status: str = "queued"  # queued | running | done | error
    stage: str = "queued"
    stage_label: str = "QUEUED"
    progress: float = 0.0
    message: str = "Waiting for worker"
    error: str | None = None
    created_at: str = field(default_factory=_utcnow)
    started_at: str | None = None
    finished_at: str | None = None
    updated_at: str = field(default_factory=_utcnow)
    result: dict | None = None
    logs: deque = field(default_factory=lambda: deque(maxlen=400))
    lock: threading.Lock = field(default_factory=threading.Lock)

    def add_log(self, message: str, level: str = "info") -> None:
        with self.lock:
            self.logs.append(
                {
                    "time": _utcnow(),
                    "level": level,
                    "message": str(message)[:2000],
                }
            )
            self.updated_at = _utcnow()

    def update(self, stage: str, progress: float, message: str) -> None:
        with self.lock:
            now = _utcnow()
            self.stage = stage
            self.stage_label = dict((s["id"], s["label"]) for s in STAGES).get(stage, stage.upper())
            self.progress = float(max(self.progress, min(1.0, progress)))
            self.message = str(message)[:500]
            self.updated_at = now
            self.logs.append(
                {
                    "time": now,
                    "level": "info",
                    "message": str(message)[:2000],
                }
            )

    def mark_done(self, result: dict) -> None:
        with self.lock:
            self.status = "done"
            self.stage = "done"
            self.stage_label = "COMPLETE"
            self.progress = 1.0
            self.message = "Mix ready"
            self.result = _public_result(result)
            self.updated_at = _utcnow()
            self.finished_at = self.updated_at
            self.logs.append({"time": self.updated_at, "level": "success", "message": self.message})

    def mark_error(self, message: str, detail: str | None = None) -> None:
        with self.lock:
            self.status = "error"
            self.stage = "error"
            self.stage_label = "ERROR"
            self.message = message[:500]
            self.error = message
            self.updated_at = _utcnow()
            self.finished_at = self.updated_at
            self.logs.append({"time": self.updated_at, "level": "error", "message": message[:2000]})
            if detail:
                self.logs.append({"time": self.updated_at, "level": "trace", "message": detail[-8000:]})

    def public(self) -> dict:
        with self.lock:
            return {
                "mix_id": self.id,
                "title": self.title,
                "status": self.status,
                "stage": self.stage,
                "stage_label": self.stage_label,
                "progress": round(float(self.progress), 4),
                "message": self.message,
                "error": self.error,
                "created_at": self.created_at,
                "started_at": self.started_at,
                "finished_at": self.finished_at,
                "updated_at": self.updated_at,
                "input_names": list(self.input_names),
                "logs": list(self.logs)[-160:],
                "result": self.result,
                "stages": STAGES,
            }


def _public_result(result: dict) -> dict:
    out = {}
    for key, value in result.items():
        if key.endswith("_path"):
            continue
        if key == "capabilities":
            out[key] = value
        else:
            out[key] = value
    return out


class JobManager:
    def __init__(self) -> None:
        self.jobs: dict[str, MixJob] = {}
        self.lock = threading.Lock()
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="ai-dj")

    def create(self, mix_id: str, title: str, paths: list[Path], names: list[str]) -> MixJob:
        job = MixJob(id=mix_id, title=title, input_names=names, input_paths=paths)
        with self.lock:
            self.jobs[mix_id] = job
        self.executor.submit(self._run, job)
        return job

    def get(self, mix_id: str) -> MixJob | None:
        with self.lock:
            return self.jobs.get(mix_id)

    def list(self) -> list[dict]:
        with self.lock:
            jobs = sorted(self.jobs.values(), key=lambda j: j.created_at, reverse=True)
        return [job.public() for job in jobs]

    def _run(self, job: MixJob) -> None:
        # Import heavy libraries only in the worker thread so the API starts fast.
        with job.lock:
            job.status = "running"
            job.started_at = _utcnow()
            job.updated_at = job.started_at
        job.add_log(f"Worker picked up {job.id}")
        try:
            import ai_dj_engine

            def report(stage: str, progress: float, message: str) -> None:
                job.update(stage, progress, message)

            result = ai_dj_engine.process_mix(
                job.id,
                job.input_paths,
                report=report,
                title=job.title,
            )
            job.mark_done(result)
        except Exception as exc:
            log.exception("Mix job failed: %s", job.id)
            job.mark_error(f"{type(exc).__name__}: {exc}", traceback.format_exc())
        finally:
            # Keep source uploads for debugging but remove any loose temp check-in.
            pass


manager = JobManager()
