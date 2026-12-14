from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent


def _load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    try:
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip().strip('"').strip("'")
            if key:
                os.environ.setdefault(key, value)
    except Exception:
        pass


_load_dotenv(BASE_DIR / ".env")

STORAGE_DIR = Path(os.getenv("AI_DJ_STORAGE", BASE_DIR / "storage")).resolve()
UPLOAD_DIR = STORAGE_DIR / "uploads"
MIX_DIR = STORAGE_DIR / "mixes"
CACHE_DIR = STORAGE_DIR / "cache"
STEM_CACHE_DIR = CACHE_DIR / "stems"
MODELS_DIR = Path(os.getenv("AI_DJ_MODELS", STORAGE_DIR / "models")).resolve()
TMP_DIR = STORAGE_DIR / "tmp"
COVERS_DIR = STORAGE_DIR / "covers"
LIVE_DIR = STORAGE_DIR / "live"
PARTY_DIR = STORAGE_DIR / "party"
EXPORTS_DIR = Path(os.getenv("AI_DJ_EXPORTS", BASE_DIR.parent / "exports")).resolve()
FRONTEND_DIST = Path(
    os.getenv("AI_DJ_FRONTEND_DIST", BASE_DIR.parent / "frontend" / "dist")
).resolve()
RUBBERBAND_DIR = Path(
    os.getenv(
        "AI_DJ_RUBBERBAND_DIR",
        BASE_DIR
        / "tools"
        / "rubberband"
        / "rubberband-4.0.0-gpl-executable-windows",
    )
).resolve()
RUBBERBAND_EXE = RUBBERBAND_DIR / "rubberband.exe"
FFMPEG_EXE = Path(os.getenv("AI_DJ_FFMPEG", "ffmpeg"))

for directory in (
    STORAGE_DIR,
    UPLOAD_DIR,
    MIX_DIR,
    CACHE_DIR,
    STEM_CACHE_DIR,
    MODELS_DIR,
    TMP_DIR,
    COVERS_DIR,
    LIVE_DIR,
    PARTY_DIR,
    EXPORTS_DIR,
):
    directory.mkdir(parents=True, exist_ok=True)

SAMPLE_RATE = int(os.getenv("AI_DJ_SAMPLE_RATE", "44100"))
ANALYSIS_SR = int(os.getenv("AI_DJ_ANALYSIS_SR", "22050"))
MAX_UPLOAD_MB = int(os.getenv("AI_DJ_MAX_UPLOAD_MB", "500"))
MAX_TRACKS = int(os.getenv("AI_DJ_MAX_TRACKS", "16"))
MAX_PARTY_TRACKS = int(os.getenv("AI_DJ_MAX_PARTY_TRACKS", "50"))
# Keep assets for the current track plus this many upcoming tracks. Older
# party audio and unused segment stems are released by the background GC.
PARTY_RETENTION_AHEAD = max(1, int(os.getenv("AI_DJ_PARTY_RETENTION", "2")))
PARTY_CLEANUP_INTERVAL = max(5, int(os.getenv("AI_DJ_CLEANUP_INTERVAL", "15")))
MAX_ON_DISK_BYTES = MAX_UPLOAD_MB * 1024 * 1024
MAX_TRACK_SECONDS = float(os.getenv("AI_DJ_MAX_TRACK_SECONDS", "0"))  # 0 = full track
TRANSITION_BARS = max(1, int(os.getenv("AI_DJ_TRANSITION_BARS", "16")))
TEMPO_RETURN_BARS = max(0, int(os.getenv("AI_DJ_RAMP_BARS", "8")))
MIN_TRANSITION_BARS = max(1, int(os.getenv("AI_DJ_MIN_TRANSITION_BARS", "2")))
MIX_TAIL_SECONDS = float(os.getenv("AI_DJ_TAIL_SECONDS", "5.0"))
TRANSCRIBE = os.getenv("AI_DJ_TRANSCRIBE", "1") != "0"
DEMUCS_ENABLED = os.getenv("AI_DJ_DEMUCS", "1") != "0"
MAX_NOTES = int(os.getenv("AI_DJ_MAX_NOTES", "16000"))
MP3_BITRATE = int(os.getenv("AI_DJ_MP3_BITRATE", "320"))
LEAD_ENERGY_THRESHOLD = float(os.getenv("AI_DJ_LEAD_THRESHOLD", "0.004"))
MAX_MIX_SECONDS = float(os.getenv("AI_DJ_MAX_MIX_SECONDS", "3600"))  # 60 min safety ceiling
TELEGRAM_BOT_TOKEN = os.getenv("TELEGRAM_BOT_TOKEN", "").strip()
TELEGRAM_BOT_ENABLED = os.getenv("TELEGRAM_BOT_ENABLED", "0").strip().lower() in ("1", "true", "yes", "on")

ALLOWED_EXTENSIONS = {
    ".mp3",
    ".wav",
    ".flac",
    ".ogg",
    ".oga",
    ".m4a",
    ".m4b",
    ".aac",
    ".aiff",
    ".aif",
    ".webm",
}
ALLOWED_MIME_PREFIX = "audio/"

CORS_ORIGINS = [
    origin.strip()
    for origin in os.getenv(
        "AI_DJ_CORS_ORIGINS",
        "http://127.0.0.1:5173,http://localhost:5173,http://127.0.0.1:4173,http://localhost:4173",
    ).split(",")
    if origin.strip()
]

DEMUCS_MODEL = os.getenv("AI_DJ_DEMUCS_MODEL", "htdemucs")
