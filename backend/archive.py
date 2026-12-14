from __future__ import annotations

import json
import logging
import re
import shutil
import time
from pathlib import Path
from typing import Any
from datetime import datetime, timezone

import config
import cue

log = logging.getLogger(__name__)

ID_RE = re.compile(r"^[a-f0-9]{12}$")
ARCHIVE_LIMIT = 30


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def archive_dir(mix_id: str) -> Path:
    if not ID_RE.match(mix_id):
        raise ValueError("Invalid archive id")
    return config.EXPORTS_DIR / mix_id


def save_export(mix_id: str, title: str, mix_dir: Path, metadata: dict) -> dict:
    """Copy the rendered mix into /exports and write its archive manifest."""
    destination = archive_dir(mix_id)
    destination.mkdir(parents=True, exist_ok=True)
    copies = {
        "mix.wav": "audio.wav",
        "mix.mp3": "audio.mp3",
        "timeline.json": "timeline.json",
        "mix.cue": "mix.cue",
    }
    files: dict[str, str] = {}
    for source_name, target_name in copies.items():
        source = mix_dir / source_name
        if not source.exists():
            continue
        target = destination / target_name
        if not target.exists() or target.stat().st_size != source.stat().st_size:
            shutil.copy2(source, target)
        files[target_name] = target_name

    cover_url = next(
        (track.get("cover_url") for track in metadata.get("tracks", []) if track.get("cover_url")),
        None,
    )
    # The archived audio is named after the mix title, so regenerate the CUE target.
    if "mix.cue" in files:
        try:
            cue.write_cue(destination / "mix.cue", metadata, cue.safe_audio_name(title))
        except Exception as exc:
            log.warning("Could not rewrite archived CUE: %s", exc)
    # Make the archived timeline self-contained: point every URL at archive routes.
    timeline_target = destination / "timeline.json"
    if timeline_target.exists():
        try:
            archived_timeline = json.loads(timeline_target.read_text(encoding="utf-8"))
            archived_timeline.update(
                {
                    "archived_at": _now(),
                    "audio_url": f"/api/archive/{mix_id}/audio?format=wav",
                    "mp3_url": f"/api/archive/{mix_id}/audio?format=mp3",
                    "timeline_url": f"/api/archive/{mix_id}/timeline",
                    "cue_url": f"/api/archive/{mix_id}/cue",
                    "archive_url": f"/api/archive/{mix_id}",
                }
            )
            timeline_target.write_text(
                json.dumps(archived_timeline, ensure_ascii=False),
                encoding="utf-8",
            )
        except Exception as exc:
            log.warning("Could not rewrite archived timeline URLs: %s", exc)
    item = {
        "id": mix_id,
        "title": title,
        "created_at": metadata.get("created_at") or _now(),
        "archived_at": _now(),
        "duration": round(float(metadata.get("duration") or 0.0), 3),
        "track_count": int(metadata.get("track_count") or 0),
        "note_count": int(metadata.get("note_count") or 0),
        "transition_count": int(metadata.get("transition_count") or 0),
        "master_bpm": round(float(metadata.get("master_bpm") or 0.0), 2),
        "cover_url": cover_url,
        "tracks": [
            {
                "title": track.get("title"),
                "artist": track.get("artist"),
                "deck": track.get("deck"),
                "bpm": track.get("bpm"),
                "camelot": track.get("camelot"),
                "mix_start": track.get("mix_start"),
            }
            for track in metadata.get("tracks", [])
        ],
        "files": files,
        "bytes": sum(
            (destination / name).stat().st_size
            for name in files
            if (destination / name).exists()
        ),
        "has_wav": "audio.wav" in files,
        "has_mp3": "audio.mp3" in files,
    }
    (destination / "archive.json").write_text(
        json.dumps(item, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    _prune()
    log.info("Archived mix %s in %s", mix_id, destination)
    return item


def _prune(limit: int = ARCHIVE_LIMIT) -> None:
    items = list_exports(refresh=True)
    if len(items) <= limit:
        return
    for item in items[limit:]:
        shutil.rmtree(archive_dir(item["id"]), ignore_errors=True)


def list_exports(refresh: bool = False) -> list[dict]:
    items: list[dict] = []
    if not config.EXPORTS_DIR.exists():
        return items
    for directory in config.EXPORTS_DIR.iterdir():
        if not directory.is_dir() or not ID_RE.match(directory.name):
            continue
        manifest = directory / "archive.json"
        if not manifest.exists():
            continue
        try:
            item = json.loads(manifest.read_text(encoding="utf-8"))
        except Exception:
            continue
        item.setdefault("id", directory.name)
        files = item.get("files") or {}
        item["has_wav"] = (directory / "audio.wav").exists()
        item["has_mp3"] = (directory / "audio.mp3").exists()
        item["has_cue"] = (directory / "mix.cue").exists()
        item["has_timeline"] = (directory / "timeline.json").exists()
        item["files"] = files
        items.append(item)
    items.sort(key=lambda row: str(row.get("archived_at") or row.get("created_at")), reverse=True)
    return items


def get_export(mix_id: str) -> dict | None:
    if not ID_RE.match(mix_id):
        return None
    manifest = archive_dir(mix_id) / "archive.json"
    if not manifest.exists():
        return None
    try:
        item = json.loads(manifest.read_text(encoding="utf-8"))
    except Exception:
        return None
    item["id"] = mix_id
    item["has_wav"] = (archive_dir(mix_id) / "audio.wav").exists()
    item["has_mp3"] = (archive_dir(mix_id) / "audio.mp3").exists()
    item["has_cue"] = (archive_dir(mix_id) / "mix.cue").exists()
    item["has_timeline"] = (archive_dir(mix_id) / "timeline.json").exists()
    return item


def public(item: dict) -> dict:
    mix_id = item["id"]
    base = f"/api/archive/{mix_id}"
    return {
        **item,
        "status_url": f"{base}",
        "audio_url": f"{base}/audio?format=wav" if item.get("has_wav") else None,
        "mp3_url": f"{base}/audio?format=mp3" if item.get("has_mp3") else None,
        "timeline_url": f"{base}/timeline" if item.get("has_timeline") else None,
        "cue_url": f"{base}/cue" if item.get("has_cue") else None,
    }


def remove_export(mix_id: str) -> bool:
    if not ID_RE.match(mix_id):
        return False
    directory = archive_dir(mix_id)
    if not directory.exists():
        return False
    shutil.rmtree(directory, ignore_errors=True)
    return True
