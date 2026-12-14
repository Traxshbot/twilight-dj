from __future__ import annotations

import logging

import numpy as np

import audio_utils
import config
import runtime_setup

log = logging.getLogger(__name__)


def _board(plugins):
    runtime_setup.configure_runtime()
    from pedalboard import Pedalboard

    return Pedalboard(plugins)


def master_chain(y: np.ndarray, sr: int) -> np.ndarray:
    runtime_setup.configure_runtime()
    from pedalboard import HighpassFilter, Limiter, LowpassFilter, PeakFilter

    x = audio_utils.ensure_stereo(y)
    if len(x) == 0:
        return x
    board = _board(
        [
            HighpassFilter(cutoff_frequency_hz=24.0),
            LowpassFilter(cutoff_frequency_hz=19500.0),
            PeakFilter(cutoff_frequency_hz=80.0, gain_db=1.3, q=0.65),
            PeakFilter(cutoff_frequency_hz=420.0, gain_db=-0.6, q=1.1),
            PeakFilter(cutoff_frequency_hz=7200.0, gain_db=0.7, q=0.8),
            Limiter(threshold_db=-1.0, release_ms=120.0),
        ]
    )
    result = board(x.T.astype(np.float32), int(sr))
    return np.ascontiguousarray(result.T, dtype=np.float32)


def incoming_vocal_air(y: np.ndarray, sr: int) -> np.ndarray:
    """A short reverb/air pass for the incoming vocal/lead entrance."""
    runtime_setup.configure_runtime()
    from pedalboard import HighpassFilter, Reverb

    x = audio_utils.ensure_stereo(y)
    if len(x) < 32:
        return x
    board = _board(
        [
            HighpassFilter(cutoff_frequency_hz=110.0),
            Reverb(
                room_size=0.34,
                damping=0.72,
                wet_level=0.17,
                dry_level=0.88,
                width=0.7,
            ),
        ]
    )
    result = board(x.T.astype(np.float32), int(sr))
    return np.ascontiguousarray(result.T, dtype=np.float32)


def outgoing_vocal_echo(y: np.ndarray, sr: int, bpm: float) -> np.ndarray:
    """Delay → reverb beat tail for the outgoing vocal."""
    runtime_setup.configure_runtime()
    from pedalboard import Delay, LowpassFilter, Reverb

    x = audio_utils.ensure_stereo(y)
    if len(x) < 64:
        return x
    delay = max(0.12, min(0.9, 30.0 / max(60.0, bpm)))
    board = _board(
        [
            LowpassFilter(cutoff_frequency_hz=5200.0),
            Delay(delay_seconds=delay, feedback=0.32, mix=0.28),
            Reverb(
                room_size=0.55,
                damping=0.65,
                wet_level=0.28,
                dry_level=0.72,
                width=0.9,
            ),
        ]
    )
    result = board(x.T.astype(np.float32), int(sr))
    return np.ascontiguousarray(result.T, dtype=np.float32)


def outgoing_dark_filter(y: np.ndarray, sr: int, cutoff: float = 1300.0) -> np.ndarray:
    runtime_setup.configure_runtime()
    from pedalboard import LowpassFilter

    x = audio_utils.ensure_stereo(y)
    if len(x) < 32:
        return x
    board = _board([LowpassFilter(cutoff_frequency_hz=float(cutoff))])
    result = board(x.T.astype(np.float32), int(sr))
    return np.ascontiguousarray(result.T, dtype=np.float32)


def soft_clip(y: np.ndarray, ceiling: float = 0.98) -> np.ndarray:
    x = np.asarray(y, dtype=np.float32)
    peak = float(np.max(np.abs(x))) if len(x) else 0.0
    if peak > ceiling:
        x = x * (ceiling / peak)
    return np.tanh(x * 1.02) / np.tanh(1.02)
