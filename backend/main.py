from __future__ import annotations

import asyncio
import json
import logging
import re
import shutil
import threading
import time
import uuid
from contextlib import asynccontextmanager, suppress
from pathlib import Path
from typing import AsyncGenerator

import runtime_setup

runtime_setup.configure_runtime()

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

import audio_utils
import archive
import config
import cue
import jobs
import metadata as audio_metadata
import party
import separation
import spotify_import
import telegram_bot

log = logging.getLogger(__name__)
MIX_ID_RE = re.compile(r"^[a-f0-9]{12}$")
COVER_RE = re.compile(r"^[a-f0-9]{24}\.(?:jpg|png|webp|gif)$")
STEM_DIR_RE = re.compile(r"^[a-f0-9]{64}-[A-Za-z0-9_.-]+$")
STEM_FILE_RE = re.compile(r"^[a-z]+\.wav$")


def _warm_analysis() -> None:
    try:
        t = time.time()
        import numpy as np

        import analysis  # noqa: F401  (loads librosa/numba caches)
        import librosa

        sr = config.ANALYSIS_SR
        y = np.zeros(sr * 2, dtype=np.float32)
        # a tiny percussive click train gives the beat tracker real work
        for i in range(4):
            a = int(i * 0.5 * sr)
            b = min(len(y), a + int(0.05 * sr))
            if b > a:
                y[a:b] = np.hanning(b - a).astype(np.float32)
        librosa.beat.beat_track(y=y, sr=sr, units="frames", trim=False)
        librosa.feature.chroma_stft(y=y, sr=sr, n_fft=2048, hop_length=1024)
        log.info("Analysis warm-up complete in %.1fs", time.time() - t)
    except Exception as exc:
        log.warning("Analysis warm-up skipped: %s", exc)


async def _party_cleanup_loop() -> None:
    while True:
        try:
            await asyncio.to_thread(party.manager.cleanup_party_assets)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("Party cleanup task failed")
        await asyncio.sleep(config.PARTY_CLEANUP_INTERVAL)


@asynccontextmanager
async def lifespan(app: FastAPI):
    runtime_setup.configure_runtime()
    log.info("Twilight DJ backend starting")
    threading.Thread(target=_warm_analysis, name="analysis-warmup", daemon=True).start()
    telegram_bot.service.start_if_configured()
    cleanup_task = asyncio.create_task(_party_cleanup_loop(), name="party-asset-gc")
    try:
        yield
    finally:
        log.info("Twilight DJ backend stopping")
        cleanup_task.cancel()
        with suppress(asyncio.CancelledError):
            await cleanup_task
        telegram_bot.service.shutdown()
        jobs.manager.executor.shutdown(wait=False, cancel_futures=False)
        party.manager.shutdown()


app = FastAPI(
    title="Twilight DJ Backend",
    version="3.0.0",
    description="Streaming party DJ queue, segment-level Demucs, live transitions, Spotify import and full-mix rendering.",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ORIGINS,
    allow_origin_regex=r"https?://(localhost|127\.0\.0\.1)(:\d+)?",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Content-Length", "Content-Range", "Accept-Ranges"],
)

_capabilities_cache: dict | None = None


def _capabilities(force: bool = False) -> dict:
    global _capabilities_cache
    if _capabilities_cache is None or force:
        _capabilities_cache = runtime_setup.lifecycle_capabilities()
    return _capabilities_cache


def _check_id(mix_id: str) -> str:
    if not MIX_ID_RE.match(mix_id):
        raise HTTPException(status_code=400, detail="Invalid mix id")
    return mix_id


def _job_or_404(mix_id: str) -> jobs.MixJob:
    _check_id(mix_id)
    job = jobs.manager.get(mix_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Mix not found")
    return job


def _file_urls(mix_id: str) -> dict:
    return {
        "status_url": f"/api/mix/{mix_id}/status",
        "events_url": f"/api/mix/{mix_id}/events",
        "timeline_url": f"/api/mix/{mix_id}/timeline",
        "audio_url": f"/api/mix/{mix_id}/audio?format=wav",
        "mp3_url": f"/api/mix/{mix_id}/audio?format=mp3",
        "cue_url": f"/api/mix/{mix_id}/cue",
        "archive_url": f"/api/archive/{mix_id}",
    }


@app.get("/api")
async def api_root():
    return {
        "name": "Twilight DJ Backend",
        "version": app.version,
        "docs": "/docs",
        "health": "/api/health",
        "config": "/api/config",
    }


@app.get("/api/health")
async def health():
    caps = _capabilities()
    running = [j for j in jobs.manager.list() if j["status"] in ("queued", "running")]
    return {
        "status": "ok",
        "time": time.time(),
        "capabilities": caps,
        "active_jobs": running[:10],
        "jobs_count": len(jobs.manager.jobs),
    }


@app.get("/api/config")
async def get_config():
    return {
        "stages": jobs.STAGES,
        "allowed_extensions": sorted(config.ALLOWED_EXTENSIONS),
        "max_upload_mb": config.MAX_UPLOAD_MB,
        "max_tracks": config.MAX_TRACKS,
        "max_party_tracks": config.MAX_PARTY_TRACKS,
        "transition_bars": config.TRANSITION_BARS,
        "tempo_return_bars": config.TEMPO_RETURN_BARS,
        "sample_rate": config.SAMPLE_RATE,
        "capabilities": _capabilities(),
        "cors_origins": config.CORS_ORIGINS,
        "telegram": telegram_bot.service.status(),
    }


@app.get("/api/telegram/status")
async def telegram_status():
    return telegram_bot.service.status()


@app.post("/api/telegram/config")
async def telegram_config(
    token: str | None = Form(default=None),
    enabled: bool | None = Form(default=None),
):
    status = await asyncio.to_thread(telegram_bot.service.configure, token, enabled)
    return status


@app.get("/api/telegram/qr")
async def telegram_qr():
    username = telegram_bot.service.username
    if not username or not telegram_bot.service.running:
        raise HTTPException(status_code=503, detail="Telegram bot is not online yet")
    try:
        import io
        import qrcode
        import qrcode.image.svg

        image = qrcode.make(
            f"https://t.me/{username}",
            image_factory=qrcode.image.svg.SvgPathImage,
            border=2,
        )
        buffer = io.BytesIO()
        image.save(buffer)
        return Response(
            content=buffer.getvalue(),
            media_type="image/svg+xml",
            headers={"Cache-Control": "no-store"},
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"QR generation failed: {exc}") from exc


@app.get("/api/covers/{filename}")
async def cover_file(filename: str):
    if not COVER_RE.match(filename):
        raise HTTPException(status_code=400, detail="Invalid cover filename")
    path = config.COVERS_DIR / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail="Cover not found")
    media = {
        ".jpg": "image/jpeg",
        ".png": "image/png",
        ".webp": "image/webp",
        ".gif": "image/gif",
    }.get(path.suffix.lower(), "application/octet-stream")
    return FileResponse(str(path), media_type=media, headers={"Cache-Control": "public, max-age=86400"})


async def _save_upload(upload: UploadFile, destination: Path) -> int:
    destination.parent.mkdir(parents=True, exist_ok=True)
    size = 0
    with open(destination, "wb") as fh:
        while True:
            chunk = await upload.read(1024 * 1024)
            if not chunk:
                break
            size += len(chunk)
            if size > config.MAX_ON_DISK_BYTES:
                raise HTTPException(status_code=413, detail=f"Upload exceeds {config.MAX_UPLOAD_MB} MB")
            fh.write(chunk)
    await upload.close()
    return size


@app.post("/api/inspect")
async def inspect_audio(file: UploadFile = File(...)):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in config.ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"Unsupported format: {suffix or 'unknown'}")
    temp = config.TMP_DIR / f"inspect-{uuid.uuid4().hex}{suffix}"
    try:
        size = await _save_upload(file, temp)
        if size <= 0:
            raise HTTPException(status_code=400, detail="Empty file")
        info = audio_metadata.extract_metadata(temp)
        original = Path(file.filename or temp.name).name
        info["filename"] = original
        if not info.get("tag_title"):
            info["title"] = audio_utils.display_title(original)
        if not info.get("tag_artist"):
            stem = re.sub(r"[_]+", " ", Path(original).stem)
            info["artist"] = stem.split(" - ", 1)[0].strip() if " - " in stem else "LOCAL FILE"
        return info
    finally:
        temp.unlink(missing_ok=True)


def _party_or_404(party_id: str) -> party.PartySession:
    if not MIX_ID_RE.match(party_id):
        raise HTTPException(status_code=400, detail="Invalid party id")
    session = party.manager.get(party_id)
    if session is None:
        raise HTTPException(status_code=404, detail="Party session not found")
    return session


def _party_track(session: party.PartySession, index: int) -> party.PartyTrack:
    if index < 0 or index >= len(session.tracks):
        raise HTTPException(status_code=404, detail="Party track not found")
    return session.tracks[index]


@app.post("/api/party/session", status_code=202)
async def create_party_session(
    files: list[UploadFile] = File(...),
    title: str | None = Form(default=None),
):
    if not files:
        raise HTTPException(status_code=400, detail="Upload at least one audio file")
    if len(files) > config.MAX_PARTY_TRACKS:
        raise HTTPException(status_code=400, detail=f"Maximum {config.MAX_PARTY_TRACKS} tracks per party queue")
    session_id = party.manager.new_id()
    session_dir = config.PARTY_DIR / session_id
    tracks: list[party.PartyTrack] = []
    try:
        for index, upload in enumerate(files):
            suffix = Path(upload.filename or "").suffix.lower()
            if suffix not in config.ALLOWED_EXTENSIONS:
                raise HTTPException(status_code=400, detail=f"Unsupported format: {suffix or 'unknown'}")
            slot = session_dir / "tracks" / f"{index:02d}"
            slot.mkdir(parents=True, exist_ok=True)
            safe = audio_utils.sanitize_filename(upload.filename or f"track-{index + 1}{suffix}")
            destination = slot / safe
            size = await _save_upload(upload, destination)
            if size <= 0:
                raise HTTPException(status_code=400, detail=f"Empty file: {upload.filename}")
            info = audio_metadata.extract_metadata(destination)
            original = upload.filename or safe
            display_title = info.get("tag_title") or audio_utils.display_title(original)
            if info.get("tag_artist"):
                artist = info["tag_artist"]
            else:
                stem = re.sub(r"[_]+", " ", Path(original).stem)
                artist = stem.split(" - ", 1)[0].strip() if " - " in stem else "LOCAL FILE"
            tracks.append(
                party.PartyTrack(
                    index=index,
                    title=display_title,
                    artist=artist,
                    album=info.get("album") or "",
                    cover_url=info.get("cover_url"),
                    source="local",
                    path=destination,
                    duration=float(info.get("duration") or 0.0),
                    audio_ready=True,
                    prepared=False,
                    status="queued",
                    progress=0.02,
                    message="Audio ready / queue analysis pending",
                )
            )
        effective_title = (title or "").strip()[:120] or f"TWILIGHT PARTY SET · {time.strftime('%d.%m.%Y %H:%M')}"
        session = party.manager.create(effective_title, tracks, source="local", session_id=session_id)
        return JSONResponse(session.public(), status_code=202)
    except HTTPException:
        shutil.rmtree(session_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(session_dir, ignore_errors=True)
        log.exception("Party session upload failed")
        raise HTTPException(status_code=500, detail=f"Party upload failed: {exc}") from exc


@app.post("/api/party/spotify", status_code=202)
async def create_spotify_party(
    url: str = Form(...),
    title: str | None = Form(default=None),
):
    try:
        rows = await asyncio.to_thread(spotify_import.resolve_tracks, url)
    except spotify_import.SpotifyConfigError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        log.exception("Spotify playlist import failed")
        raise HTTPException(status_code=502, detail=f"Spotify import failed: {exc}") from exc
    if not rows:
        raise HTTPException(status_code=400, detail="Spotify returned no playable tracks")
    if len(rows) > config.MAX_PARTY_TRACKS:
        rows = rows[: config.MAX_PARTY_TRACKS]
    session_id = party.manager.new_id()
    tracks = [
        party.PartyTrack(
            index=index,
            title=row["title"],
            artist=row["artist"],
            album=row.get("album") or "",
            cover_url=row.get("cover_url"),
            source="spotify",
            spotify_url=row.get("spotify_url"),
            duration=float(row.get("duration") or 0.0),
            audio_ready=False,
            prepared=False,
            status="queued",
            progress=0.0,
            message="Waiting for background download",
        )
        for index, row in enumerate(rows)
    ]
    effective_title = (title or "").strip()[:120] or f"TWILIGHT SPOTIFY SET · {time.strftime('%d.%m.%Y %H:%M')}"
    session = party.manager.create(effective_title, tracks, source="spotify", session_id=session_id)
    return JSONResponse(session.public(), status_code=202)


@app.get("/api/party")
async def party_sessions():
    sessions = []
    with party.manager.lock:
        for session in party.manager.sessions.values():
            sessions.append(session.public())
    sessions.sort(key=lambda row: row["created_at"], reverse=True)
    return {"sessions": sessions[:20]}


@app.get("/api/party/{party_id}")
async def party_status(party_id: str):
    return _party_or_404(party_id).public()


@app.post("/api/party/{party_id}/advance")
async def party_advance(party_id: str, target: int | None = None, uid: str | None = None):
    session = party.manager.advance(party_id, target, uid)
    if session is None:
        raise HTTPException(status_code=404, detail="Party session not found")
    return session.public()


@app.post("/api/party/{party_id}/moderation")
async def party_moderation(party_id: str, enabled: bool = Query(...)):
    session = _party_or_404(party_id)
    party.manager.set_crowd_lock(session, enabled)
    return session.public()


@app.post("/api/party/{party_id}/ear")
async def party_ear(
    party_id: str,
    mode: bool | None = None,
    mood: str | None = None,
    style: int | None = None,
    force_mashup: bool | None = None,
):
    session = _party_or_404(party_id)
    party.manager.set_ear(
        session,
        mode=mode,
        mood=mood,
        style=style,
        force_mashup=force_mashup,
    )
    return session.public()


@app.post("/api/party/{party_id}/requests/{request_id}/approve")
async def party_approve_request(party_id: str, request_id: str):
    session = _party_or_404(party_id)
    result = party.manager.approve_request(session, request_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Pending request not found")
    return session.public()


@app.post("/api/party/{party_id}/requests/{request_id}/reject")
async def party_reject_request(party_id: str, request_id: str):
    session = _party_or_404(party_id)
    result = party.manager.reject_request(session, request_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Pending request not found")
    return session.public()


@app.delete("/api/party/{party_id}")
async def party_delete(party_id: str):
    if not party.manager.remove(party_id):
        raise HTTPException(status_code=404, detail="Party session not found")
    return {"deleted": party_id}


@app.get("/api/party/{party_id}/track/{index}/audio")
async def party_track_audio(party_id: str, index: int):
    session = _party_or_404(party_id)
    track = _party_track(session, index)
    if track.path is None or not track.path.exists():
        raise HTTPException(status_code=404, detail="Track audio not ready")
    suffix = track.path.suffix.lower()
    media = {
        ".mp3": "audio/mpeg",
        ".m4a": "audio/mp4",
        ".aac": "audio/aac",
        ".flac": "audio/flac",
        ".ogg": "audio/ogg",
        ".wav": "audio/wav",
        ".aiff": "audio/aiff",
        ".aif": "audio/aiff",
        ".webm": "audio/webm",
    }.get(suffix, "application/octet-stream")
    return FileResponse(
        str(track.path),
        media_type=media,
        filename=cue.safe_audio_name(track.title, suffix),
        content_disposition_type="inline",
    )


@app.get("/api/party/{party_id}/segment/{index}/{kind}/{stem}.wav")
async def party_segment_audio(party_id: str, index: int, kind: str, stem: str):
    session = _party_or_404(party_id)
    track = _party_track(session, index)
    if kind not in ("drop", "outro") or stem not in party.STEM_NAMES:
        raise HTTPException(status_code=400, detail="Invalid segment path")
    segment = track.segments.get(kind)
    if not segment:
        raise HTTPException(status_code=404, detail="Segment not prepared")
    rel = (segment.get("stems") or {}).get(stem)
    if not rel:
        raise HTTPException(status_code=404, detail="Stem not prepared")
    base = Path(segment.get("_dir", "")).resolve()
    path = (base / rel).resolve()
    try:
        path.relative_to(base)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid segment path") from exc
    if not path.exists():
        raise HTTPException(status_code=404, detail="Stem file missing")
    return FileResponse(str(path), media_type="audio/wav", content_disposition_type="inline")


def _prepare_live_stems(path: Path, original_name: str | None = None) -> dict:
    info = audio_metadata.extract_metadata(path)
    display_name = Path(original_name or path.name).name
    title = info.get("title") if info.get("tag_title") else audio_utils.display_title(display_name)
    artist = info.get("artist") if info.get("tag_artist") else "LOCAL FILE"
    if not info.get("tag_artist") and " - " in Path(display_name).stem:
        artist = Path(display_name).stem.split(" - ", 1)[0].strip()
    manifest = separation.separate_stems(path)
    directory = separation.stem_cache_key(path)
    stems: dict[str, str] = {}
    for name, rel in (manifest.get("stems") or {}).items():
        candidate = directory / rel
        if candidate.exists():
            stems[str(name)] = f"/api/live/stems/{directory.name}/{candidate.name}"
    bpm = 124.0
    key = "—"
    camelot = "—"
    duration = info.get("duration") or 0.0
    try:
        import analysis

        analyzed = analysis.analyze_track(path, "live", filename=display_name)
        bpm = analyzed.bpm
        key = analyzed.key
        camelot = analyzed.camelot
        duration = analyzed.duration
        artist = analyzed.artist or artist
        title = analyzed.title or title
    except Exception as exc:
        log.warning("Live BPM analysis skipped: %s", exc)
    return {
        "title": title,
        "artist": artist,
        "duration": round(float(duration), 3),
        "bpm": round(float(bpm), 3),
        "key": key,
        "camelot": camelot,
        "sample_rate": manifest.get("sample_rate", config.SAMPLE_RATE),
        "device": manifest.get("device", "cpu"),
        "fallback": bool(manifest.get("fallback")),
        "stem_id": directory.name,
        "stems": stems,
        "cover_url": info.get("cover_url"),
    }


@app.post("/api/live/stems")
async def live_stems(
    file: UploadFile = File(...),
    filename: str | None = Form(default=None),
):
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in config.ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=400, detail=f"Unsupported format: {suffix or 'unknown'}")
    original_name = filename or file.filename
    uploads = config.LIVE_DIR / "uploads"
    temp = uploads / f"upload-{uuid.uuid4().hex}{suffix}"
    try:
        size = await _save_upload(file, temp)
        if size <= 0:
            raise HTTPException(status_code=400, detail="Empty file")
        digest = audio_utils.file_sha256(temp)
        stable = uploads / f"{digest}{suffix}"
        if not stable.exists():
            temp.replace(stable)
        else:
            temp.unlink(missing_ok=True)
        return await asyncio.to_thread(_prepare_live_stems, stable, original_name)
    except HTTPException:
        raise
    except Exception as exc:
        log.exception("Live stem preparation failed")
        raise HTTPException(status_code=500, detail=f"Stem preparation failed: {exc}") from exc
    finally:
        temp.unlink(missing_ok=True)


@app.get("/api/live/stems/{stem_id}/{filename}")
async def live_stem_file(stem_id: str, filename: str):
    if not STEM_DIR_RE.match(stem_id) or not STEM_FILE_RE.match(filename):
        raise HTTPException(status_code=400, detail="Invalid stem path")
    path = (config.STEM_CACHE_DIR / stem_id / filename).resolve()
    try:
        path.relative_to((config.STEM_CACHE_DIR / stem_id).resolve())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid stem path") from exc
    if not path.exists():
        raise HTTPException(status_code=404, detail="Stem not found")
    return FileResponse(str(path), media_type="audio/wav", content_disposition_type="inline")


@app.get("/api/mix/{mix_id}/cue")
async def mix_cue(mix_id: str):
    job = _job_or_404(mix_id)
    if job.status != "done":
        raise HTTPException(status_code=409, detail=f"Mix is {job.status}; cue not ready")
    mix_dir = config.MIX_DIR / mix_id
    path = mix_dir / "mix.cue"
    if not path.exists():
        timeline_path = mix_dir / "timeline.json"
        if not timeline_path.exists():
            raise HTTPException(status_code=404, detail="Timeline not found")
        timeline = json.loads(timeline_path.read_text(encoding="utf-8"))
        cue.write_cue(path, timeline, cue.safe_audio_name(job.title))
    return FileResponse(
        str(path),
        media_type="text/plain; charset=utf-8",
        filename=cue.safe_audio_name(job.title, ".cue"),
        content_disposition_type="inline",
    )


def _archive_item_or_404(mix_id: str) -> dict:
    item = archive.get_export(mix_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Archive item not found")
    return archive.public(item)


@app.get("/api/archive")
async def archive_list(limit: int = Query(default=30, ge=1, le=100)):
    items = [archive.public(item) for item in archive.list_exports()[:limit]]
    return {"items": items, "count": len(items), "directory": str(config.EXPORTS_DIR)}


@app.get("/api/archive/{mix_id}")
async def archive_item(mix_id: str):
    return _archive_item_or_404(mix_id)


@app.post("/api/archive/{mix_id}")
async def archive_import(mix_id: str):
    job = _job_or_404(mix_id)
    if job.status != "done":
        raise HTTPException(status_code=409, detail=f"Mix is {job.status}; archive not ready")
    mix_dir = config.MIX_DIR / mix_id
    timeline_path = mix_dir / "timeline.json"
    if not timeline_path.exists():
        raise HTTPException(status_code=404, detail="Timeline not found")
    timeline = json.loads(timeline_path.read_text(encoding="utf-8"))
    cue_path = mix_dir / "mix.cue"
    if not cue_path.exists():
        cue.write_cue(cue_path, timeline, cue.safe_audio_name(job.title))
    item = archive.save_export(mix_id, job.title, mix_dir, timeline)
    return archive.public(item)


@app.get("/api/archive/{mix_id}/audio")
async def archive_audio(
    mix_id: str,
    format: str = Query(default="wav", pattern="^(wav|mp3)$"),
):
    item = archive.get_export(mix_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Archive item not found")
    filename = "audio.wav" if format == "wav" else "audio.mp3"
    path = archive.archive_dir(mix_id) / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"{format.upper()} audio not available")
    media = "audio/wav" if format == "wav" else "audio/mpeg"
    title = str(item.get("title") or mix_id)
    return FileResponse(
        str(path),
        media_type=media,
        filename=cue.safe_audio_name(title, f".{format}"),
        content_disposition_type="inline",
    )


@app.get("/api/archive/{mix_id}/timeline")
async def archive_timeline(mix_id: str):
    item = archive.get_export(mix_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Archive item not found")
    path = archive.archive_dir(mix_id) / "timeline.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Timeline not found")
    return JSONResponse(json.loads(path.read_text(encoding="utf-8")))


@app.get("/api/archive/{mix_id}/cue")
async def archive_cue(mix_id: str):
    item = archive.get_export(mix_id)
    if item is None:
        raise HTTPException(status_code=404, detail="Archive item not found")
    path = archive.archive_dir(mix_id) / "mix.cue"
    if not path.exists():
        raise HTTPException(status_code=404, detail="CUE not found")
    title = str(item.get("title") or mix_id)
    return FileResponse(
        str(path),
        media_type="text/plain; charset=utf-8",
        filename=cue.safe_audio_name(title, ".cue"),
        content_disposition_type="inline",
    )


@app.delete("/api/archive/{mix_id}")
async def archive_delete(mix_id: str):
    if not archive.remove_export(mix_id):
        raise HTTPException(status_code=404, detail="Archive item not found")
    return {"deleted": mix_id}


@app.post("/api/mix", status_code=202)
async def create_mix(
    files: list[UploadFile] = File(...),
    title: str | None = Form(default=None),
):
    _capabilities()
    if not files:
        raise HTTPException(status_code=400, detail="Upload at least one audio file")
    if len(files) > config.MAX_TRACKS:
        raise HTTPException(status_code=400, detail=f"Maximum {config.MAX_TRACKS} tracks per mix")
    for upload in files:
        suffix = Path(upload.filename or "").suffix.lower()
        if suffix and suffix not in config.ALLOWED_EXTENSIONS:
            raise HTTPException(status_code=400, detail=f"Unsupported format: {suffix}")
        if not suffix:
            raise HTTPException(status_code=400, detail="Every file needs an audio extension")

    mix_id = uuid.uuid4().hex[:12]
    mix_dir = config.MIX_DIR / mix_id
    upload_dir = mix_dir / "inputs"
    upload_dir.mkdir(parents=True, exist_ok=True)
    paths: list[Path] = []
    names: list[str] = []
    total = 0
    try:
        for index, upload in enumerate(files):
            safe = audio_utils.sanitize_filename(upload.filename or f"track-{index+1}.wav")
            slot = upload_dir / f"{index+1:02d}"
            slot.mkdir(parents=True, exist_ok=True)
            dest = slot / safe
            size = 0
            with open(dest, "wb") as fh:
                while True:
                    chunk = await upload.read(1024 * 1024)
                    if not chunk:
                        break
                    size += len(chunk)
                    total += len(chunk)
                    if size > config.MAX_ON_DISK_BYTES or total > config.MAX_ON_DISK_BYTES:
                        raise HTTPException(
                            status_code=413,
                            detail=f"Upload exceeds {config.MAX_UPLOAD_MB} MB",
                        )
                    fh.write(chunk)
            await upload.close()
            if size <= 0:
                raise HTTPException(status_code=400, detail=f"Empty file: {upload.filename}")
            paths.append(dest)
            names.append(safe)
        effective_title = (title or "").strip()[:120] or f"TWILIGHT DJ SET · {time.strftime('%d.%m.%Y %H:%M')}"
        job = jobs.manager.create(mix_id, effective_title, paths, names)
        payload = job.public()
        payload.update(_file_urls(mix_id))
        return payload
    except HTTPException:
        shutil.rmtree(mix_dir, ignore_errors=True)
        raise
    except Exception as exc:
        shutil.rmtree(mix_dir, ignore_errors=True)
        log.exception("Upload failed")
        raise HTTPException(status_code=500, detail=f"Upload failed: {exc}") from exc


@app.get("/api/mix/{mix_id}/status")
async def mix_status(mix_id: str):
    job = _job_or_404(mix_id)
    payload = job.public()
    payload.update(_file_urls(mix_id))
    return JSONResponse(payload)


@app.get("/api/mix/{mix_id}")
async def mix_summary(mix_id: str):
    job = _job_or_404(mix_id)
    payload = job.public()
    payload.update(_file_urls(mix_id))
    return payload


@app.get("/api/mix/{mix_id}/events")
async def mix_events(mix_id: str, request: Request):
    job = _job_or_404(mix_id)

    async def stream() -> AsyncGenerator[str, None]:
        last_update = None
        heartbeat = 0
        while True:
            if await request.is_disconnected():
                break
            payload = job.public()
            signature = (payload["updated_at"], payload["status"])
            if signature != last_update:
                last_update = signature
                yield f"event: status\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
                heartbeat = 0
            else:
                heartbeat += 1
                if heartbeat >= 12:
                    heartbeat = 0
                    yield ": keep-alive\n\n"
            if payload["status"] in ("done", "error"):
                yield "event: closed\ndata: {}\n\n"
                break
            await asyncio.sleep(0.6)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache, no-transform",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/mix/{mix_id}/timeline")
async def mix_timeline(mix_id: str):
    _check_id(mix_id)
    job = jobs.manager.get(mix_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Mix not found")
    if job.status != "done":
        raise HTTPException(status_code=409, detail=f"Mix is {job.status}; timeline not ready")
    path = config.MIX_DIR / mix_id / "timeline.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Timeline not found")
    return JSONResponse(json.loads(path.read_text(encoding="utf-8")))


@app.get("/api/mix/{mix_id}/audio")
async def mix_audio(
    mix_id: str,
    format: str = Query(default="wav", pattern="^(wav|mp3)$"),
):
    _check_id(mix_id)
    job = jobs.manager.get(mix_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Mix not found")
    if job.status != "done":
        raise HTTPException(status_code=409, detail=f"Mix is {job.status}; audio not ready")
    filename = "mix.wav" if format == "wav" else "mix.mp3"
    path = config.MIX_DIR / mix_id / filename
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"{format.upper()} audio not available")
    media = "audio/wav" if format == "wav" else "audio/mpeg"
    return FileResponse(
        path=str(path),
        media_type=media,
        filename=cue.safe_audio_name(job.title, f".{format}"),
        content_disposition_type="inline",
    )


@app.get("/api/mixes")
async def mixes(limit: int = Query(default=20, ge=1, le=100)):
    return {"jobs": jobs.manager.list()[:limit]}


@app.delete("/api/mix/{mix_id}")
async def delete_mix(mix_id: str):
    _check_id(mix_id)
    job = jobs.manager.get(mix_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Mix not found")
    with jobs.manager.lock:
        jobs.manager.jobs.pop(mix_id, None)
    shutil.rmtree(config.MIX_DIR / mix_id, ignore_errors=True)
    return {"deleted": mix_id}


# Production desktop / single-port mode: serve the Vite build from FastAPI.
# The catch-all is registered after every API route, so /api/* stays untouched.
FRONTEND_INDEX = config.FRONTEND_DIST / "index.html"
if (config.FRONTEND_DIST / "assets").is_dir():
    app.mount(
        "/assets",
        StaticFiles(directory=str(config.FRONTEND_DIST / "assets")),
        name="frontend-assets",
    )


def _frontend_index() -> FileResponse:
    if not FRONTEND_INDEX.is_file():
        raise HTTPException(
            status_code=503,
            detail="Frontend build not found. Run `npm run build` in the project root.",
        )
    return FileResponse(
        str(FRONTEND_INDEX),
        media_type="text/html",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/", include_in_schema=False)
async def frontend_root() -> FileResponse:
    return _frontend_index()


@app.get("/{full_path:path}", include_in_schema=False)
async def frontend_spa(full_path: str):
    if full_path == "api" or full_path.startswith("api/"):
        raise HTTPException(status_code=404, detail="API endpoint not found")
    candidate = (config.FRONTEND_DIST / full_path).resolve()
    try:
        candidate.relative_to(config.FRONTEND_DIST)
    except ValueError:
        raise HTTPException(status_code=404, detail="Not found") from None
    if candidate.is_file():
        return FileResponse(str(candidate))
    if "." in Path(full_path).name:
        raise HTTPException(status_code=404, detail="Not found")
    return _frontend_index()


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="127.0.0.1", port=8001, reload=False)
