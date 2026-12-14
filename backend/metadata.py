from __future__ import annotations

import base64
import hashlib
import io
import logging
import re
from pathlib import Path
from typing import Any

import config
import audio_utils

log = logging.getLogger(__name__)

_COVER_MAX_BYTES = 16 * 1024 * 1024
_IMAGE_EXTENSIONS = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
}
_TITLE_KEYS = ("title", "\xa9nam", "TIT2")
_ARTIST_KEYS = ("artist", "albumartist", "\xa9ART", "TPE1")
_ALBUM_KEYS = ("album", "\xa9alb", "TALB")


def _clean(value: Any) -> str | None:
    if value is None:
        return None
    if isinstance(value, (list, tuple)):
        if not value:
            return None
        value = value[0]
    if isinstance(value, bytes):
        try:
            value = value.decode("utf-8", errors="replace")
        except Exception:
            return None
    text = str(value).replace("\x00", " ").strip()
    text = re.sub(r"\s+", " ", text)
    return text or None


def _tag(tags: Any, keys: tuple[str, ...]) -> str | None:
    if tags is None:
        return None
    for key in keys:
        try:
            if key in tags:
                found = _clean(tags[key])
                if found:
                    return found
        except Exception:
            continue
        try:
            value = tags.get(key)
            found = _clean(value)
            if found:
                return found
        except Exception:
            continue
    return None


def _cover_extension(data: bytes, mime: str | None) -> str:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"\xff\xd8"):
        return ".jpg"
    if data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return ".webp"
    if data[:6] in (b"GIF87a", b"GIF89a"):
        return ".gif"
    mime = (mime or "").lower().split(";")[0].strip()
    return _IMAGE_EXTENSIONS.get(mime, ".jpg")


def _save_cover(data: bytes, mime: str | None) -> tuple[str, str] | None:
    if not data or len(data) > _COVER_MAX_BYTES:
        return None
    ext = _cover_extension(data, mime)
    digest = hashlib.sha256(data).hexdigest()[:24]
    filename = f"{digest}{ext}"
    destination = config.COVERS_DIR / filename
    if not destination.exists():
        try:
            destination.write_bytes(data)
        except Exception as exc:
            log.warning("Could not save cover %s: %s", filename, exc)
            return None
    return filename, f"/api/covers/{filename}"


def _extract_cover(audio: Any) -> tuple[bytes, str | None] | None:
    # FLAC / Ogg Vorbis picture blocks.
    pictures = getattr(audio, "pictures", None)
    if pictures:
        for picture in pictures:
            try:
                return bytes(picture.data), picture.mime
            except Exception:
                continue

    tags = getattr(audio, "tags", None)
    if tags is None:
        return None

    # MP3 / WAV / AIFF ID3 APIC frames.
    try:
        apics = tags.getall("APIC")
    except Exception:
        apics = None
    if apics:
        for apic in apics:
            try:
                return bytes(apic.data), apic.mime
            except Exception:
                continue

    # MP4 / M4A atoms.
    try:
        covers = tags.get("covr")
    except Exception:
        covers = None
    if covers:
        for cover in covers:
            try:
                mime = getattr(cover, "imageformat", None)
                mime = "image/png" if mime == 14 else "image/jpeg"
                return bytes(cover), mime
            except Exception:
                continue

    # Ogg METADATA_BLOCK_PICTURE.
    try:
        blocks = tags.get("metadata_block_picture")
    except Exception:
        blocks = None
    if blocks:
        from mutagen.flac import Picture

        for block in blocks:
            try:
                picture = Picture(base64.b64decode(block))
                return bytes(picture.data), picture.mime
            except Exception:
                continue
    return None


def extract_metadata(path: str | Path) -> dict[str, Any]:
    """Read tags and embedded artwork with mutagen.

    Returns display metadata plus a frontend ``cover_url`` when artwork exists.
    Falls back to a filename-derived title and ``LOCAL FILE`` artist.
    """
    path = Path(path)
    title: str | None = None
    artist: str | None = None
    album: str | None = None
    cover_url: str | None = None
    cover_file: str | None = None
    duration: float | None = None
    tag_format: str | None = None
    tag_title: str | None = None
    tag_artist: str | None = None
    try:
        from mutagen import File as MutagenFile

        audio = MutagenFile(path)
        if audio is not None:
            tag_format = type(audio).__name__.upper()
            info = getattr(audio, "info", None)
            if info is not None:
                try:
                    duration = float(info.length)
                except Exception:
                    duration = None
            tags = getattr(audio, "tags", None)
            title = _tag(tags, _TITLE_KEYS)
            artist = _tag(tags, _ARTIST_KEYS)
            album = _tag(tags, _ALBUM_KEYS)
            tag_title = title
            tag_artist = artist
            cover = _extract_cover(audio)
            if cover:
                saved = _save_cover(cover[0], cover[1])
                if saved:
                    cover_file, cover_url = saved
    except Exception as exc:
        log.info("Metadata extraction skipped for %s: %s", path.name, exc)

    filename = path.name
    if not title:
        title = audio_utils.display_title(filename)
    if not artist:
        stem = re.sub(r"[_]+", " ", Path(filename).stem)
        artist = stem.split(" - ", 1)[0].strip() if " - " in stem else "LOCAL FILE"
    return {
        "filename": filename,
        "title": (title or "Untitled track")[:120],
        "artist": (artist or "LOCAL FILE")[:120],
        "album": (album or "")[:120],
        "duration": round(duration, 3) if duration else None,
        "cover_file": cover_file,
        "cover_url": cover_url,
        "tag_format": tag_format,
        "tag_title": tag_title,
        "tag_artist": tag_artist,
        "has_tags": bool(tag_title or tag_artist or album),
    }
