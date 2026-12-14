from __future__ import annotations

import logging
import threading
import time
from pathlib import Path
from typing import Callable

import numpy as np

import config
import runtime_setup

log = logging.getLogger(__name__)

_MODEL = None
_MODEL_LOCK = threading.Lock()


def _get_model():
    global _MODEL
    if _MODEL is not None:
        return _MODEL
    with _MODEL_LOCK:
        if _MODEL is not None:
            return _MODEL
        runtime_setup.configure_runtime()
        logging.disable(logging.WARNING)
        try:
            import basic_pitch
            from basic_pitch.inference import Model

            log.info("Loading Basic Pitch ONNX model")
            _MODEL = Model(basic_pitch.ICASSP_2022_MODEL_PATH)
        finally:
            logging.disable(logging.NOTSET)
        return _MODEL


def transcribe_notes(
    audio_path: str | Path,
    stem: str,
    minimum_frequency: float | None = None,
    maximum_frequency: float | None = None,
    progress: Callable[[float, str], None] | None = None,
) -> list[dict]:
    """Run Spotify Basic Pitch via its ONNX model.

    Returns [{start, end, pitch, velocity}] in seconds relative to audio_path.
    """
    if not config.TRANSCRIBE:
        return []
    audio_path = Path(audio_path)
    if not audio_path.exists():
        return []
    if progress:
        progress(0.05, f"Transcribing {stem}")
    try:
        model = _get_model()
        logging.disable(logging.WARNING)
        try:
            from basic_pitch.inference import predict

            t0 = time.time()
            _model_output, _midi, note_events = predict(
                audio_path,
                model_or_model_path=model,
                onset_threshold=0.48,
                frame_threshold=0.30,
                minimum_note_length=55.0,
                minimum_frequency=minimum_frequency,
                maximum_frequency=maximum_frequency,
                multiple_pitch_bends=False,
                melodia_trick=True,
                midi_tempo=120.0,
            )
        finally:
            logging.disable(logging.NOTSET)
        log.info("Basic Pitch %s: %d notes in %.1fs", stem, len(note_events), time.time() - t0)
        notes: list[dict] = []
        for event in note_events:
            try:
                start, end, pitch, velocity, _bend = event
            except Exception:
                continue
            start = float(start)
            end = float(end)
            duration = end - start
            if duration < 0.035 or not np.isfinite(start) or not np.isfinite(end):
                continue
            pitch = int(round(float(pitch)))
            if pitch < 20 or pitch > 110:
                continue
            velocity = float(np.clip(float(velocity), 0.02, 1.0))
            notes.append(
                {
                    "start": round(max(0.0, start), 4),
                    "end": round(max(start + 0.01, end), 4),
                    "duration": round(max(0.01, duration), 4),
                    "pitch": pitch,
                    "velocity": round(velocity, 3),
                }
            )
        notes.sort(key=lambda n: (n["start"], n["pitch"]))
        if progress:
            progress(1.0, f"Basic Pitch {stem}: {len(notes)} notes")
        return notes
    except Exception as exc:
        log.exception("Basic Pitch failed for %s: %s", audio_path, exc)
        if progress:
            progress(1.0, f"Basic Pitch unavailable for {stem}")
        return []
