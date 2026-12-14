from __future__ import annotations

import logging
import os
import re
from pathlib import Path
from typing import Any

import runtime_setup

log = logging.getLogger(__name__)

SPOTIFY_RE = re.compile(
    r"open\.spotify\.com/(?:intl-[a-z-]+/)?(?P<kind>track|album|playlist)/(?P<id>[A-Za-z0-9]+)"
)


class SpotifyConfigError(RuntimeError):
    pass


class SpotifyImportError(RuntimeError):
    pass


def _client():
    try:
        import spotipy
        from spotipy.oauth2 import SpotifyClientCredentials
    except Exception as exc:
        raise SpotifyConfigError(
            "spotipy is not installed. Run backend setup again."
        ) from exc
    client_id = os.getenv("SPOTIFY_CLIENT_ID", "").strip()
    client_secret = os.getenv("SPOTIFY_CLIENT_SECRET", "").strip()
    if not client_id or not client_secret:
        raise SpotifyConfigError(
            "Set SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET in the backend environment. "
            "Create a free app at https://developer.spotify.com/dashboard."
        )
    return spotipy.Spotify(
        auth_manager=SpotifyClientCredentials(
            client_id=client_id,
            client_secret=client_secret,
        ),
        requests_timeout=15,
        retries=2,
    )


def parse_url(url: str) -> tuple[str, str]:
    match = SPOTIFY_RE.search(url.strip())
    if not match:
        raise ValueError("Paste a Spotify track, album or playlist URL.")
    return match.group("kind"), match.group("id")


def _cover(images: list[dict] | None) -> str | None:
    if not images:
        return None
    ranked = sorted(
        images,
        key=lambda item: int(item.get("width") or item.get("maxWidth") or 0),
        reverse=True,
    )
    return ranked[0].get("url") if ranked else None


def _resolve_embed(url: str) -> list[dict]:
    """Credential-free fallback for public Spotify track/album/playlist pages.

    The embed page ships a `__NEXT_DATA__` JSON payload with up to 50 playlist
    rows. This lets the party queue work before the user configures a developer
    app; the official API is used when credentials are present.
    """
    import json
    import re
    import urllib.request

    kind, spotify_id = parse_url(url)
    embed_url = f"https://open.spotify.com/embed/{kind}/{spotify_id}"
    request = urllib.request.Request(
        embed_url,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/128.0 Safari/537.36",
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    try:
        html = urllib.request.urlopen(request, timeout=20).read().decode("utf-8", "replace")
    except Exception as exc:
        raise SpotifyImportError(f"Could not open the Spotify page: {exc}") from exc
    match = re.search(
        r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>',
        html,
        re.S,
    )
    if not match:
        raise SpotifyConfigError(
            "Spotify did not expose an embed payload. Set SPOTIFY_CLIENT_ID and "
            "SPOTIFY_CLIENT_SECRET in backend/.env for the official Web API."
        )
    entity = json.loads(match.group(1)).get("props", {}).get("pageProps", {}).get("state", {}).get("data", {}).get("entity") or {}
    playlist_cover = _cover((entity.get("coverArt") or {}).get("sources")) or _cover(
        (entity.get("visualIdentity") or {}).get("image")
    )
    rows: list[dict] = []

    def add_row(item: dict, fallback_cover: str | None = None) -> None:
        if not item or item.get("entityType") not in (None, "track"):
            return
        title = item.get("title") or item.get("name")
        if not title:
            return
        subtitle = (item.get("subtitle") or "").replace("\xa0", ", ")
        subtitle = re.sub(r"(,\s*){2,}", ", ", subtitle).strip(", ")
        if not subtitle:
            subtitle = ", ".join(
                artist.get("name", "") for artist in (item.get("artists") or []) if artist.get("name")
            )
        cover = (
            _cover((item.get("coverArt") or {}).get("sources"))
            or _cover((item.get("visualIdentity") or {}).get("image"))
            or fallback_cover
        )
        uri = item.get("uri") or ""
        rows.append(
            {
                "title": title,
                "artist": subtitle or "Spotify",
                "album": entity.get("title") if kind == "album" else "",
                "cover_url": cover,
                "duration": float(item.get("duration") or 0) / 1000.0,
                "spotify_url": f"https://open.spotify.com/track/{uri.split(':')[-1]}"
                if uri.startswith("spotify:track:")
                else None,
            }
        )

    if kind == "track":
        add_row(entity, playlist_cover)
    else:
        for item in entity.get("trackList") or []:
            add_row(item, playlist_cover)
    if not rows:
        raise SpotifyImportError("Spotify returned an empty playlist.")
    return rows


def _track_row(item: dict[str, Any]) -> dict | None:
    if not item or item.get("type") == "episode" or not item.get("name"):
        return None
    artists = item.get("artists") or []
    album = item.get("album") or {}
    return {
        "title": item.get("name") or "Untitled",
        "artist": ", ".join(a.get("name", "") for a in artists if a.get("name")) or "Spotify",
        "album": album.get("name") or "",
        "cover_url": _cover(album.get("images")),
        "duration": float(item.get("duration_ms") or 0) / 1000.0,
        "spotify_url": (item.get("external_urls") or {}).get("spotify"),
    }


def _resolve_oembed_track(url: str) -> list[dict]:
    """Last-resort instant metadata for a single public Spotify track."""
    import json
    import urllib.parse
    import urllib.request

    endpoint = "https://open.spotify.com/oembed?" + urllib.parse.urlencode({"url": url})
    request = urllib.request.Request(
        endpoint,
        headers={
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
            "(KHTML, like Gecko) Chrome/128.0 Safari/537.36",
            "Accept": "application/json",
        },
    )
    try:
        payload = json.loads(urllib.request.urlopen(request, timeout=10).read().decode("utf-8"))
    except Exception as exc:
        raise SpotifyImportError(f"Could not read Spotify oEmbed metadata: {exc}") from exc
    title = (payload.get("title") or "").strip()
    if not title:
        raise SpotifyImportError("Spotify oEmbed returned no track title")
    # oEmbed gives title/thumbnail/author but not duration. Keep duration 0 so
    # the downloader accepts the best match while still rejecting obvious mixes.
    return [
        {
            "title": title,
            "artist": (payload.get("author_name") or "Spotify").strip(),
            "album": "",
            "cover_url": payload.get("thumbnail_url"),
            "duration": 0.0,
            "spotify_url": url,
        }
    ]


def resolve_tracks(url: str) -> list[dict]:
    kind, spotify_id = parse_url(url)
    try:
        client = _client()
    except SpotifyConfigError:
        try:
            return _resolve_embed(url)
        except Exception:
            if kind == "track":
                return _resolve_oembed_track(url)
            raise
    rows: list[dict] = []
    if kind == "track":
        track = client.track(spotify_id)
        row = _track_row(track)
        if row:
            rows.append(row)
        return rows

    if kind == "album":
        album = client.album(spotify_id)
        album_cover = _cover((album.get("images") or []))
        page = client.album_tracks(spotify_id, limit=50)
        while page:
            for item in page.get("items", []):
                row = _track_row(item)
                if row:
                    row["album"] = album.get("name") or row["album"]
                    row["cover_url"] = row["cover_url"] or album_cover
                    rows.append(row)
            if page.get("next"):
                page = client.next(page)
            else:
                break
        return rows

    playlist = client.playlist(spotify_id, fields="name,images,tracks(total),external_urls")
    playlist_cover = _cover((playlist.get("images") or []))
    page = client.playlist_items(
        spotify_id,
        limit=100,
        additional_types=("track",),
        fields="next,items(track(type,id,name,artists(name),album(name,images),duration_ms,external_urls))",
    )
    while page:
        for entry in page.get("items", []):
            row = _track_row(entry.get("track") or {})
            if row:
                row["cover_url"] = row["cover_url"] or playlist_cover
                rows.append(row)
        if page.get("next"):
            page = client.next(page)
        else:
            break
    if not rows:
        raise SpotifyImportError("Spotify returned an empty playlist.")
    return rows


def download_track(
    artist: str,
    title: str,
    destination: Path,
    expected_duration: float | None = None,
) -> Path:
    """Download Spotify metadata through a fast YouTube search."""
    query = " ".join(part for part in (artist, title) if part).strip()
    return download_query(query, destination, expected_duration=expected_duration)


def _duration_error(duration: Any, expected_duration: float | None) -> str | None:
    try:
        value = float(duration) if duration is not None else 0.0
    except (TypeError, ValueError):
        value = 0.0
    if expected_duration and expected_duration > 20:
        if value <= 0:
            return None
        if abs(value - float(expected_duration)) > 30.0:
            return f"duration {value:.0f}s vs Spotify {expected_duration:.0f}s"
        return None
    if value and (value < 30.0 or value > 900.0):
        return f"duration {value:.0f}s outside 30-900s"
    return None


def _first_search_entry(info: dict[str, Any]) -> dict[str, Any] | None:
    entries = info.get("entries") if isinstance(info, dict) else None
    if entries:
        for entry in entries:
            if entry:
                return entry
    return info if isinstance(info, dict) and info.get("webpage_url") else None


def download_query(
    query: str,
    destination: Path,
    expected_duration: float | None = None,
) -> Path:
    """Download a query/direct URL with a tight duration guard and 192K MP3 output."""
    try:
        import yt_dlp
    except Exception as exc:
        raise SpotifyImportError("yt-dlp is not installed. Run backend setup again.") from exc
    destination.mkdir(parents=True, exist_ok=True)
    query = query.strip()
    if not query:
        raise SpotifyImportError("Empty download query")
    template = str(destination / "source.%(ext)s")
    ffmpeg = runtime_setup.ffmpeg_executable()
    options: dict[str, Any] = {
        "format": "bestaudio/best",
        "outtmpl": template,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "default_search": "ytsearch1:",
        "socket_timeout": 10,
        "retries": 2,
        "fragment_retries": 2,
        "extract_flat": False,
        "restrictfilenames": True,
        "postprocessors": [
            {
                "key": "FFmpegExtractAudio",
                "preferredcodec": "mp3",
                "preferredquality": "192",
            }
        ],
    }
    if ffmpeg:
        options["ffmpeg_location"] = ffmpeg
    is_url = bool(re.match(r"^https?://", query))
    search_one = query if is_url else f"ytsearch1:{query}"

    try:
        with yt_dlp.YoutubeDL(options) as ydl:
            info = ydl.extract_info(search_one, download=False)
            entry = _first_search_entry(info)
            error = _duration_error(entry.get("duration") if entry else 0, expected_duration)
            if error:
                # One fallback search only when the first result is a mix/snippet.
                fallback = query if is_url else f"ytsearch5:{query}"
                more = ydl.extract_info(fallback, download=False)
                candidates = [
                    item
                    for item in (more.get("entries") or [])
                    if item and not _duration_error(item.get("duration"), expected_duration)
                ]
                if not candidates:
                    raise SpotifyImportError(f"No audio matches the Spotify duration: {error}")
                entry = min(
                    candidates,
                    key=lambda item: abs(float(item.get("duration") or 0) - float(expected_duration or 0)),
                )
            if not entry or not entry.get("webpage_url"):
                raise SpotifyImportError(f"No downloadable audio found for {query}")
            check = _duration_error(entry.get("duration"), expected_duration)
            if check:
                raise SpotifyImportError(f"Rejected YouTube result ({check})")
            ydl.extract_info(entry["webpage_url"], download=True)
    except SpotifyImportError:
        raise
    except Exception as exc:
        raise SpotifyImportError(f"YouTube download failed for {query}: {exc}") from exc

    candidates = [
        path
        for path in destination.glob("source.*")
        if path.is_file() and path.suffix.lower() not in (".part", ".ytdl")
    ]
    if not candidates:
        raise SpotifyImportError(f"No downloaded audio found for {query}")
    preferred = max(candidates, key=lambda path: path.stat().st_mtime)
    return preferred

