from __future__ import annotations

import logging
import math
import re
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

import librosa
import numpy as np
import scipy.signal as ss

import audio_utils
import config
import metadata as audio_metadata

log = logging.getLogger(__name__)

MAJOR_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]
MINOR_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"]

CAMELOT_MAJOR = {
    "C": "8B",
    "C#": "3B",
    "D": "10B",
    "D#": "5B",
    "E": "12B",
    "F": "7B",
    "F#": "2B",
    "G": "9B",
    "G#": "4B",
    "A": "11B",
    "A#": "6B",
    "B": "1B",
}
CAMELOT_MINOR = {
    "C": "5A",
    "C#": "12A",
    "D": "7A",
    "D#": "2A",
    "E": "9A",
    "F": "4A",
    "F#": "11A",
    "G": "6A",
    "G#": "1A",
    "A": "8A",
    "A#": "3A",
    "B": "10A",
}

# Krumhansl-Schmuckler key profiles.
_MAJOR_PROFILE = np.array([6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88])
_MINOR_PROFILE = np.array([6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17])


@dataclass
class Segment:
    start: float
    end: float
    label: str
    energy: float

    def to_dict(self) -> dict[str, Any]:
        return {
            "start": round(float(self.start), 3),
            "end": round(float(self.end), 3),
            "label": self.label,
            "energy": round(float(self.energy), 3),
        }


@dataclass
class TrackAnalysis:
    id: str
    filename: str
    path: str
    title: str
    duration: float
    bpm: float
    beat_times: np.ndarray
    downbeat_times: np.ndarray
    bar_times: np.ndarray
    bar_energy: np.ndarray
    segments: list[Segment]
    key: str
    camelot: str
    camelot_number: int
    camelot_letter: str
    key_confidence: float
    mean_energy: float
    drop_times: list[float] = field(default_factory=list)
    artist: str = "LOCAL FILE"
    album: str = ""
    cover_url: str | None = None
    tag_format: str | None = None

    @property
    def bar_duration(self) -> float:
        return 240.0 / max(1.0, self.bpm)

    @property
    def deck(self) -> str:
        return "A"

    def segment_at(self, t: float) -> Segment | None:
        for seg in self.segments:
            if seg.start <= t < seg.end:
                return seg
        return self.segments[-1] if self.segments else None

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "filename": self.filename,
            "title": self.title,
            "artist": self.artist,
            "album": self.album,
            "cover_url": self.cover_url,
            "duration": round(float(self.duration), 3),
            "bpm": round(float(self.bpm), 3),
            "key": self.key,
            "camelot": self.camelot,
            "camelot_number": self.camelot_number,
            "camelot_letter": self.camelot_letter,
            "key_confidence": round(float(self.key_confidence), 4),
            "mean_energy": round(float(self.mean_energy), 4),
            "segments": [s.to_dict() for s in self.segments],
            "drop_times": [round(float(x), 3) for x in self.drop_times],
            "beat_count": int(len(self.beat_times)),
        }


@dataclass
class QuickAnalysis:
    """Fast party-mode analysis: no Basic Pitch, no full beat grid."""

    duration: float
    bpm: float
    key: str
    camelot: str
    key_confidence: float
    bar_duration: float
    drop_time: float
    entry_time: float
    outro_start: float
    mean_energy: float
    sections: list[dict[str, Any]] = field(default_factory=list)
    bar_energy: list[float] = field(default_factory=list)
    drop_bar: int = 0
    total_bars: int = 0
    outro_bar: int = 0

    def to_dict(self) -> dict[str, Any]:
        return {
            "duration": round(float(self.duration), 3),
            "bpm": round(float(self.bpm), 3),
            "key": self.key,
            "camelot": self.camelot,
            "key_confidence": round(float(self.key_confidence), 4),
            "bar_duration": round(float(self.bar_duration), 4),
            "drop_time": round(float(self.drop_time), 3),
            "entry_time": round(float(self.entry_time), 3),
            "outro_start": round(float(self.outro_start), 3),
            "mean_energy": round(float(self.mean_energy), 4),
            "sections": self.sections,
            "bar_energy": self.bar_energy,
            "drop_bar": self.drop_bar,
            "total_bars": self.total_bars,
            "outro_bar": self.outro_bar,
        }


def _fold_bpm(bpm: float) -> float:
    value = float(bpm)
    if not math.isfinite(value) or value <= 0:
        return 120.0
    while value < 78:
        value *= 2
    while value > 178:
        value /= 2
    return float(value)


def _comb_score(
    bpm: float,
    ol: np.ndarray,
    of: np.ndarray,
    sr: int,
    hop: int,
    phases: int,
    return_phase: bool = False,
) -> float | tuple[float, float]:
    period = 60.0 / max(1e-6, bpm) * sr / hop
    if period < 2.0:
        return (-1.0, 0.0) if return_phase else -1.0
    n = len(ol)
    positions_base = np.arange(0, n, period)
    best = -1.0
    best_phase = 0.0
    for phase in np.linspace(0, period, phases, endpoint=False):
        positions = phase + positions_base
        idx = np.clip(np.rint(positions).astype(np.int64), 0, n - 1)
        value = float(np.mean(ol[idx] + 0.35 * of[idx]))
        if value > best:
            best = value
            best_phase = float(phase)
    prior = math.exp(-0.5 * ((math.log2(max(1e-6, bpm) / 124.0)) / 0.55) ** 2)
    score = best * prior
    if return_phase:
        return float(score), best_phase
    return float(score)


def estimate_dance_tempo(y: np.ndarray, sr: int) -> tuple[float, np.ndarray, float] | None:
    """Tempo + phase for steady electronic material.

    The default librosa tracker is excellent for general music, but four-on-the-
    floor tracks with syncopated hats can get pulled into a triplet/half-time
    interpretation. A low-frequency onset comb search gives the kick-locked
    tempo that a DJ actually needs.
    """
    if len(y) < sr * 4:
        return None
    hop = 512
    try:
        sos = ss.butter(4, 180.0 / (sr / 2), btype="lowpass", output="sos")
        ylow = ss.sosfiltfilt(sos, y).astype(np.float32)
        onset_low = librosa.onset.onset_strength(y=ylow, sr=sr, hop_length=hop)
        onset_full = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
    except Exception:
        return None
    if len(onset_low) < 8:
        return None
    ol = onset_low / (float(np.max(onset_low)) + 1e-9)
    of = onset_full / (float(np.max(onset_full)) + 1e-9)
    candidates = np.arange(76.0, 174.0, 0.25)
    scores = np.asarray([_comb_score(float(bpm), ol, of, sr, hop, 20) for bpm in candidates])
    best_index = int(np.argmax(scores))
    best_bpm = float(candidates[best_index])
    best_score = float(scores[best_index])
    for bpm in np.arange(best_bpm - 0.6, best_bpm + 0.601, 0.02):
        value = _comb_score(float(bpm), ol, of, sr, hop, 36)
        if value > best_score:
            best_score = float(value)
            best_bpm = float(bpm)
    # A 120 BPM four-on-the-floor easily scores >0.6 with this metric.
    if best_score < 0.13:
        return None
    score, phase = _comb_score(best_bpm, ol, of, sr, hop, 160, return_phase=True)
    period = 60.0 / best_bpm * sr / hop
    n_frames = len(ol)
    positions = phase + np.arange(0, n_frames + period, period)
    positions = positions[(positions >= 0) & (positions < n_frames)]
    beat_times = positions * hop / sr
    if len(beat_times) < 4:
        return None
    return float(best_bpm), np.asarray(beat_times, dtype=np.float64), float(score)


def detect_key(y: np.ndarray, sr: int) -> tuple[str, str, int, str, float]:
    # Key signatures settle quickly; limiting to two minutes keeps analysis responsive.
    y_key = y[: min(len(y), int(120 * sr))]
    try:
        harmonic = librosa.effects.harmonic(y_key, margin=2.0)
        chroma = librosa.feature.chroma_cqt(
            y=harmonic,
            sr=sr,
            hop_length=2048,
            n_chroma=12,
            n_octaves=7,
        )
        chroma = np.mean(chroma, axis=1)
    except Exception:
        chroma = np.mean(librosa.feature.chroma_stft(y=y_key, sr=sr, n_fft=4096, hop_length=2048), axis=1)

    chroma = np.asarray(chroma, dtype=np.float64)
    if chroma.sum() <= 1e-9:
        return "Unknown", "N/A", 0, "", 0.0
    chroma = chroma / chroma.sum()

    best: tuple[float, int, str] | None = None
    for mode, profile in (("major", _MAJOR_PROFILE), ("minor", _MINOR_PROFILE)):
        profile = np.asarray(profile, dtype=np.float64)
        for root in range(12):
            rotated = np.roll(profile, root)
            if np.std(rotated) < 1e-9 or np.std(chroma) < 1e-9:
                corr = 0.0
            else:
                corr = float(np.corrcoef(rotated, chroma)[0, 1])
            if best is None or corr > best[0]:
                best = (corr, root, mode)
    assert best is not None
    corr, root, mode = best
    name = MAJOR_NAMES[root] if mode == "major" else MINOR_NAMES[root]
    camelot = CAMELOT_MAJOR[name] if mode == "major" else CAMELOT_MINOR[name]
    letter = camelot[-1]
    number = int(camelot[:-1])
    key_display = f"{name} {mode}"
    return key_display, camelot, number, letter, float(np.clip((corr + 1) / 2, 0, 1))


def _synthesize_beats(duration: float, bpm: float) -> tuple[np.ndarray, np.ndarray]:
    interval = 60.0 / max(40.0, bpm)
    beats = np.arange(0.0, max(0.0, duration), interval, dtype=np.float64)
    downbeats = beats[::4].copy()
    return beats, downbeats


def _choose_downbeat_phase(y: np.ndarray, sr: int, beat_times: np.ndarray) -> int:
    if len(beat_times) < 8:
        return 0
    try:
        stft = np.abs(librosa.stft(y, n_fft=2048, hop_length=512))
        freqs = librosa.fft_frequencies(sr=sr, n_fft=2048)
        low = np.sum(stft[freqs < 150.0], axis=0)
        onset = np.maximum(0.0, np.diff(low, prepend=low[0]))
        frames = librosa.time_to_frames(beat_times, sr=sr, hop_length=512)
        scores = []
        for phase in range(4):
            idx = frames[phase::4]
            idx = idx[(idx >= 0) & (idx < len(onset))]
            score = float(np.mean(onset[idx])) if len(idx) else 0.0
            scores.append(score)
        best = int(np.argmax(scores))
        if max(scores) - min(scores) < 1e-8:
            return 0
        return best
    except Exception:
        return 0


def _detect_segments(y: np.ndarray, sr: int, duration: float, beats: np.ndarray, downbeats: np.ndarray, bpm: float) -> tuple[list[Segment], np.ndarray, np.ndarray, float, list[float]]:
    bar_dur = 240.0 / max(1.0, bpm)
    if len(downbeats) >= 2:
        bar_starts = np.asarray(downbeats, dtype=np.float64)
        if bar_starts[0] > 0.3:
            bar_starts = np.concatenate([[0.0], bar_starts])
    else:
        n_bars = max(1, int(math.ceil(duration / bar_dur)))
        bar_starts = np.arange(n_bars, dtype=np.float64) * bar_dur
    n_bars = len(bar_starts)
    if n_bars == 0:
        return [Segment(0.0, duration, "groove", 0.5)], np.array([0.5]), np.array([0.0]), 0.5, []

    try:
        rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=512, center=True)[0]
        rms_times = librosa.frames_to_time(
            np.arange(len(rms)), sr=sr, hop_length=512
        )
    except Exception:
        rms = np.ones(1)
        rms_times = np.zeros(1)

    energies = []
    for i, start in enumerate(bar_starts):
        end = float(bar_starts[i + 1]) if i + 1 < n_bars else duration
        mask = (rms_times >= start) & (rms_times < end)
        if not np.any(mask):
            energies.append(0.0)
        else:
            energies.append(float(np.sqrt(np.mean(rms[mask] ** 2) + 1e-12)))
    energies = np.asarray(energies, dtype=np.float64)
    ref = float(np.percentile(energies, 92)) if len(energies) else 1.0
    if ref <= 1e-8:
        ref = 1.0
    norm = np.clip(energies / ref, 0.0, 1.0)
    # Smooth a little so a single quiet bar doesn't become a new section.
    if len(norm) >= 3:
        smoothed = norm.copy()
        smoothed[1:-1] = (norm[:-2] + norm[1:-1] * 2.0 + norm[2:]) / 4.0
        norm = smoothed

    labels: list[str] = []
    intro_end = 0
    limit = max(1, min(n_bars - 1, int(n_bars * 0.25)))
    for i in range(1, limit):
        if norm[i] > 0.55 and norm[min(i + 1, n_bars - 1)] > 0.50:
            intro_end = i
            break
    outro_start = n_bars
    for i in range(n_bars - 2, max(int(n_bars * 0.65), intro_end), -1):
        if norm[i] < 0.42 and norm[min(i + 1, n_bars - 1)] < 0.48:
            outro_start = i
            break
    if outro_start - intro_end < 2:
        outro_start = n_bars

    for i in range(n_bars):
        if i < intro_end:
            labels.append("intro")
        elif i >= outro_start:
            labels.append("outro")
        else:
            e = float(norm[i])
            prev = float(norm[i - 1]) if i > 0 else e
            nxt = float(norm[min(i + 1, n_bars - 1)])
            if e > 0.74:
                labels.append("drop")
            elif e < 0.30:
                labels.append("breakdown")
            elif e > 0.48 and (e > prev + 0.08 or e > 0.58) and nxt >= e * 0.85:
                labels.append("build")
            else:
                labels.append("groove")

    # If no drop was detected, promote the strongest 4-bar window.
    if "drop" not in labels and n_bars >= 4:
        win = min(4, n_bars)
        rolling = np.convolve(norm, np.ones(win) / win, mode="valid")
        start = int(np.argmax(rolling))
        for i in range(start, min(n_bars, start + win)):
            if labels[i] not in ("intro", "outro"):
                labels[i] = "drop"

    # Merge consecutive labels.
    segments: list[Segment] = []
    current = labels[0]
    current_start_idx = 0
    for i in range(1, n_bars + 1):
        if i == n_bars or labels[i] != current:
            start = float(bar_starts[current_start_idx])
            end = float(bar_starts[i]) if i < n_bars else duration
            if i == n_bars:
                end = min(duration, max(end, start + 0.2))
            if end > start:
                segments.append(
                    Segment(
                        start=start,
                        end=end,
                        label=current,
                        energy=float(np.mean(norm[current_start_idx:i])),
                    )
                )
            if i < n_bars:
                current = labels[i]
                current_start_idx = i

    # Drop extremely short fragments that can appear around a hard edit.
    segments = [s for s in segments if (s.end - s.start) >= 0.2]
    mean_energy = float(np.mean(norm)) if len(norm) else 0.0
    if not segments:
        segments = [Segment(0.0, duration, "groove", mean_energy)]

    drop_times = [s.start for s in segments if s.label == "drop"]
    bar_end_times = np.append(bar_starts, duration)
    return segments, norm, bar_end_times, mean_energy, drop_times


def analyze_track(
    path: str | Path,
    track_id: str,
    filename: str | None = None,
    progress: Callable[[float, str], None] | None = None,
) -> TrackAnalysis:
    path = Path(path)
    filename = filename or path.name
    tags = audio_metadata.extract_metadata(path)
    title = tags.get("tag_title") or audio_utils.display_title(filename)
    if tags.get("tag_artist"):
        artist = tags["tag_artist"]
    else:
        name_stem = re.sub(r"[_]+", " ", Path(filename).stem)
        artist = name_stem.split(" - ", 1)[0].strip() if " - " in name_stem else "LOCAL FILE"
    album = tags.get("album") or ""
    cover_url = tags.get("cover_url")
    tag_format = tags.get("tag_format")
    y, sr = audio_utils.read_audio(path, sr=config.ANALYSIS_SR, mono=True)
    y = np.asarray(y, dtype=np.float32).reshape(-1)
    duration = float(len(y) / sr)
    if config.MAX_TRACK_SECONDS > 0:
        duration = min(duration, config.MAX_TRACK_SECONDS)
        y = y[: int(duration * sr)]

    if duration < 1.0:
        raise ValueError("Audio is too short (minimum 1 second)")

    if progress:
        progress(0.1, f"Analyzing tempo / {title}")

    dance_tempo = estimate_dance_tempo(y, sr)
    if dance_tempo is not None:
        bpm, beat_times, _confidence = dance_tempo
        phase = _choose_downbeat_phase(y, sr, beat_times)
        downbeats = beat_times[phase::4]
    else:
        try:
            tempo, beat_frames = librosa.beat.beat_track(
                y=y, sr=sr, units="frames", trim=False
            )
            tempo_scalar = float(np.atleast_1d(tempo)[0])
            beat_times = librosa.frames_to_time(
                np.asarray(beat_frames, dtype=int), sr=sr, hop_length=512
            ).astype(np.float64)
        except Exception:
            tempo_scalar, beat_times = 120.0, np.array([], dtype=np.float64)

        if len(beat_times) >= 4:
            diffs = np.diff(beat_times)
            diffs = diffs[diffs > 0.12]
            if len(diffs):
                tempo_scalar = float(60.0 / np.median(diffs))
        bpm = _fold_bpm(tempo_scalar)
        if len(beat_times) < 8:
            beat_times, downbeats = _synthesize_beats(duration, bpm)
        else:
            phase = _choose_downbeat_phase(y, sr, beat_times)
            downbeats = beat_times[phase::4]

    if progress:
        progress(0.45, f"Detecting key / {title}")
    key, camelot, camelot_number, camelot_letter, confidence = detect_key(y, sr)
    if progress:
        progress(0.7, f"Finding segments / {title}")
    segments, bar_energy, bar_times, mean_energy, drops = _detect_segments(
        y, sr, duration, beat_times, downbeats, bpm
    )

    return TrackAnalysis(
        id=track_id,
        filename=filename,
        path=str(path),
        title=title,
        duration=duration,
        bpm=bpm,
        beat_times=np.asarray(beat_times, dtype=np.float64),
        downbeat_times=np.asarray(downbeats, dtype=np.float64),
        bar_times=np.asarray(bar_times, dtype=np.float64),
        bar_energy=np.asarray(bar_energy, dtype=np.float64),
        segments=segments,
        key=key,
        camelot=camelot,
        camelot_number=camelot_number,
        camelot_letter=camelot_letter,
        key_confidence=confidence,
        mean_energy=mean_energy,
        drop_times=drops,
        artist=artist,
        album=album,
        cover_url=cover_url,
        tag_format=tag_format,
    )


def quick_analyze(
    path: str | Path,
    progress: Callable[[float, str], None] | None = None,
) -> QuickAnalysis:
    """Fast BPM/key/drop analysis for the streaming party queue.

    This deliberately skips chroma-on-whole-track and Basic Pitch. It runs on
    the first ~60 seconds for tempo/key and a coarse full-track RMS envelope
    for the drop/outro boundaries. Typical cost is 2-5 seconds per track.
    """
    path = Path(path)
    if progress:
        progress(0.05, "Fast scan / loading audio")
    y, sr = audio_utils.read_audio(path, sr=config.ANALYSIS_SR, mono=True)
    y = np.asarray(y, dtype=np.float32).reshape(-1)
    duration = float(len(y) / sr)
    if duration < 1.0:
        raise ValueError("Audio is too short (minimum 1 second)")

    if progress:
        progress(0.25, "Fast scan / tempo")
    if duration > 90.0:
        start = int(min(max(0.0, duration * 0.22), max(0.0, duration - 65.0)) * sr)
        excerpt = y[start : start + int(min(65.0, duration) * sr)]
    else:
        excerpt = y
    dance = estimate_dance_tempo(excerpt, sr)
    if dance is not None:
        bpm = float(dance[0])
    else:
        try:
            tempo, _ = librosa.beat.beat_track(y=excerpt, sr=sr, units="frames", trim=False)
            bpm = _fold_bpm(float(np.atleast_1d(tempo)[0]))
        except Exception:
            bpm = 120.0
    bpm = float(np.clip(bpm, 60.0, 200.0))
    bar_duration = 240.0 / max(1e-6, bpm)

    if progress:
        progress(0.55, "Fast scan / key")
    key_excerpt = y[: int(min(duration, 60.0) * sr)]
    try:
        key, camelot, _number, _letter, confidence = detect_key(key_excerpt, sr)
    except Exception:
        key, camelot, confidence = "C major", "8B", 0.0

    if progress:
        progress(0.75, "Fast scan / drops")
    try:
        rms = librosa.feature.rms(y=y, frame_length=2048, hop_length=512)[0]
        frame_times = librosa.frames_to_time(
            np.arange(len(rms)), sr=sr, hop_length=512
        )
        smooth_window = max(1, int(2.5 * sr / 512))
        if len(rms) > smooth_window:
            kernel = np.ones(smooth_window, dtype=np.float32) / smooth_window
            smooth = np.convolve(rms, kernel, mode="same")
        else:
            smooth = rms.astype(np.float32)
        mean_energy = float(np.mean(smooth)) if len(smooth) else 0.0
        lo = int(len(smooth) * 0.12)
        hi = max(lo + 1, int(len(smooth) * 0.9))
        width = max(2, int(2.0 * sr / 512))
        best_rise = 0.0
        best_index = min(len(smooth) - 1, int(len(smooth) * 0.45))
        for i in range(lo, min(hi, len(smooth) - width)):
            rise = float(np.mean(smooth[i : i + width]) - np.mean(smooth[max(0, i - width) : i]))
            if rise > best_rise:
                best_rise = rise
                best_index = i
        drop_time = float(frame_times[best_index]) if best_index < len(frame_times) else duration * 0.45
    except Exception:
        mean_energy = 0.0
        drop_time = duration * 0.45
    drop_time = float(np.clip(drop_time, 0.0, max(0.0, duration - 2.0)))
    entry_time = max(0.0, drop_time - 8.0 * bar_duration)
    outro_start = max(drop_time + 4.0 * bar_duration, duration - 16.0 * bar_duration)
    outro_start = float(np.clip(outro_start, 0.0, max(0.0, duration - 1.0)))

    # Quantized structure map and bar energy for the AI ear. The synthetic
    # beat grid keeps the fast path cheap while still giving 8/16-bar anchors.
    beats, downbeats = _synthesize_beats(duration, bpm)
    try:
        segments, bar_energy, _bar_end_times, structure_energy, structure_drops = _detect_segments(
            y, sr, duration, beats, downbeats, bpm
        )
        if structure_drops:
            candidate = float(structure_drops[0])
            if 2.0 <= candidate <= duration - 2.0:
                drop_time = candidate
                entry_time = max(0.0, drop_time - 8.0 * bar_duration)
        total_bars = int(len(bar_energy))
        drop_bar = int(round(drop_time / max(1e-6, bar_duration)))
        outro_bar = int(round(outro_start / max(1e-6, bar_duration)))
        sections = [
            {
                "label": segment.label,
                "start": round(float(segment.start), 3),
                "end": round(float(segment.end), 3),
                "energy": round(float(segment.energy), 4),
                "bar_start": int(round(segment.start / max(1e-6, bar_duration))),
                "bar_end": int(round(segment.end / max(1e-6, bar_duration))),
            }
            for segment in segments
        ]
        mean_energy = float(structure_energy)
        if not sections:
            sections = [{"label": "groove", "start": 0.0, "end": round(duration, 3), "energy": mean_energy, "bar_start": 0, "bar_end": total_bars}]
    except Exception:
        total_bars = max(1, int(math.ceil(duration / max(1e-6, bar_duration))))
        drop_bar = int(round(drop_time / max(1e-6, bar_duration)))
        outro_bar = int(round(outro_start / max(1e-6, bar_duration)))
        sections = []
        bar_energy = []

    if progress:
        progress(1.0, "Fast scan complete")
    return QuickAnalysis(
        duration=duration,
        bpm=bpm,
        key=key,
        camelot=camelot,
        key_confidence=confidence,
        bar_duration=bar_duration,
        drop_time=drop_time,
        entry_time=entry_time,
        outro_start=outro_start,
        mean_energy=mean_energy,
        sections=sections,
        bar_energy=[round(float(value), 4) for value in bar_energy],
        drop_bar=drop_bar,
        total_bars=total_bars,
        outro_bar=outro_bar,
    )
