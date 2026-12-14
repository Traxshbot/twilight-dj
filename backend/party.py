from __future__ import annotations

import copy
import logging
import math
import re
import shutil
import threading
import time
import uuid
from collections import deque
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import numpy as np

import analysis
import audio_utils
import config
import metadata as audio_metadata
import runtime_setup
import separation

log = logging.getLogger(__name__)

STEM_NAMES = ("vocals", "drums", "bass", "other")


def _vocal_band_energy(path: str | Path) -> float:
    """Fraction of vocal-stem power in the 300 Hz-3 kHz intelligibility band."""
    try:
        import soundfile as sf

        data, sr = sf.read(str(path), always_2d=True, dtype="float32")
        if len(data) < 2048 or sr <= 0:
            return 0.0
        mono = data.mean(axis=1)
        frame = 2048
        hop = 1024
        if len(mono) < frame:
            return 0.0
        count = 1 + (len(mono) - frame) // hop
        window = np.hanning(frame).astype(np.float32)
        frames = np.lib.stride_tricks.as_strided(
            mono,
            shape=(count, frame),
            strides=(mono.strides[0] * hop, mono.strides[0]),
            writeable=False,
        )
        spectrum = np.abs(np.fft.rfft(frames * window, axis=1)) ** 2
        freqs = np.fft.rfftfreq(frame, 1.0 / sr)
        band = (freqs >= 300.0) & (freqs <= 3000.0)
        total = float(np.sum(spectrum))
        if total <= 1e-12 or not np.any(band):
            return 0.0
        return float(np.clip(np.sum(spectrum[:, band]) / total, 0.0, 1.0))
    except Exception:
        return 0.0


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


STYLE_NAMES = {
    1: "HARMONIC MASHUP",
    2: "LONG EQ BLEND",
    3: "TENSION BUILD & DROP SWAP",
    4: "DUB ECHO / FILTER WASH",
    5: "DOUBLE DROP / VINYL CUT",
}

_PITCH_CLASS = {
    "C": 0, "C#": 1, "DB": 1, "D": 2, "D#": 3, "EB": 3,
    "E": 4, "F": 5, "F#": 6, "GB": 6, "G": 7, "G#": 8,
    "AB": 8, "A": 9, "A#": 10, "BB": 10, "B": 11,
}


def _clamp(value: float, low: float = 0.0, high: float = 100.0) -> float:
    return max(low, min(high, value))


def _camelot_parts(value: str | None) -> tuple[int, str] | None:
    if not value:
        return None
    match = re.fullmatch(r"\s*(\d{1,2})\s*([ABab])\s*", value)
    if not match:
        return None
    return int(match.group(1)), match.group(2).upper()


def _camelot_fit(a: str | None, b: str | None) -> float:
    pa, pb = _camelot_parts(a), _camelot_parts(b)
    if pa is None or pb is None:
        return 0.0
    if pa == pb:
        return 1.0
    same_number = pa[0] == pb[0]
    same_letter = pa[1] == pb[1]
    number_gap = abs(pa[0] - pb[0])
    number_gap = min(number_gap, 12 - number_gap)
    if same_number:
        return 0.82
    if same_letter and number_gap == 1:
        return 0.9
    if same_letter and number_gap == 2:
        return 0.42
    if number_gap == 1:
        return 0.58
    return 0.12


def _pitch_class(key: str | None) -> int | None:
    if not key:
        return None
    token = key.strip().split()[0].upper().replace("♯", "#").replace("♭", "B")
    return _PITCH_CLASS.get(token)


def _pitch_shift(a: "PartyTrack", b: "PartyTrack") -> int:
    """Semitones to add to B's vocal so its root lands on A's root."""
    pa, pb = _pitch_class(a.key), _pitch_class(b.key)
    if pa is None or pb is None:
        return 0
    diff = (pa - pb) % 12
    if diff == 1:
        return 1
    if diff == 11:
        return -1
    return 0


def _history_penalty(history: list[int], style: int) -> int:
    if not history:
        return 0
    penalty = 0
    if history[-1] == style:
        penalty += 14
    if len(history) >= 2 and history[-2] == style:
        penalty += 7
    if len(history) >= 3 and history[-3] == style:
        penalty += 3
    return penalty


def _track_structure(track: "PartyTrack") -> list[str]:
    return [str(section.get("label", "groove")) for section in track.sections]


def build_transition_plan(session: "PartySession") -> dict | None:
    """AI ear: score two decks and choose one of five transition styles."""
    with session.lock:
        if not session.tracks or session.current_index + 1 >= len(session.tracks):
            return None
        current = session.tracks[session.current_index]
        incoming = session.tracks[session.current_index + 1]
        ear_mode = session.ear_mode
        mood = session.ear_mood
        manual_style = session.manual_style
        force_mashup = session.force_mashup
        history = list(session.transition_history)

    bpm_a = max(60.0, float(current.bpm or 120.0))
    bpm_b = max(60.0, float(incoming.bpm or bpm_a))
    ratio = bpm_b / bpm_a
    bpm_diff = abs(bpm_b - bpm_a) / bpm_a * 100.0
    half_time = abs(ratio - 0.5) < 0.045 or abs(ratio - 2.0) < 0.08
    effective_bpm_diff = 0.0 if half_time else bpm_diff

    harmonic_fit = _camelot_fit(current.camelot, incoming.camelot)
    pitch_shift = _pitch_shift(current, incoming)
    vocal_clash = float(current.vocal_band_energy or 0.0) >= 0.16
    energy_delta = float(incoming.mean_energy or 0.0) - float(current.mean_energy or 0.0)
    drop_segment = incoming.segments.get("drop") or {}
    vocal_ready = bool((drop_segment.get("stems") or {}).get("vocals"))
    segment_ready = bool(drop_segment)
    structure_a = _track_structure(current)
    structure_b = _track_structure(incoming)

    # Taste score: harmonic and rhythmic compatibility first, with vocal
    # protection as an absolute veto for a two-vocal mashup.
    mashup = 100.0
    mashup -= min(42.0, effective_bpm_diff * 3.6)
    mashup -= (1.0 - harmonic_fit) * 30.0
    mashup -= min(16.0, abs(energy_delta) * 22.0)
    if not segment_ready:
        mashup -= 18.0
    if not vocal_ready:
        mashup -= 12.0
    if vocal_clash:
        mashup = 0.0
    if force_mashup and not vocal_clash:
        mashup = max(mashup, 82.0)
    high_energy = float(current.mean_energy or 0.0) > 0.6 and float(incoming.mean_energy or 0.0) > 0.6
    if half_time and high_energy:
        mashup -= 8.0
    mashup = int(round(_clamp(mashup)))

    style_scores = {
        1: mashup,
        2: 62 + (25 if bpm_diff <= 5 else -18) + harmonic_fit * 12 + (8 if abs(energy_delta) < 0.12 else -24) + (5 if segment_ready else -8),
        3: 43 + max(0.0, energy_delta) * 58 + (12 if incoming.drop_bar > 0 else 0) + (9 if bpm_b >= 90 else 0) + (12 if incoming.mean_energy > 0.7 else 0) - (25 if vocal_clash else 0),
        4: 34 + (34 if bpm_diff > 6 else 0) + (38 if vocal_clash else 0) + (18 if current.mean_energy > 0.55 else 0) + (12 if harmonic_fit < 0.5 else 0),
        5: 30 + (40 if half_time else 28 if abs(ratio - 1.0) < 0.04 else 0) + (24 if high_energy else 0) + (10 if drop_segment else 0) - (16 if bpm_diff > 8 and not half_time else 0),
    }
    mood_bonus = {
        "smooth": {1: -5, 2: 18, 3: -12, 4: 2, 5: -15},
        "club": {1: 0, 2: 4, 3: 12, 4: 2, 5: 12},
        "mashup": {1: 18, 2: -5, 3: 4, 4: 0, 5: 6},
    }.get(mood if mood in ("smooth", "club", "mashup") else "club", {})
    for style_id in style_scores:
        style_scores[style_id] = _clamp(
            style_scores[style_id] + mood_bonus.get(style_id, 0) - _history_penalty(history, style_id)
        )
    if vocal_clash:
        style_scores[1] = 0.0
    if force_mashup and not vocal_clash:
        style_scores[1] = max(style_scores[1], 82.0)

    if manual_style in STYLE_NAMES:
        selected = int(manual_style)
        reason_code = "MANUAL ORDER"
    elif force_mashup and not vocal_clash:
        selected = 1
        reason_code = "FORCED MASHUP"
    elif not ear_mode and manual_style == 0:
        selected = 2
        reason_code = "AUTO EAR OFF / SAFE BLEND"
    else:
        selected = max(style_scores, key=lambda style_id: (style_scores[style_id], -style_id))
        reason_code = "AUTO EAR"
    if selected == 1 and vocal_clash:
        selected = 4
        reason_code = "VOCAL PROTECTION"

    if selected == 1:
        transition_bars = 24
        tease_bars = 8
        mashup_bars = 16
        handoff_bars = 4
        bass_swap_bar = 17
        actions = ["vocal tease", "pitch-locked mashup", "instrumental handoff"]
    elif selected == 2:
        transition_bars = 32 if mood == "smooth" else 16
        tease_bars = 4
        mashup_bars = 0
        handoff_bars = 4
        bass_swap_bar = 17 if transition_bars == 32 else 9
        actions = ["EQ blend", "bass swap", "high-pass outro"]
    elif selected == 3:
        transition_bars = 8
        tease_bars = 0
        mashup_bars = 0
        handoff_bars = 4
        bass_swap_bar = 4
        actions = ["4-bar loop", "HPF rise", "drop swap"]
    elif selected == 4:
        transition_bars = 16
        tease_bars = 0
        mashup_bars = 0
        handoff_bars = 8
        bass_swap_bar = 8
        actions = ["3/16 echo", "filter wash", "clean entry"]
    else:
        hard_cut = abs(ratio - 2.0) < 0.08 or (mood == "club" and abs(ratio - 1.0) < 0.025)
        transition_bars = 1 if hard_cut else 8
        tease_bars = 0
        mashup_bars = 0
        handoff_bars = 1 if hard_cut else 4
        bass_swap_bar = 1 if hard_cut else 5
        actions = ["vinyl brake" if hard_cut else "double drop", "instant drop", "hard handoff"]

    current_bars = max(2, int(round(float(current.duration or 0) / max(0.25, current.bar_duration))))
    lead_bars = min(transition_bars, max(2, current_bars - 1))
    drop_in_bars = max(1, int(round((float(incoming.drop_time or 0) - float(incoming.entry_time or 0)) / max(0.25, incoming.bar_duration))))
    drop_bar = int(incoming.drop_bar or round(float(incoming.drop_time or 0) / max(0.25, incoming.bar_duration)))
    outro_bar = int(current.outro_bar or round(float(current.outro_start or 0) / max(0.25, current.bar_duration)))

    style_name = STYLE_NAMES[selected]
    style_num = f"{selected:02d}"
    score = int(round(style_scores.get(selected, 0)))
    if selected == 1:
        taste = mashup
        decision = (
            f"AI EAR: [{style_num} // {style_name}] • TASTE: {taste}% "
            f"[{current.camelot or '—'} -> {incoming.camelot or '—'} // "
            f"{'HALF-TIME GROOVE' if half_time else 'HARMONIC LOCK'}]"
        )
        reason = f"{current.camelot or '—'} -> {incoming.camelot or '—'} / pitch {pitch_shift:+d} st"
    else:
        taste = score
        if selected == 4:
            reason = (
                f"BPM GAP +{bpm_diff:.0f}% & VOCAL PROTECTION"
                if bpm_diff > 6 and vocal_clash
                else f"BPM GAP +{bpm_diff:.0f}%" if bpm_diff > 6 else "FILTER WASH / CLEAN ENTRY"
            )
        elif selected == 2:
            reason = f"BPM LOCK {bpm_diff:.1f}% / BASS SWAP BAR {bass_swap_bar:02d}"
        elif selected == 3:
            reason = f"ENERGY {'RISE' if energy_delta >= 0 else 'DROP'} / 4-BAR BUILD / DROP SWAP"
        else:
            reason = "2x / DOUBLE DROP" if transition_bars > 1 else "VINYL CUT / INSTANT DROP"
        decision = f"AI EAR: [{style_num} // {style_name}] • REASON: {reason}"

    plan = {
        "style_id": selected,
        "style_name": style_name,
        "style_label": f"{style_num} // {style_name}",
        "style_scores": {str(k): int(round(v)) for k, v in style_scores.items()},
        "taste": taste,
        "mashup_score": mashup,
        "ear_mode": ear_mode,
        "mood": mood,
        "manual_style": manual_style,
        "force_mashup": force_mashup,
        "reason_code": reason_code,
        "reason": reason,
        "decision": decision,
        "ear_label": decision,
        "bpm_a": round(bpm_a, 3),
        "bpm_b": round(bpm_b, 3),
        "bpm_diff": round(bpm_diff, 3),
        "bpm_ratio": round(ratio, 4),
        "half_time": half_time,
        "harmonic_fit": round(harmonic_fit, 4),
        "camelot_a": current.camelot,
        "camelot_b": incoming.camelot,
        "pitch_shift": pitch_shift,
        "pitch_shift_cents": pitch_shift * 100,
        "vocal_clash": vocal_clash,
        "vocal_ready": vocal_ready,
        "segment_ready": segment_ready,
        "energy_delta": round(energy_delta, 4),
        "history_penalty": _history_penalty(history, selected),
        "transition_bars": transition_bars,
        "lead_bars": lead_bars,
        "tease_bars": tease_bars,
        "mashup_bars": mashup_bars,
        "handoff_bars": handoff_bars,
        "bass_swap_bar": bass_swap_bar,
        "echo_bars": 8 if selected == 4 else 0,
        "build_bars": 4 if selected == 3 else 0,
        "hard_cut": selected == 5 and transition_bars == 1,
        "double_drop": selected == 5 and transition_bars > 1,
        "drop_in_bars": drop_in_bars,
        "drop_bar": drop_bar,
        "outro_bar": outro_bar,
        "bar_duration": round(float(current.bar_duration or 0), 4),
        "next_bar_duration": round(float(incoming.bar_duration or 0), 4),
        "next_entry": round(float(incoming.entry_time or 0), 3),
        "next_drop": round(float(incoming.drop_time or 0), 3),
        "next_outro": round(float(incoming.outro_start or 0), 3),
        "structure_a": structure_a,
        "structure_b": structure_b,
        "actions": actions,
    }
    return plan


@dataclass
class PartyTrack:
    index: int
    title: str
    artist: str = "LOCAL FILE"
    album: str = ""
    cover_url: str | None = None
    source: str = "local"
    spotify_url: str | None = None
    path: Path | None = None
    duration: float = 0.0
    bpm: float = 124.0
    key: str = "—"
    camelot: str = "—"
    key_confidence: float = 0.0
    bar_duration: float = 240.0 / 124.0
    drop_time: float = 0.0
    entry_time: float = 0.0
    outro_start: float = 0.0
    mean_energy: float = 0.0
    audio_ready: bool = False
    prepared: bool = False
    status: str = "queued"  # queued | downloading | analyzing | preparing | ready | error
    progress: float = 0.0
    message: str = "Queued"
    error: str | None = None
    segments: dict[str, dict] = field(default_factory=dict)
    request_id: str | None = None
    requested_by: str | None = None
    telegram_user_id: int | None = None
    telegram_username: str | None = None
    telegram_chat_id: int | None = None
    telegram_message_id: int | None = None
    request_status: str = "approved"
    boost_voters: set[int] = field(default_factory=set)
    skip_voters: set[int] = field(default_factory=set)
    uid: str = field(default_factory=lambda: uuid.uuid4().hex[:12])
    sections: list[dict] = field(default_factory=list)
    bar_energy: list[float] = field(default_factory=list)
    drop_bar: int = 0
    total_bars: int = 0
    outro_bar: int = 0
    vocal_band_energy: float = 0.0

    def public(self, session_id: str) -> dict:
        audio_url = (
            f"/api/party/{session_id}/track/{self.index}/audio"
            if self.index >= 0 and self.audio_ready and self.path is not None and self.path.exists()
            else None
        )
        segments: dict[str, Any] = {}
        for kind, segment in self.segments.items():
            stems = {
                name: f"/api/party/{session_id}/segment/{self.index}/{kind}/{name}.wav"
                for name, rel in (segment.get("stems") or {}).items()
                if (Path(segment.get("_dir", "")) / rel).exists()
            }
            segments[kind] = {
                "start": segment.get("start"),
                "end": segment.get("end"),
                "duration": segment.get("duration"),
                "stems": stems,
            }
        return {
            "uid": self.uid,
            "index": self.index,
            "title": self.title,
            "artist": self.artist,
            "album": self.album,
            "cover_url": self.cover_url,
            "source": self.source,
            "spotify_url": self.spotify_url,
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
            "audio_ready": bool(audio_url),
            "prepared": bool(self.prepared),
            "status": self.status,
            "progress": round(float(self.progress), 4),
            "message": self.message,
            "error": self.error,
            "audio_url": audio_url,
            "segments": segments,
            "stem_urls": segments.get("drop", {}).get("stems", {}),
            "request_id": self.request_id,
            "requested_by": self.requested_by,
            "telegram_username": self.telegram_username,
            "request_status": self.request_status,
            "boost_votes": len(self.boost_voters),
            "skip_votes": len(self.skip_voters),
            "sections": self.sections,
            "drop_bar": self.drop_bar,
            "total_bars": self.total_bars,
            "outro_bar": self.outro_bar,
            "vocal_band_energy": round(float(self.vocal_band_energy), 4),
        }


class PartySession:
    def __init__(self, session_id: str, title: str, source: str = "local"):
        self.id = session_id
        self.title = title
        self.source = source
        self.tracks: list[PartyTrack] = []
        self.current_index = 0
        self.status = "preparing"
        self.crowd_locked = False
        self.pending_requests: list[PartyTrack] = []
        self.request_history: deque = deque(maxlen=20)
        self.error: str | None = None
        self.created_at = _now()
        self.updated_at = self.created_at
        self.logs: deque = deque(maxlen=240)
        self.lock = threading.Lock()
        self.ear_mode = True
        self.ear_mood = "club"
        self.manual_style = 0
        self.force_mashup = False
        self.transition_history: deque = deque(maxlen=12)
        self.last_transition: dict[str, Any] | None = None

    @property
    def directory(self) -> Path:
        return config.PARTY_DIR / self.id

    def add_log(self, message: str, level: str = "info") -> None:
        with self.lock:
            self.updated_at = _now()
            self.logs.append(
                {"time": self.updated_at, "level": level, "message": str(message)[:1200]}
            )

    def touch(self) -> None:
        with self.lock:
            self.updated_at = _now()

    def set_ear(
        self,
        *,
        mode: bool | None = None,
        mood: str | None = None,
        style: int | None = None,
        force_mashup: bool | None = None,
    ) -> None:
        with self.lock:
            if mode is not None:
                self.ear_mode = bool(mode)
                if self.ear_mode:
                    self.manual_style = 0
            if mood is not None and mood in ("smooth", "club", "mashup"):
                self.ear_mood = mood
            if style is not None:
                value = int(style)
                if value in STYLE_NAMES:
                    self.manual_style = value
                    self.ear_mode = False
                elif value == 0:
                    self.manual_style = 0
                    self.ear_mode = True
            if force_mashup is not None:
                self.force_mashup = bool(force_mashup)
                if self.force_mashup:
                    self.ear_mode = True
                    self.manual_style = 0
            self.updated_at = _now()
        self.add_log(
            "AI EAR settings: "
            f"{'AUTO' if self.ear_mode else 'MANUAL'} / {self.ear_mood} / "
            f"style {self.manual_style or 'AUTO'}{' / FORCE MASHUP' if self.force_mashup else ''}"
        )

    def _suggestion(self) -> dict | None:
        return build_transition_plan(self)

    def public(self) -> dict:
        suggestion = build_transition_plan(self)
        with self.lock:
            tracks = [track.public(self.id) for track in self.tracks]
            current = tracks[self.current_index] if tracks and self.current_index < len(tracks) else None
            nxt = tracks[self.current_index + 1] if tracks and self.current_index + 1 < len(tracks) else None
            ready_count = sum(1 for track in tracks if track["prepared"])
            audio_ready = sum(1 for track in tracks if track["audio_url"])
            ear = {
                "mode": self.ear_mode,
                "mood": self.ear_mood,
                "manual_style": self.manual_style,
                "force_mashup": self.force_mashup,
                "history": list(self.transition_history),
                "last_transition": self.last_transition,
            }
            return {
                "id": self.id,
                "title": self.title,
                "source": self.source,
                "status": self.status,
                "error": self.error,
                "created_at": self.created_at,
                "updated_at": self.updated_at,
                "current_index": self.current_index,
                "next_index": self.current_index + 1 if self.current_index + 1 < len(tracks) else None,
                "track_count": len(tracks),
                "ready_count": ready_count,
                "audio_ready_count": audio_ready,
                "can_start": any(track["audio_url"] for track in tracks),
                "tracks": tracks,
                "pending_requests": [track.public(self.id) for track in self.pending_requests],
                "crowd_locked": self.crowd_locked,
                "current_track": current,
                "next_track": nxt,
                "suggestion": suggestion,
                "transition": suggestion,
                "ear": ear,
                "logs": list(self.logs)[-100:],
            }


class PartyManager:
    def __init__(self) -> None:
        self.sessions: dict[str, PartySession] = {}
        self.lock = threading.Lock()
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="party-dj")
        self.download_executor = ThreadPoolExecutor(max_workers=2, thread_name_prefix="party-download")
        self._preparing: set[str] = set()
        self._downloads: dict[str, Future] = {}

    def new_id(self) -> str:
        return uuid.uuid4().hex[:12]

    def create(
        self,
        title: str,
        tracks: list[PartyTrack],
        source: str = "local",
        session_id: str | None = None,
    ) -> PartySession:
        session_id = session_id or uuid.uuid4().hex[:12]
        session = PartySession(session_id, title, source)
        session.tracks = tracks
        session.directory.mkdir(parents=True, exist_ok=True)
        session.add_log(f"Party session {session_id} created / {len(tracks)} tracks")
        with self.lock:
            self.sessions[session_id] = session
        self.executor.submit(self._prepare_session, session)
        return session

    def get(self, session_id: str) -> PartySession | None:
        with self.lock:
            return self.sessions.get(session_id)

    def remove(self, session_id: str) -> bool:
        with self.lock:
            session = self.sessions.pop(session_id, None)
        if session is None:
            return False
        import shutil

        shutil.rmtree(session.directory, ignore_errors=True)
        return True

    def advance(
        self,
        session_id: str,
        target: int | None = None,
        uid: str | None = None,
    ) -> PartySession | None:
        session = self.get(session_id)
        if session is None:
            return None
        previous_plan = build_transition_plan(session)
        with session.lock:
            previous_index = session.current_index
            matched = None
            if uid:
                matched = next((index for index, track in enumerate(session.tracks) if track.uid == uid), None)
            if matched is not None:
                session.current_index = matched
            elif target is not None and 0 <= target < len(session.tracks):
                session.current_index = target
            elif session.current_index + 1 < len(session.tracks):
                session.current_index += 1
            if session.current_index >= len(session.tracks) - 1:
                session.status = "live" if session.status != "error" else session.status
            advanced = session.current_index != previous_index
            if advanced and previous_plan is not None:
                session.transition_history.append(int(previous_plan["style_id"]))
                session.last_transition = previous_plan
                session.force_mashup = False
            session.updated_at = _now()
        session.add_log(f"Now playing queue slot {session.current_index + 1}/{len(session.tracks)}")
        if advanced and previous_plan is not None:
            session.add_log(
                f"AI EAR committed: {previous_plan['style_label']} / "
                f"{previous_plan['decision'].split('•')[-1].strip()}"
            )
        self._prepare_window_async(session)
        return session

    def live_session(self, session_id: str | None = None) -> PartySession | None:
        if session_id:
            return self.get(session_id)
        with self.lock:
            candidates = [
                session
                for session in self.sessions.values()
                if session.status not in ("error", "ended")
            ]
        if not candidates:
            return None
        return max(candidates, key=lambda session: session.created_at)

    @staticmethod
    def _reindex(session: PartySession) -> None:
        for index, track in enumerate(session.tracks):
            track.index = index

    def _insert_request(self, session: PartySession, track: PartyTrack) -> int:
        # Guest requests form a FIFO block directly after the current track,
        # ahead of the playlist. Boost is what moves one to the very front.
        position = 0
        if session.tracks:
            position = min(len(session.tracks), max(0, session.current_index + 1))
            while (
                position < len(session.tracks)
                and session.tracks[position].source == "telegram"
                and session.tracks[position].request_status == "approved"
            ):
                position += 1
        session.tracks.insert(position, track)
        self._reindex(session)
        track.request_status = "approved"
        track.status = "queued"
        track.message = "Crowd request queued / preparing"
        session.status = "live"
        session.updated_at = _now()
        return track.index

    @staticmethod
    def _limit_reached_locked(session: PartySession, user_id: int) -> bool:
        recent = [value for value in list(session.request_history)[-2:] if value is not None]
        return len(recent) >= 2 and all(value == user_id for value in recent)

    def can_submit(self, session: PartySession, user_id: int) -> bool:
        with session.lock:
            if self._limit_reached_locked(session, user_id):
                return False
            return len(session.tracks) + len(session.pending_requests) < config.MAX_PARTY_TRACKS

    def submit_request(
        self,
        session: PartySession,
        track: PartyTrack,
        *,
        user_id: int,
        username: str,
        chat_id: int,
        message_id: int | None,
    ) -> dict:
        if not self.can_submit(session, user_id):
            return {"status": "limit", "track": None}
        track.request_id = uuid.uuid4().hex[:10]
        track.requested_by = f"@{username}" if username else f"TG:{user_id}"
        track.telegram_user_id = user_id
        track.telegram_username = username
        track.telegram_chat_id = chat_id
        track.telegram_message_id = message_id
        track.source = "telegram"
        with session.lock:
            # Re-check under the lock so two rapid Telegram updates cannot both
            # pass the two-consecutive-request limit.
            if (
                self._limit_reached_locked(session, user_id)
                or len(session.tracks) + len(session.pending_requests) >= config.MAX_PARTY_TRACKS
            ):
                return {"status": "limit", "track": None}
            session.request_history.append(user_id)
            if session.crowd_locked:
                track.index = -1
                track.request_status = "pending"
                session.pending_requests.append(track)
                session.updated_at = _now()
                approved = False
            else:
                self._insert_request(session, track)
                approved = True
            position = track.index
        session.add_log(
            f"Telegram request {track.requested_by}: {track.artist} - {track.title} "
            f"{'queued' if approved else 'held for moderation'}"
        )
        if approved:
            self._submit_prepare(session, track, False)
        return {
            "status": "approved" if approved else "pending",
            "track": track.public(session.id),
            "position": position,
        }

    def approve_request(self, session: PartySession, request_id: str) -> dict | None:
        with session.lock:
            track = next((item for item in session.pending_requests if item.request_id == request_id), None)
            if track is None:
                return None
            session.pending_requests.remove(track)
            track.request_status = "approved"
            position = self._insert_request(session, track)
        session.add_log(f"Moderation approved {track.requested_by}: {track.title}")
        self._submit_prepare(session, track, False)
        return {"status": "approved", "track": track.public(session.id), "position": position}

    def reject_request(self, session: PartySession, request_id: str) -> dict | None:
        with session.lock:
            track = next((item for item in session.pending_requests if item.request_id == request_id), None)
            if track is None:
                return None
            session.pending_requests.remove(track)
            track.request_status = "rejected"
            session.updated_at = _now()
        session.add_log(f"Moderation rejected {track.requested_by}: {track.title}")
        return {"status": "rejected", "track": track.public(session.id)}

    def boost_request(self, session: PartySession, request_id: str, user_id: int) -> dict | None:
        with session.lock:
            pending = next((item for item in session.pending_requests if item.request_id == request_id), None)
            if pending is not None:
                if user_id in pending.boost_voters:
                    return {"status": "already", "count": len(pending.boost_voters)}
                pending.boost_voters.add(user_id)
                if session.pending_requests:
                    session.pending_requests.remove(pending)
                    session.pending_requests.insert(0, pending)
                session.updated_at = _now()
                return {"status": "pending-boosted", "count": len(pending.boost_voters)}
            track = next((item for item in session.tracks if item.request_id == request_id), None)
            if track is None or track.index == session.current_index:
                return {"status": "unavailable", "count": 0}
            if user_id in track.boost_voters:
                return {"status": "already", "count": len(track.boost_voters)}
            track.boost_voters.add(user_id)
            if track in session.tracks:
                session.tracks.remove(track)
                position = min(len(session.tracks), session.current_index + 1)
                session.tracks.insert(position, track)
                self._reindex(session)
            session.updated_at = _now()
            count = len(track.boost_voters)
        session.add_log(f"Boost x{count}: {track.requested_by} / {track.title}")
        return {"status": "boosted", "count": count, "position": track.index}

    def skip_request(self, session: PartySession, request_id: str, user_id: int) -> dict | None:
        with session.lock:
            pending = next((item for item in session.pending_requests if item.request_id == request_id), None)
            target = pending or next(
                (item for item in session.tracks if item.request_id == request_id), None
            )
            if target is None:
                return None
            if pending is None and target.index == session.current_index:
                return {"status": "current", "count": len(target.skip_voters), "removed": False}
            target.skip_voters.add(user_id)
            count = len(target.skip_voters)
            removed = count >= 3
            if removed:
                if pending is not None:
                    session.pending_requests.remove(pending)
                elif target in session.tracks:
                    session.tracks.remove(target)
                    self._reindex(session)
                target.request_status = "skipped"
            session.updated_at = _now()
        if removed:
            session.add_log(f"Crowd skip removed {target.title} ({count} votes)")
        return {"status": "removed" if removed else "vote", "count": count, "removed": removed}

    def set_crowd_lock(self, session: PartySession, enabled: bool) -> None:
        moving: list[PartyTrack] = []
        with session.lock:
            session.crowd_locked = bool(enabled)
            if not enabled:
                moving = list(session.pending_requests)
                session.pending_requests.clear()
                for track in moving:
                    track.request_status = "approved"
                    self._insert_request(session, track)
            session.updated_at = _now()
        session.add_log(f"Crowd moderation {'ON' if enabled else 'OFF'}")
        if not enabled:
            self._prepare_window_async(session)

    def set_ear(
        self,
        session: PartySession,
        *,
        mode: bool | None = None,
        mood: str | None = None,
        style: int | None = None,
        force_mashup: bool | None = None,
    ) -> None:
        session.set_ear(mode=mode, mood=mood, style=style, force_mashup=force_mashup)

    def shutdown(self) -> None:
        self.download_executor.shutdown(wait=False, cancel_futures=True)
        self.executor.shutdown(wait=False, cancel_futures=True)


    def _window_tracks(self, session: PartySession) -> list[tuple[int, PartyTrack]]:
        with session.lock:
            start = max(0, session.current_index)
            stop = min(len(session.tracks), start + config.PARTY_RETENTION_AHEAD + 1)
            return [(index, session.tracks[index]) for index in range(start, stop)]

    def _submit_prepare(self, session: PartySession, track: PartyTrack, is_first: bool) -> None:
        if track.status == "error":
            return
        if track.prepared and track.audio_ready and track.path is not None and track.path.exists():
            return
        with self.lock:
            if track.uid in self._preparing:
                return
        self.executor.submit(self._prepare_guarded, session, track, is_first)

    def _prepare_guarded(self, session: PartySession, track: PartyTrack, is_first: bool) -> None:
        if track.status == "error":
            return
        with self.lock:
            if track.uid in self._preparing:
                return
            self._preparing.add(track.uid)
        try:
            if track.prepared and track.audio_ready and track.path is not None and track.path.exists():
                return
            self._prepare_track(session, track, is_first)
        finally:
            with self.lock:
                self._preparing.discard(track.uid)

    def _prepare_window_async(self, session: PartySession) -> None:
        window = self._window_tracks(session)
        self._prefetch_downloads(session, [track for _, track in window])
        current = window[0][0] if window else -1
        for index, track in window:
            if track.status == "error":
                continue
            if track.prepared and track.audio_ready and track.path is not None and track.path.exists():
                continue
            self._submit_prepare(session, track, is_first=(index == current))

    def _prefetch_downloads(self, session: PartySession, tracks: list[PartyTrack]) -> None:
        with self.lock:
            for track in tracks:
                if track.source != "spotify" or track.audio_ready or track.status == "error":
                    continue
                if track.uid in self._downloads:
                    continue
                destination = session.directory / "tracks" / f"{track.index:02d}"
                self._downloads[track.uid] = self.download_executor.submit(
                    self._download_spotify_worker, session, track, destination
                )

    def _ensure_download(self, session: PartySession, track: PartyTrack) -> Future | None:
        with self.lock:
            future = self._downloads.get(track.uid)
        if future is None:
            self._prefetch_downloads(session, [track])
            with self.lock:
                future = self._downloads.get(track.uid)
        return future

    @staticmethod
    def _track_segment_dirs(track: PartyTrack) -> set[Path]:
        directories: set[Path] = set()
        for segment in track.segments.values():
            value = segment.get("_dir")
            if value:
                try:
                    directories.add(Path(value).resolve())
                except OSError:
                    pass
        return directories

    @staticmethod
    def _path_bytes(path: Path | None) -> int:
        if path is None:
            return 0
        try:
            return path.stat().st_size
        except OSError:
            return 0

    @staticmethod
    def _dir_bytes(path: Path) -> int:
        total = 0
        try:
            for item in path.rglob("*"):
                if item.is_file():
                    try:
                        total += item.stat().st_size
                    except OSError:
                        pass
        except OSError:
            pass
        return total

    def cleanup_party_assets(self) -> dict[str, int]:
        """Release played audio and keep only current + ``PARTY_RETENTION_AHEAD``.

        Sources for upcoming tracks are preserved, but their Demucs segment
        stems are staged on demand so a long queue cannot fill the disk.
        """
        stats = {
            "tracks_released": 0,
            "tracks_trimmed": 0,
            "files_deleted": 0,
            "segment_dirs_deleted": 0,
            "bytes_freed": 0,
        }
        with self.lock:
            sessions = list(self.sessions.values())
            preparing = set(self._preparing)

        release: list[tuple[PartySession, PartyTrack]] = []
        trim: list[tuple[PartySession, PartyTrack]] = []
        keep_paths: set[Path] = set()
        keep_dirs: set[Path] = set()
        release_paths: set[Path] = set()
        release_dirs: set[Path] = set()

        for session in sessions:
            with session.lock:
                current = session.current_index
                horizon = current + config.PARTY_RETENTION_AHEAD + 1
                for track in session.tracks:
                    path = track.path.resolve() if track.path else None
                    directories = self._track_segment_dirs(track)
                    busy = track.uid in preparing or track.status in ("downloading", "analyzing", "preparing")
                    if track.index < current:
                        if busy:
                            if path:
                                keep_paths.add(path)
                            keep_dirs.update(directories)
                        elif track.path is not None or track.segments or track.prepared or track.audio_ready:
                            release.append((session, track))
                            if path:
                                release_paths.add(path)
                            release_dirs.update(directories)
                    elif track.index >= horizon:
                        if path:
                            keep_paths.add(path)
                        if busy:
                            keep_dirs.update(directories)
                        elif track.prepared or track.segments or directories:
                            trim.append((session, track))
                            release_dirs.update(directories)
                    else:
                        if path:
                            keep_paths.add(path)
                        keep_dirs.update(directories)
                for track in session.pending_requests:
                    if track.path:
                        keep_paths.add(track.path.resolve())
                    keep_dirs.update(self._track_segment_dirs(track))

        release_paths -= keep_paths
        release_dirs -= keep_dirs

        deleted_dirs: set[Path] = set()
        cache_root = config.CACHE_DIR.resolve()
        for directory in release_dirs:
            try:
                directory.relative_to(cache_root)
            except ValueError:
                continue
            size = self._dir_bytes(directory)
            try:
                if directory.exists():
                    shutil.rmtree(directory)
                    stats["segment_dirs_deleted"] += 1
                    stats["bytes_freed"] += size
                deleted_dirs.add(directory)
            except OSError as exc:
                log.warning("Party GC could not remove segments %s: %s", directory, exc)

        deleted_paths: set[Path] = set()
        for path in release_paths:
            size = self._path_bytes(path)
            try:
                path.unlink(missing_ok=True)
                deleted_paths.add(path)
                stats["files_deleted"] += 1
                stats["bytes_freed"] += size
            except OSError as exc:
                log.warning("Party GC could not remove %s: %s", path, exc)

        for session, track in release:
            with session.lock:
                if track.index >= session.current_index:
                    continue
                path = track.path.resolve() if track.path else None
                if path is None or path in deleted_paths or path in keep_paths or not path.exists():
                    track.path = None
                    track.audio_ready = False
                directories = self._track_segment_dirs(track)
                if not any(directory.exists() and directory not in keep_dirs for directory in directories):
                    track.segments.clear()
                    track.prepared = False
                track.status = "played"
                track.progress = 1.0
                track.message = "Assets released / played"
                track.error = None
                stats["tracks_released"] += 1

        for session, track in trim:
            with session.lock:
                if track.index < session.current_index + config.PARTY_RETENTION_AHEAD + 1:
                    continue
                directories = self._track_segment_dirs(track)
                if any(directory.exists() and directory not in keep_dirs for directory in directories):
                    continue
                track.segments.clear()
                track.prepared = False
                if track.status == "ready":
                    track.status = "queued"
                track.progress = min(track.progress, 0.58)
                track.message = "Stems staged on demand"
                stats["tracks_trimmed"] += 1

        for session in sessions:
            with session.lock:
                live_paths = {
                    track.path.resolve()
                    for track in list(session.tracks) + list(session.pending_requests)
                    if track.path is not None
                }
            for folder_name in ("tracks", "telegram"):
                folder = session.directory / folder_name
                if not folder.exists():
                    continue
                for item in folder.rglob("*"):
                    if not item.is_file() or item.name == ".gitkeep":
                        continue
                    if item.resolve() in live_paths:
                        continue
                    size = self._path_bytes(item)
                    try:
                        item.unlink()
                        stats["files_deleted"] += 1
                        stats["bytes_freed"] += size
                    except OSError as exc:
                        log.warning("Party GC could not remove orphan %s: %s", item, exc)
                for item in sorted(
                    (entry for entry in folder.rglob("*") if entry.is_dir()),
                    key=lambda entry: len(entry.parts),
                    reverse=True,
                ):
                    try:
                        item.rmdir()
                    except OSError:
                        pass

        # Remove old segment cache directories that no live party track uses.
        segments_root = config.CACHE_DIR / "segments"
        cutoff = time.time() - 24 * 60 * 60
        if segments_root.exists():
            for directory in segments_root.iterdir():
                if not directory.is_dir() or directory.resolve() in keep_dirs:
                    continue
                try:
                    if directory.stat().st_mtime >= cutoff:
                        continue
                    size = self._dir_bytes(directory)
                    shutil.rmtree(directory)
                    stats["segment_dirs_deleted"] += 1
                    stats["bytes_freed"] += size
                except OSError as exc:
                    log.warning("Party GC could not sweep cache %s: %s", directory, exc)

        if any(stats.values()):
            log.info(
                "Party GC: released=%s trimmed=%s files=%s dirs=%s freed=%.1fMB",
                stats["tracks_released"],
                stats["tracks_trimmed"],
                stats["files_deleted"],
                stats["segment_dirs_deleted"],
                stats["bytes_freed"] / (1024 * 1024),
            )
        return stats

    def _prepare_session(self, session: PartySession) -> None:
        try:
            window = self._window_tracks(session)
            self._prefetch_downloads(session, [track for _, track in window])
            for offset, (_, track) in enumerate(window):
                if session.status == "error":
                    return
                if track.status == "error":
                    continue
                self._prepare_guarded(session, track, is_first=(offset == 0))
            with session.lock:
                session.status = "ready" if session.status != "error" else "error"
                session.updated_at = _now()
            session.add_log(
                f"Live window prepared: current + {config.PARTY_RETENTION_AHEAD} ahead"
            )
        except Exception as exc:
            log.exception("Party preparation failed: %s", exc)
            with session.lock:
                session.status = "error"
                session.error = f"{type(exc).__name__}: {exc}"
            session.add_log(f"Party preparation failed: {exc}", "error")

    def _prepare_track(self, session: PartySession, track: PartyTrack, is_first: bool) -> None:
        if track.source == "spotify" and not track.audio_ready:
            future = self._ensure_download(session, track)
            if future is not None:
                try:
                    future.result()
                except Exception:
                    track.status = "error"
                    track.message = "Fast download failed"
                    track.progress = 0.0
                    return
        if track.path is None or not track.path.exists():
            track.status = "error"
            track.error = "Audio file missing"
            session.add_log(f"{track.title}: audio missing", "error")
            return

        track.status = "analyzing"
        track.message = "Fast BPM / key / drop scan"
        track.progress = 0.05
        session.touch()

        def analysis_progress(fraction: float, message: str) -> None:
            track.progress = max(track.progress, min(0.55, 0.05 + fraction * 0.5))
            track.message = message
            session.touch()

        try:
            quick = analysis.quick_analyze(track.path, progress=analysis_progress)
        except Exception as exc:
            track.status = "error"
            track.error = f"Analysis failed: {exc}"
            track.message = track.error
            session.add_log(track.error, "error")
            return

        track.duration = quick.duration
        track.bpm = quick.bpm
        track.key = quick.key
        track.camelot = quick.camelot
        track.key_confidence = quick.key_confidence
        track.bar_duration = quick.bar_duration
        track.drop_time = quick.drop_time
        track.entry_time = quick.entry_time
        track.outro_start = quick.outro_start
        track.mean_energy = quick.mean_energy
        track.sections = quick.sections
        track.bar_energy = quick.bar_energy
        track.drop_bar = quick.drop_bar
        track.total_bars = quick.total_bars
        track.outro_bar = quick.outro_bar
        track.status = "preparing"
        track.message = "Transition window ready / staging stems"
        track.progress = 0.58
        session.add_log(
            f"{track.title}: {track.bpm:.1f} BPM · {track.key} / {track.camelot} · "
            f"drop {track.drop_time:.1f}s"
        )

        # The first track can start immediately; its outgoing audio is the
        # already-playing file. Prepare segment stems for every incoming track.
        if not is_first:
            bar = max(0.25, track.bar_duration)
            windows = {
                "drop": (
                    max(0.0, track.drop_time - 8.0 * bar),
                    min(track.duration, track.drop_time + 24.0 * bar),
                ),
                "outro": (
                    max(0.0, track.outro_start),
                    track.duration,
                ),
            }
            for kind, (start, end) in windows.items():
                if end - start < 2.0:
                    continue
                track.message = f"Demucs {kind} window · {start:.1f}-{end:.1f}s"
                session.add_log(f"{track.title}: Demucs {kind} window")
                segment_dir = separation.segment_cache_dir(track.path, start, end)

                def segment_progress(fraction: float, message: str) -> None:
                    track.progress = max(track.progress, 0.58 + 0.4 * min(1.0, fraction))
                    track.message = message
                    session.touch()

                try:
                    manifest = separation.separate_segment(
                        track.path,
                        start,
                        end,
                        segment_dir,
                        progress=segment_progress,
                    )
                    manifest["_dir"] = str(segment_dir)
                    stem_rel = (manifest.get("stems") or {}).get("vocals")
                    if stem_rel:
                        manifest["vocal_band_energy"] = _vocal_band_energy(segment_dir / stem_rel)
                        if kind == "outro" or not track.vocal_band_energy:
                            track.vocal_band_energy = float(manifest["vocal_band_energy"])
                    track.segments[kind] = manifest
                    if kind == "drop":
                        track.prepared = True
                        track.status = "ready"
                        track.progress = 0.94
                        track.message = "Drop stems ready / outro staging"
                        with session.lock:
                            if session.status not in ("error",):
                                session.status = "live"
                        session.add_log(f"{track.title}: drop stems ready")
                except Exception as exc:
                    session.add_log(f"Segment {kind} failed: {exc}", "error")
                    track.message = f"Segment {kind} unavailable"

        track.audio_ready = True
        track.prepared = True
        track.status = "ready"
        track.progress = 1.0
        track.message = "Ready / live queue"
        with session.lock:
            if session.status not in ("error",):
                session.status = "live"
            session.updated_at = _now()
        session.add_log(f"{track.title}: ready")
        session.touch()

    def _download_spotify_worker(
        self,
        session: PartySession,
        track: PartyTrack,
        destination: Path,
    ) -> None:
        track.status = "downloading"
        track.message = "Fast YouTube fetch / 192K MP3"
        track.progress = 0.02
        session.touch()
        try:
            from spotify_import import download_track

            destination.mkdir(parents=True, exist_ok=True)
            path = download_track(
                track.artist,
                track.title,
                destination,
                expected_duration=track.duration,
            )
            track.path = path
            track.audio_ready = True
            track.progress = 0.12
            track.message = "Downloaded / analyzing"
            track.error = None
            session.add_log(f"Fast download {track.title} → {path.name}")
            try:
                tags = audio_metadata.extract_metadata(path)
                if tags.get("cover_url") and not track.cover_url:
                    track.cover_url = tags["cover_url"]
                if tags.get("duration"):
                    track.duration = float(tags["duration"])
            except Exception:
                pass
        except Exception as exc:
            track.status = "error"
            track.error = f"Download failed: {exc}"
            track.message = track.error
            session.add_log(f"{track.title}: {track.error}", "error")
            raise


manager = PartyManager()
