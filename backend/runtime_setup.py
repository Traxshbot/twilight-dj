from __future__ import annotations

import logging
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import config


_LOG_CONFIGURED = False


def configure_runtime() -> None:
    """Prepare DLL search paths, model caches and the portable Rubber Band CLI."""
    global _LOG_CONFIGURED

    if sys.platform == "win32":
        for stream in (sys.stdout, sys.stderr):
            try:
                stream.reconfigure(encoding="utf-8", errors="replace")
            except Exception:
                pass
        scripts = Path(sys.prefix) / "Scripts"
        if scripts.exists():
            try:
                os.add_dll_directory(str(scripts))
            except OSError:
                pass

    rb_dir = config.RUBBERBAND_DIR if config.RUBBERBAND_EXE.exists() else None
    if rb_dir is not None:
        os.environ["PATH"] = f"{rb_dir}{os.pathsep}{os.environ.get('PATH', '')}"
        os.environ.setdefault("RUBBERBAND", str(config.RUBBERBAND_EXE))

    ffmpeg = ffmpeg_executable()
    if ffmpeg:
        ffmpeg_dir = str(Path(ffmpeg).parent)
        os.environ["PATH"] = f"{ffmpeg_dir}{os.pathsep}{os.environ.get('PATH', '')}"
        os.environ.setdefault("FFMPEG_BINARY", ffmpeg)
        os.environ.setdefault("IMAGEIO_FFMPEG_EXE", ffmpeg)

    os.environ.setdefault("HF_HOME", str(config.MODELS_DIR))
    os.environ.setdefault("TORCH_HOME", str(config.MODELS_DIR))
    os.environ.setdefault("NUMBA_CACHE_DIR", str(config.CACHE_DIR / "numba"))
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

    if not _LOG_CONFIGURED:
        logging.basicConfig(
            level=logging.INFO,
            format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
        )
        logging.getLogger("demucs").setLevel(logging.WARNING)
        logging.getLogger("numba").setLevel(logging.WARNING)
        logging.getLogger("matplotlib").setLevel(logging.WARNING)
        logging.getLogger("huggingface_hub").setLevel(logging.ERROR)
        _LOG_CONFIGURED = True


def rubberband_available() -> bool:
    exe = config.RUBBERBAND_EXE
    if not exe.exists():
        return False
    try:
        proc = subprocess.run(
            [str(exe), "--version"],
            capture_output=True,
            text=True,
            timeout=5,
            check=False,
        )
        return proc.returncode == 0
    except Exception:
        return False


def ffmpeg_executable() -> str | None:
    """Find a real ffmpeg binary, preferring the app-configured path.

    `imageio-ffmpeg` ships a portable static binary with the Python package,
    so M4A/AAC decoding works on a clean Windows install without system tools.
    """
    configured = str(config.FFMPEG_EXE)
    if configured != "ffmpeg" and Path(configured).exists():
        return configured
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg

        exe = imageio_ffmpeg.get_ffmpeg_exe()
        if exe and Path(exe).exists():
            return str(exe)
    except Exception:
        pass
    return None


def _spec_available(name: str) -> bool:
    import importlib.util

    try:
        return importlib.util.find_spec(name) is not None
    except (ImportError, ModuleNotFoundError, ValueError):
        return False


def torch_device() -> str:
    if not _spec_available("torch"):
        return "unavailable"
    configure_runtime()
    try:
        import torch

        if torch.cuda.is_available():
            return "cuda"
        mps = getattr(torch.backends, "mps", None)
        if mps is not None and mps.is_available():
            return "mps"
        return "cpu"
    except Exception:
        return "unavailable"


def lifecycle_capabilities() -> dict[str, Any]:
    """Cheap capability probe used by health/config. Does not load models."""
    configure_runtime()
    torch_present = _spec_available("torch")
    demucs_present = _spec_available("demucs") and torch_present
    basic_pitch_present = _spec_available("basic_pitch")
    onnx_present = _spec_available("onnxruntime")
    device = torch_device() if torch_present else "unavailable"
    return {
        "python": sys.version.split()[0],
        "sample_rate": config.SAMPLE_RATE,
        "torch": torch_present,
        "demucs": demucs_present,
        "demucs_model": config.DEMUCS_MODEL,
        "basic_pitch": basic_pitch_present,
        "basic_pitch_backend": "onnx" if basic_pitch_present and onnx_present else None,
        "onnxruntime": onnx_present,
        "pedalboard": _spec_available("pedalboard"),
        "librosa": _spec_available("librosa"),
        "pyrubberband": _spec_available("pyrubberband"),
        "rubberband_cli": rubberband_available(),
        "ffmpeg": ffmpeg_executable() is not None,
        "lameenc": _spec_available("lameenc"),
        "spotipy": _spec_available("spotipy"),
        "yt_dlp": _spec_available("yt_dlp"),
        "aiogram": _spec_available("aiogram"),
        "party_queue": True,
        "segment_demucs": demucs_present,
        "device": device,
        "gpu": device in {"cuda", "mps"},
        "max_upload_mb": config.MAX_UPLOAD_MB,
        "max_tracks": config.MAX_TRACKS,
        "transition_bars": config.TRANSITION_BARS,
        "tempo_return_bars": config.TEMPO_RETURN_BARS,
        "demucs_enabled": config.DEMUCS_ENABLED,
        "transcription_enabled": config.TRANSCRIBE,
    }
