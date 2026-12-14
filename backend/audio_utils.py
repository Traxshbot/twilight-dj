from __future__ import annotations

import hashlib
import json
import re
import subprocess
from pathlib import Path
from typing import Iterable, Sequence

import librosa
import numpy as np
import soundfile as sf

import config
import runtime_setup


def ensure_stereo(y: np.ndarray) -> np.ndarray:
    if y.ndim == 1:
        return np.repeat(y[:, None], 2, axis=1).astype(np.float32, copy=False)
    if y.shape[1] == 1:
        return np.repeat(y, 2, axis=1).astype(np.float32, copy=False)
    if y.shape[1] > 2:
        return y[:, :2].astype(np.float32, copy=False)
    return y.astype(np.float32, copy=False)


def _ffmpeg_decode(
    path: str | Path,
    sr: int | None,
    mono: bool,
) -> tuple[np.ndarray, int]:
    """Decode any ffmpeg-supported container to raw float32 PCM.

    M4A/AAC (and some MP4 variants) are not supported by libsndfile on a clean
    Windows machine. The portable `imageio-ffmpeg` binary is used as a fallback,
    so analysis and Demucs work without a system-wide ffmpeg installation.
    """
    exe = runtime_setup.ffmpeg_executable()
    if not exe:
        raise RuntimeError(
            "No ffmpeg decoder is available. Install backend requirements "
            "(imageio-ffmpeg) to read M4A/AAC files."
        )
    target_sr = int(sr or config.SAMPLE_RATE)
    channels = 1 if mono else 2
    command = [
        exe,
        "-nostdin",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(path),
        "-map",
        "0:a:0",
        "-vn",
        "-f",
        "f32le",
        "-acodec",
        "pcm_f32le",
        "-ac",
        str(channels),
        "-ar",
        str(target_sr),
        "pipe:1",
    ]
    try:
        proc = subprocess.run(command, capture_output=True, timeout=900, check=False)
    except Exception as exc:
        raise RuntimeError(f"ffmpeg failed to start: {exc}") from exc
    if proc.returncode != 0 or not proc.stdout:
        detail = proc.stderr.decode("utf-8", errors="replace").strip()
        raise RuntimeError(
            f"ffmpeg could not decode {Path(path).name}: {detail[-500:] or 'empty output'}"
        )
    raw = np.frombuffer(proc.stdout, dtype="<f4")
    if raw.size == 0:
        raise RuntimeError(f"ffmpeg returned no audio for {Path(path).name}")
    if raw.size % channels:
        raw = raw[: raw.size - (raw.size % channels)]
    data = raw.reshape(-1, channels).astype(np.float32, copy=False)
    return data, target_sr


def read_audio(
    path: str | Path,
    sr: int | None = None,
    mono: bool = False,
    always_2d: bool = True,
) -> tuple[np.ndarray, int]:
    path = str(path)
    try:
        data, file_sr = sf.read(path, always_2d=always_2d, dtype="float32")
    except Exception as first_error:
        ffmpeg_error: Exception | None = None
        if runtime_setup.ffmpeg_executable():
            try:
                data, file_sr = _ffmpeg_decode(path, sr, mono)
            except Exception as exc:
                ffmpeg_error = exc
                data = np.empty((0, 1), dtype=np.float32)
                file_sr = int(sr or config.SAMPLE_RATE)
            else:
                ffmpeg_error = None
        else:
            data = np.empty((0, 1), dtype=np.float32)
            file_sr = int(sr or config.SAMPLE_RATE)

        if data.shape[0] == 0:
            try:
                loaded, file_sr = librosa.load(path, sr=None, mono=False)
                if loaded.ndim == 1:
                    data = loaded[:, None] if always_2d else loaded
                else:
                    data = loaded.T
                data = np.asarray(data, dtype=np.float32)
            except Exception as lib_error:
                if ffmpeg_error is not None:
                    raise RuntimeError(str(ffmpeg_error)) from lib_error
                raise RuntimeError(
                    f"Could not decode {Path(path).name}: unsupported format or missing "
                    "ffmpeg. Install backend requirements (imageio-ffmpeg) and retry."
                ) from first_error

    if data.ndim == 1:
        data = data[:, None]

    if mono:
        data = np.mean(data, axis=1, keepdims=True).astype(np.float32)

    if sr is not None and int(file_sr) != int(sr):
        if data.shape[0] == 0:
            data = np.zeros((1, data.shape[1]), dtype=np.float32)
        data = librosa.resample(
            data.T,
            orig_sr=int(file_sr),
            target_sr=int(sr),
            res_type="soxr_hq",
        ).T.astype(np.float32)
        file_sr = sr

    return data, int(file_sr)


def write_wav(path: str | Path, y: np.ndarray, sr: int) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    sf.write(str(path), np.asarray(y, dtype=np.float32), int(sr), subtype="PCM_16")


def encode_mp3(path: str | Path, y: np.ndarray, sr: int, bitrate: int = 320) -> bool:
    try:
        import lameenc
    except Exception:
        return False

    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    y = ensure_stereo(np.asarray(y, dtype=np.float32))
    y = np.clip(y, -1.0, 1.0)
    pcm = (y * 32767.0).astype("<i2")
    try:
        enc = lameenc.Encoder()
        enc.set_bit_rate(int(bitrate))
        enc.set_in_sample_rate(int(sr))
        enc.set_channels(2)
        enc.set_quality(2)
        payload = enc.encode(pcm.tobytes()) + enc.flush()
        path.write_bytes(payload)
        return path.exists() and path.stat().st_size > 0
    except Exception:
        return False


def time_stretch(y: np.ndarray, sr: int, rate: float) -> np.ndarray:
    """Time-stretch stereo audio without changing pitch.

    rate > 1 speeds the material up (same pitch), matching pyrubberband.
    """
    y = ensure_stereo(np.asarray(y, dtype=np.float32))
    rate = float(rate)
    if abs(rate - 1.0) < 1e-4 or y.shape[0] < 128:
        return y.copy()
    rate = float(np.clip(rate, 0.5, 2.0))

    runtime_setup.configure_runtime()
    if runtime_setup.rubberband_available():
        try:
            import pyrubberband as pyrb

            out = pyrb.time_stretch(y, int(sr), rate=rate)
            out = np.asarray(out, dtype=np.float32)
            if out.ndim == 1:
                out = np.repeat(out[:, None], 2, axis=1)
            if out.shape[0] > 32:
                return ensure_stereo(out)
        except Exception:
            pass

    # Portable fallback if the Rubber Band binary is unavailable.
    stretched = []
    for channel in range(y.shape[1]):
        try:
            s = librosa.effects.time_stretch(y[:, channel], rate=rate)
        except Exception:
            s = y[:, channel]
        stretched.append(np.asarray(s, dtype=np.float32))
    length = min(len(s) for s in stretched)
    return np.stack([s[:length] for s in stretched], axis=1).astype(np.float32)


def fade_edges(
    y: np.ndarray,
    sr: int,
    fade_in: float = 0.008,
    fade_out: float = 0.008,
) -> np.ndarray:
    out = np.array(y, dtype=np.float32, copy=True)
    n = out.shape[0]
    if n < 4:
        return out
    fi = min(n, max(1, int(fade_in * sr)))
    fo = min(n, max(1, int(fade_out * sr)))
    if fi > 0:
        out[:fi] *= np.linspace(0.0, 1.0, fi, dtype=np.float32)[:, None]
    if fo > 0:
        out[-fo:] *= np.linspace(1.0, 0.0, fo, dtype=np.float32)[:, None]
    return out


def concat_chunks(chunks: Sequence[np.ndarray], sr: int, blend: float = 0.006) -> np.ndarray:
    chunks = [ensure_stereo(c) for c in chunks if c is not None and len(c)]
    if not chunks:
        return np.zeros((0, 2), dtype=np.float32)
    out = chunks[0]
    for chunk in chunks[1:]:
        if len(chunk) == 0:
            continue
        fade = min(int(blend * sr), len(chunk) // 4, len(out) // 4)
        if fade <= 2:
            out = np.concatenate([out, chunk], axis=0)
            continue
        a = out[-fade:].copy()
        b = chunk[:fade].copy()
        t = np.linspace(0.0, 1.0, fade, dtype=np.float32)[:, None]
        out = np.concatenate([out[:-fade], a * (1.0 - t) + b * t, chunk[fade:]], axis=0)
    return out.astype(np.float32)


def fit_length(y: np.ndarray, samples: int) -> np.ndarray:
    y = ensure_stereo(y)
    if len(y) > samples:
        return y[:samples].copy()
    if len(y) < samples:
        pad = np.zeros((samples - len(y), 2), dtype=np.float32)
        return np.concatenate([y, pad], axis=0)
    return y


def peak_normalize(y: np.ndarray, target_db: float = -1.0) -> np.ndarray:
    peak = float(np.max(np.abs(y))) if len(y) else 0.0
    if peak < 1e-8:
        return y.astype(np.float32)
    target = 10 ** (target_db / 20.0)
    return (y * (target / peak)).astype(np.float32)


def rms_envelope(y: np.ndarray, sr: int, window: float = 0.25, hop: float = 0.25) -> dict:
    win = max(1, int(window * sr))
    hop_n = max(1, int(hop * sr))
    mono = np.mean(ensure_stereo(y), axis=1)
    n = len(mono)
    times = []
    values = []
    for start in range(0, max(1, n - win + 1), hop_n):
        frame = mono[start : start + win]
        if len(frame) == 0:
            continue
        times.append((start + len(frame) / 2) / sr)
        values.append(float(np.sqrt(np.mean(frame**2) + 1e-12)))
    return {"times": np.asarray(times, dtype=np.float32), "rms": np.asarray(values, dtype=np.float32)}


def detect_active_intervals(
    y: np.ndarray,
    sr: int,
    relative_threshold: float = 0.06,
    window: float = 0.25,
    hop: float = 0.125,
    min_gap: float = 0.35,
    min_duration: float = 0.15,
    absolute_floor: float = 0.0,
) -> list[tuple[float, float]]:
    env = rms_envelope(y, sr, window=window, hop=hop)
    values = env["rms"]
    times = env["times"]
    if len(values) == 0:
        return []
    peak = float(np.max(values))
    if peak <= 1e-7:
        return []
    threshold = max(float(absolute_floor), peak * relative_threshold)
    active = values > threshold
    intervals: list[list[float]] = []
    start: float | None = None
    for i, is_active in enumerate(active):
        t = float(times[i])
        if is_active and start is None:
            start = t - window / 2
        elif not is_active and start is not None:
            end = t - window / 2
            if end - start >= min_duration:
                intervals.append([max(0.0, start), max(0.0, end)])
            start = None
    if start is not None:
        intervals.append([max(0.0, start), float(times[-1] + window / 2)])
    merged: list[list[float]] = []
    for start, end in intervals:
        if merged and start - merged[-1][1] <= min_gap:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return [(float(a), float(b)) for a, b in merged if b > a]


def file_sha256(path: str | Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def write_json(path: str | Path, payload: dict) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, ensure_ascii=False, allow_nan=False), encoding="utf-8")


def read_json(path: str | Path) -> dict:
    return json.loads(Path(path).read_text(encoding="utf-8"))


def sanitize_filename(name: str) -> str:
    name = Path(name).name
    name = re.sub(r"[^A-Za-z0-9._ \-\[\]\(\)]", "_", name).strip()
    if not name:
        name = "track.wav"
    return name[:160]


def display_title(filename: str) -> str:
    stem = Path(filename).stem
    stem = re.sub(r"[_]+", " ", stem).strip()
    if " - " in stem:
        stem = stem.split(" - ", 1)[1].strip() or stem
    return stem[:80] or "Untitled track"


def db_to_gain(db: float) -> float:
    return float(10 ** (db / 20.0))


def fmt_duration(seconds: float) -> str:
    seconds = max(0.0, float(seconds))
    minutes = int(seconds // 60)
    secs = seconds - minutes * 60
    return f"{minutes}:{secs:04.1f}"


def crop_audio(y: np.ndarray, sr: int, start: float, end: float) -> np.ndarray:
    a = max(0, int(round(start * sr)))
    b = min(len(y), int(round(end * sr)))
    if b <= a:
        return np.zeros((0, 2), dtype=np.float32)
    return ensure_stereo(y[a:b]).copy()
