from __future__ import annotations

import json
import logging
import os
import threading
import time
from pathlib import Path
from typing import Callable

import numpy as np
import soundfile as sf

import audio_utils
import config
import runtime_setup

log = logging.getLogger(__name__)

_MODEL = None
_MODEL_DEVICE: str | None = None
_MODEL_LOCK = None
_INFERENCE_LOCK = threading.Lock()

STEM_NAMES = ("drums", "bass", "other", "vocals")
DISPLAY_STEMS = ("VOCAL", "DRUMS", "BASS", "LEAD")
STEM_TO_DISPLAY = {
    "vocals": "VOCAL",
    "drums": "DRUMS",
    "bass": "BASS",
    "other": "LEAD",
}


def _device() -> str:
    global _MODEL_DEVICE
    if _MODEL_DEVICE is None:
        _MODEL_DEVICE = runtime_setup.torch_device()
        if _MODEL_DEVICE in ("unavailable", "cpu"):
            _MODEL_DEVICE = "cpu"
    return _MODEL_DEVICE


def _load_model():
    global _MODEL, _MODEL_LOCK
    if _MODEL is not None:
        return _MODEL
    if _MODEL_LOCK is None:
        import threading

        _MODEL_LOCK = threading.Lock()
    with _MODEL_LOCK:
        if _MODEL is not None:
            return _MODEL
        runtime_setup.configure_runtime()
        import torch
        from demucs.pretrained import get_model

        try:
            torch.set_num_threads(max(1, (os.cpu_count() or 2) - 1))
        except Exception:
            pass
        log.info("Loading Demucs %s on %s", config.DEMUCS_MODEL, _device())
        model = get_model(config.DEMUCS_MODEL)
        model.eval()
        _MODEL = model
        return model


def _stem_dir_for(path: Path) -> Path:
    digest = audio_utils.file_sha256(path)
    return config.STEM_CACHE_DIR / f"{digest}-{config.DEMUCS_MODEL}"


def _manifest_ok(directory: Path) -> bool:
    manifest = directory / "manifest.json"
    if not manifest.exists():
        return False
    try:
        data = json.loads(manifest.read_text(encoding="utf-8"))
        if data.get("model") != config.DEMUCS_MODEL:
            return False
        for name, rel in data.get("stems", {}).items():
            if not (directory / rel).exists():
                return False
        return bool(data.get("stems"))
    except Exception:
        return False


def stem_cache_key(path: str | Path) -> Path:
    return _stem_dir_for(Path(path))


def segment_cache_dir(path: str | Path, start: float, end: float) -> Path:
    digest = audio_utils.file_sha256(Path(path))
    key = f"{digest}-{int(round(float(start) * 1000))}-{int(round(float(end) * 1000))}-{config.DEMUCS_MODEL}"
    return config.CACHE_DIR / "segments" / key


def _fallback_stems(path: Path, out_dir: Path) -> dict:
    out_dir.mkdir(parents=True, exist_ok=True)
    stereo, sr = audio_utils.read_audio(path, sr=config.SAMPLE_RATE, mono=False)
    stereo = audio_utils.ensure_stereo(stereo)
    dest = out_dir / "other.wav"
    audio_utils.write_wav(dest, stereo, sr)
    manifest = {
        "model": config.DEMUCS_MODEL,
        "fallback": True,
        "device": "cpu",
        "sample_rate": sr,
        "stems": {"other": "other.wav"},
        "created_at": time.time(),
    }
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def separate_stems(
    path: str | Path,
    progress: Callable[[float, str], None] | None = None,
    force: bool = False,
) -> dict:
    """Return a manifest mapping stem name to a cached WAV file.

    Cached by input SHA256 + model name, so retries / repeated mixes are fast.
    """
    path = Path(path)
    out_dir = _stem_dir_for(path)
    if not force and _manifest_ok(out_dir):
        manifest = json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
        if progress:
            progress(1.0, "Stems loaded from cache")
        return manifest

    if not config.DEMUCS_ENABLED:
        manifest = _fallback_stems(path, out_dir)
        if progress:
            progress(1.0, "Demucs disabled — using full mix fallback")
        return manifest

    try:
        if progress:
            progress(0.02, "Loading Demucs model")
        model = _load_model()
        import torch
        from demucs.apply import apply_model

        device = _device()
        sr = int(model.samplerate)
        if progress:
            progress(0.08, f"Loading audio / {path.name}")
        stereo, read_sr = audio_utils.read_audio(path, sr=sr, mono=False)
        stereo = audio_utils.ensure_stereo(stereo)
        if len(stereo) == 0:
            raise ValueError("Empty audio file")
        if progress:
            progress(0.16, f"Separating stems on {device.upper()} / {path.name}")

        mix = torch.from_numpy(np.ascontiguousarray(stereo.T)).unsqueeze(0).float()
        ref = mix.mean(1, keepdim=True)
        mean = ref.mean()
        std = ref.std().clamp_min(1e-6)
        mix = (mix - mean) / std

        total_samples = max(1, int(mix.shape[-1]))
        segment_samples = max(1, int(getattr(model, "segment", 8.0) * sr))

        def demucs_callback(data: dict) -> None:
            if progress is None:
                return
            state = data.get("state")
            offset = float(data.get("segment_offset", 0))
            frac = 1.0 if state == "end" else min(1.0, (offset + segment_samples) / total_samples)
            progress(0.16 + 0.72 * frac, f"Separating stems · {path.name} · {int(frac*100)}%")

        with torch.no_grad():
            with _INFERENCE_LOCK:
                if not force and _manifest_ok(out_dir):
                    if progress:
                        progress(1.0, "Stems loaded from cache")
                    return json.loads((out_dir / "manifest.json").read_text(encoding="utf-8"))
                sources = apply_model(
                    model,
                    mix,
                    device=device,
                    shifts=1,
                    split=True,
                    overlap=0.20,
                    progress=False,
                    callback=demucs_callback,
                )
        sources = sources * std + mean
        sources = torch.clamp(sources, -1.0, 1.0)

        out_dir.mkdir(parents=True, exist_ok=True)
        stems_rel: dict[str, str] = {}
        for name, stem in zip(model.sources, sources[0]):
            arr = stem.detach().cpu().numpy().T.astype(np.float32)
            rel = f"{name}.wav"
            audio_utils.write_wav(out_dir / rel, arr, sr)
            stems_rel[str(name)] = rel
        manifest = {
            "model": config.DEMUCS_MODEL,
            "fallback": False,
            "device": device,
            "sample_rate": sr,
            "stems": stems_rel,
            "created_at": time.time(),
        }
        (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
        if progress:
            progress(1.0, "Demucs stems ready")
        return manifest
    except Exception as exc:
        log.exception("Demucs separation failed for %s: %s", path, exc)
        try:
            manifest = _fallback_stems(path, out_dir)
            manifest["error"] = str(exc)
            (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
            if progress:
                progress(1.0, f"Demucs failed, fallback mix used ({type(exc).__name__})")
            return manifest
        except Exception:
            raise


def load_stem(manifest: dict, name: str) -> tuple[np.ndarray, int] | None:
    rel = manifest.get("stems", {}).get(name)
    if not rel:
        return None
    directory = Path(manifest.get("_directory", ""))
    path = directory / rel if str(directory) else Path(rel)
    if not path.exists():
        return None
    y, sr = audio_utils.read_audio(path, sr=None, mono=False)
    return audio_utils.ensure_stereo(y), sr


def separate_segment(
    path: str | Path,
    start: float,
    end: float,
    out_dir: str | Path,
    progress: Callable[[float, str], None] | None = None,
) -> dict:
    """Separate only a short transition/drop window.

    Demucs full-track separation is intentionally avoided in party mode.
    `shifts=0` disables test-time shift augmentation and `num_workers=4`
    lets the segment chunks run in parallel on CPU.
    """
    path = Path(path)
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    manifest_path = out_dir / "manifest.json"
    if manifest_path.exists():
        try:
            cached = json.loads(manifest_path.read_text(encoding="utf-8"))
            if all((out_dir / rel).exists() for rel in cached.get("stems", {}).values()):
                if progress:
                    progress(1.0, "Segment stems loaded from cache")
                return cached
        except Exception:
            pass

    if not config.DEMUCS_ENABLED:
        raise RuntimeError("Demucs is disabled")

    model = _load_model()
    import torch
    from demucs.apply import apply_model

    device = _device()
    sr = int(model.samplerate)
    if progress:
        progress(0.08, f"Loading segment {start:.1f}-{end:.1f}s")
    stereo, _ = audio_utils.read_audio(path, sr=sr, mono=False)
    stereo = audio_utils.ensure_stereo(stereo)
    a = max(0, int(round(float(start) * sr)))
    b = min(len(stereo), int(round(float(end) * sr)))
    if b - a < sr // 2:
        b = min(len(stereo), a + sr)
    if b <= a:
        raise ValueError("Empty transition segment")
    segment = np.ascontiguousarray(stereo[a:b].T).astype(np.float32)
    mix = torch.from_numpy(segment).unsqueeze(0).float()
    ref = mix.mean(1, keepdim=True)
    mean = ref.mean()
    std = ref.std().clamp_min(1e-6)
    mix = (mix - mean) / std

    if progress:
        progress(0.22, f"Demucs segment / {device.upper()} · shifts=0 · jobs=4")
    with torch.no_grad():
        with _INFERENCE_LOCK:
            sources = apply_model(
                model,
                mix,
                device=device,
                shifts=0,
                split=True,
                overlap=0.10,
                progress=False,
                num_workers=4,
            )
    sources = sources * std + mean
    sources = torch.clamp(sources, -1.0, 1.0)

    stems_rel: dict[str, str] = {}
    for name, stem in zip(model.sources, sources[0]):
        rel = f"{name}.wav"
        audio_utils.write_wav(out_dir / rel, stem.detach().cpu().numpy().T, sr)
        stems_rel[str(name)] = rel
    manifest = {
        "model": config.DEMUCS_MODEL,
        "device": device,
        "sample_rate": sr,
        "start": round(float(a / sr), 3),
        "end": round(float(b / sr), 3),
        "duration": round(float((b - a) / sr), 3),
        "shifts": 0,
        "num_workers": 4,
        "stems": stems_rel,
        "created_at": time.time(),
    }
    manifest_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    if progress:
        progress(1.0, "Segment stems ready")
    return manifest


def resolve_manifest_paths(manifest: dict, directory: Path) -> dict:
    out = dict(manifest)
    out["_directory"] = str(directory)
    return out
