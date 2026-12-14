from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable

import numpy as np

import audio_utils
import config
import effects
import planning
import separation

log = logging.getLogger(__name__)

STEM_ROLE_MAP = {
    "vocals": "VOCAL",
    "drums": "DRUMS",
    "bass": "BASS",
    "other": "LEAD",
}

ProgressFn = Callable[[str, float, str], None]


def _smoothstep(x: np.ndarray) -> np.ndarray:
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3.0 - 2.0 * x)


def _ramp_array(n: int, t0: int, t1: int, v0: float, v1: float) -> np.ndarray:
    out = np.full(n, v0, dtype=np.float32)
    a = max(0, min(n, t0))
    b = max(a, min(n, t1))
    if b > a:
        out[a:b] = (v0 + (v1 - v0) * _smoothstep(np.linspace(0, 1, b - a, dtype=np.float32))).astype(np.float32)
    out[b:] = v1
    return out


def _source_slice(stem: np.ndarray, sr: int, start: float, end: float) -> np.ndarray:
    a = max(0, int(round(start * sr)))
    b = min(len(stem), int(round(end * sr)))
    if b <= a:
        return np.zeros((0, 2), dtype=np.float32)
    return audio_utils.ensure_stereo(stem[a:b]).copy()


def arrange_stem(stem: np.ndarray, plan: planning.TrackPlan, sr: int) -> np.ndarray:
    """Render one stem through the entrance → tempo ramp → body timeline."""
    track = plan.analysis
    total_n = max(1, int(round(plan.arrangement_duration * sr)))
    if len(stem) == 0 or float(np.max(np.abs(stem))) < 1e-6:
        return np.zeros((total_n, 2), dtype=np.float32)
    pieces: list[np.ndarray] = []

    if plan.incoming is not None and plan.entrance_duration > 0:
        entrance_src = _source_slice(
            stem,
            sr,
            plan.entry,
            plan.entry + plan.entrance_source_seconds,
        )
        if len(entrance_src):
            rate = max(0.35, min(2.8, plan.incoming.from_bpm / max(1e-6, track.bpm)))
            target_n = max(1, int(round(plan.entrance_duration * sr)))
            if float(np.max(np.abs(entrance_src))) < 1e-6:
                pieces.append(np.zeros((target_n, 2), dtype=np.float32))
            else:
                stretched = audio_utils.time_stretch(entrance_src, sr, rate)
                stretched = audio_utils.fit_length(stretched, target_n)
                pieces.append(audio_utils.fade_edges(stretched, sr, 0.004, 0.008))
        else:
            pieces.append(np.zeros((max(1, int(plan.entrance_duration * sr)), 2), dtype=np.float32))

    ramp_source_cursor = plan.entry + plan.entrance_source_seconds
    for target_bpm, duration in zip(plan.ramp_bpms, plan.ramp_durations):
        src_native_len = track.bar_duration
        source = _source_slice(stem, sr, ramp_source_cursor, ramp_source_cursor + src_native_len)
        ramp_source_cursor += src_native_len
        target_n = max(1, int(round(duration * sr)))
        if len(source) == 0:
            pieces.append(np.zeros((target_n, 2), dtype=np.float32))
            continue
        if float(np.max(np.abs(source))) < 1e-6:
            pieces.append(np.zeros((target_n, 2), dtype=np.float32))
            continue
        rate = max(0.35, min(2.8, target_bpm / max(1e-6, track.bpm)))
        stretched = audio_utils.time_stretch(source, sr, rate)
        stretched = audio_utils.fit_length(stretched, target_n)
        pieces.append(audio_utils.fade_edges(stretched, sr, 0.004, 0.006))

    body_start = plan.entry + plan.entrance_source_seconds + plan.ramp_source_seconds
    body = _source_slice(stem, sr, body_start, plan.end)
    body_n = max(0, int(round(plan.body_duration * sr)))
    if body_n > 0:
        body = audio_utils.fit_length(body, body_n)
        pieces.append(body)

    if not pieces:
        return np.zeros((total_n, 2), dtype=np.float32)
    if len(pieces) == 1:
        out = pieces[0]
    else:
        out = audio_utils.concat_chunks(pieces, sr, blend=0.005)
    out = audio_utils.fit_length(out, total_n)
    return out


def _gain_envelope(role: str, plan: planning.TrackPlan, sr: int) -> np.ndarray:
    n = max(1, int(round(plan.arrangement_duration * sr)))
    gain = np.ones(n, dtype=np.float32)
    if plan.incoming is not None:
        e = max(0, int(round(plan.entrance_duration * sr)))
        if e > 1:
            tr = plan.incoming
            swap = int(e * max(0.05, min(0.95, tr.swap_ratio)))
            bar_n = max(1, int(e / max(1, tr.overlap_bars)))
            if role in ("vocals", "other"):
                start_gain = 0.13 if role == "vocals" else 0.10
                gain *= _ramp_array(n, 0, int(e * 0.72), start_gain, 1.0)
            elif role == "drums":
                gain *= _ramp_array(n, max(0, swap - 2 * bar_n), max(1, swap), 0.0, 1.0)
                gain[: max(0, swap - 3 * bar_n)] = 0.0
            elif role == "bass":
                beat = max(1, int(60.0 / max(60.0, tr.from_bpm) * sr))
                gain *= _ramp_array(n, swap, swap + beat, 0.0, 1.0)
                gain[:swap] = 0.0
            else:
                gain *= _ramp_array(n, 0, int(e * 0.8), 0.05, 1.0)
            gain[: max(1, int(0.003 * sr))] *= np.linspace(0, 1, max(1, int(0.003 * sr)), dtype=np.float32)

    if plan.outgoing is not None and plan.outgoing_tail_seconds > 0:
        t = max(1, int(round(plan.outgoing_tail_seconds * sr)))
        start = max(0, n - t)
        tr = plan.outgoing
        swap = start + int(t * max(0.05, min(0.95, tr.swap_ratio)))
        bar_n = max(1, int(t / max(1, tr.overlap_bars)))
        if role == "bass":
            gain *= _ramp_array(n, swap, min(n, swap + max(1, int(0.06 * sr))), 1.0, 0.0)
        elif role == "drums":
            gain *= _ramp_array(n, max(start, swap - 2 * bar_n), swap, 1.0, 0.0)
        elif role == "vocals":
            gain *= _ramp_array(n, start + int(t * 0.10), start + int(t * 0.88), 1.0, 0.18)
        else:
            gain *= _ramp_array(n, start + int(t * 0.22), start + int(t * 0.88), 1.0, 0.0)
    gain[-max(1, int(0.005 * sr)) :] *= np.linspace(1, 0, max(1, int(0.005 * sr)), dtype=np.float32)
    return np.clip(gain, 0.0, 1.0)


def _add_block(out: np.ndarray, block: np.ndarray, start_sample: int) -> None:
    if len(block) == 0:
        return
    a = max(0, start_sample)
    b = min(len(out), start_sample + len(block))
    if b <= a:
        return
    src_a = a - start_sample
    out[a:b] += block[src_a : src_a + (b - a)]


@dataclass
class RenderResult:
    audio: np.ndarray
    sample_rate: int
    duration: float
    stem_activity: dict[str, list[dict]]
    warnings: list[str] = field(default_factory=list)


def _read_stem(manifest: dict, name: str, sr: int) -> np.ndarray | None:
    rel = manifest.get("stems", {}).get(name)
    if not rel:
        return None
    directory = Path(manifest.get("_directory", ""))
    path = directory / rel if str(directory) else Path(rel)
    if not path.exists():
        return None
    audio, file_sr = audio_utils.read_audio(path, sr=sr, mono=False)
    return audio_utils.ensure_stereo(audio)


def render_mix(
    plan: planning.MixPlan,
    stem_manifests: dict[str, dict],
    sr: int,
    report: ProgressFn | None = None,
) -> RenderResult:
    duration = float(plan.duration)
    total_n = int(math.ceil((duration + config.MIX_TAIL_SECONDS) * sr))
    if total_n <= 0:
        raise ValueError("Mix duration is empty")
    out = np.zeros((total_n, 2), dtype=np.float32)
    activity: dict[str, list[dict]] = {"VOCAL": [], "DRUMS": [], "BASS": [], "LEAD": []}
    warnings: list[str] = []

    for ti, track_plan in enumerate(plan.tracks):
        track = track_plan.analysis
        manifest = stem_manifests.get(track.id)
        if not manifest:
            warnings.append(f"No stems for {track.title}")
            continue
        log.info(
            "Mixing track %d/%d: %s (%.1fs, deck %s)",
            ti + 1,
            len(plan.tracks),
            track.title,
            track_plan.arrangement_duration,
            track_plan.deck,
        )
        stem_names = [name for name in ("vocals", "drums", "bass", "other") if name in manifest.get("stems", {})]
        if not stem_names:
            warnings.append(f"No usable stems for {track.title}")
            continue
        fallback = bool(manifest.get("fallback")) or stem_names == ["other"]
        vocal_for_echo: np.ndarray | None = None

        for name in stem_names:
            if report:
                report(
                    "rendering",
                    0.70 + 0.23 * (ti / max(1, len(plan.tracks))),
                    f"Arranging {name} / {track.title}",
                )
            try:
                stem = _read_stem(manifest, name, sr)
                if stem is None or len(stem) == 0:
                    continue
                # Ignore near-silent bleed stems from Demucs (e.g. an
                # instrumental track has a nominally present but silent vocal stem).
                if name != "other" and float(np.max(np.abs(stem))) < 0.0015:
                    continue
                arranged = arrange_stem(stem, track_plan, sr)
                # Add air to the incoming vocal entrance.
                if name in ("vocals", "other") and track_plan.incoming is not None:
                    e_n = min(len(arranged), int(track_plan.entrance_duration * sr))
                    if e_n > 64:
                        arranged[:e_n] = effects.incoming_vocal_air(arranged[:e_n], sr)
                if name == "vocals" and track_plan.outgoing is not None:
                    vocal_for_echo = arranged.copy()
                gain = _gain_envelope(name, track_plan, sr)
                arranged *= gain[:, None]
                if fallback:
                    # Full-mix fallback still gets the generic transition shape.
                    warnings.append(
                        f"Demucs fallback for {track.title}: full mix used instead of isolated stems"
                    )
                intervals = audio_utils.detect_active_intervals(
                    arranged,
                    sr,
                    relative_threshold=0.055,
                    window=0.24,
                    hop=0.12,
                    min_gap=0.35,
                    absolute_floor=0.0035,
                )
                role = STEM_ROLE_MAP.get(name, "LEAD")
                for start, end in intervals:
                    if end - start < 0.1:
                        continue
                    activity[role].append(
                        {
                            "start": round(track_plan.start + start, 3),
                            "end": round(track_plan.start + min(end, track_plan.arrangement_duration), 3),
                            "track_deck": track_plan.deck,
                            "track_index": track_plan.index,
                        }
                    )
                start_sample = int(round(track_plan.start * sr))
                _add_block(out, arranged, start_sample)
            except Exception as exc:
                log.exception("Stem render failed %s / %s", track.title, name)
                warnings.append(f"Stem {name} failed for {track.title}: {type(exc).__name__}")

        # Outgoing vocal echo tail, intentionally allowed to run into the incoming track.
        if vocal_for_echo is not None and track_plan.outgoing is not None:
            try:
                tail_seconds = min(5.0, max(1.2, track_plan.outgoing_tail_seconds * 0.9))
                tail_n = min(len(vocal_for_echo), int(tail_seconds * sr))
                tail = vocal_for_echo[-tail_n:].copy()
                if float(np.max(np.abs(tail))) > 1e-4:
                    pad = np.zeros((int(2.5 * sr), 2), dtype=np.float32)
                    echo = effects.outgoing_vocal_echo(np.concatenate([tail, pad], axis=0), sr, track.bpm)
                    echo *= 0.52
                    echo_start = int(round((track_plan.arrangement_end - tail_seconds) * sr))
                    _add_block(out, echo, echo_start)
            except Exception as exc:
                log.exception("Echo tail failed for %s", track.title)
                warnings.append(f"Echo tail failed: {type(exc).__name__}: {exc}")

    # Trim near-silent buffer tail, then master.
    if report:
        report("rendering", 0.93, "Mastering / limiter")
    if len(out):
        raw_peak = float(np.max(np.abs(out)))
        if raw_peak > 1e-8:
            out *= min(1.0, 10 ** (-3.0 / 20.0) / raw_peak)
    try:
        out = effects.master_chain(out, sr)
    except Exception as exc:
        warnings.append(f"Master chain unavailable: {type(exc).__name__}")
    out = audio_utils.peak_normalize(out, -1.0)
    # Trim to the final audible tail, preserving 150 ms.
    mono_peak = np.max(np.abs(out), axis=1) if len(out) else np.zeros(1)
    audible = np.flatnonzero(mono_peak > 1e-4)
    if len(audible):
        end_n = min(len(out), int(audible[-1] + 0.15 * sr))
        out = out[:end_n]
    final_duration = float(len(out) / sr)
    for role in activity:
        activity[role].sort(key=lambda x: (x["start"], x["end"]))
    return RenderResult(
        audio=out,
        sample_rate=sr,
        duration=final_duration,
        stem_activity=activity,
        warnings=warnings,
    )
