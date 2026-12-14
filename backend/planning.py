from __future__ import annotations

import logging
import math
from dataclasses import dataclass, field
from typing import Any, Iterable

import numpy as np

import config
from analysis import TrackAnalysis

log = logging.getLogger(__name__)


@dataclass
class TransitionPlan:
    index: int
    from_index: int
    to_index: int
    from_id: str
    to_id: str
    from_deck: str
    to_deck: str
    style: str
    actions: list[str]
    overlap_bars: int
    overlap_seconds: float
    from_bpm: float
    to_bpm: float
    start: float = 0.0
    end: float = 0.0
    swap_ratio: float = 0.55
    tempo_return_end: float = 0.0

    @property
    def swap_time(self) -> float:
        return self.start + self.overlap_seconds * self.swap_ratio

    def to_dict(self) -> dict[str, Any]:
        return {
            "index": self.index,
            "from_track": self.from_index,
            "to_track": self.to_index,
            "from_id": self.from_id,
            "to_id": self.to_id,
            "from_deck": self.from_deck,
            "to_deck": self.to_deck,
            "style": self.style,
            "actions": self.actions,
            "bars": self.overlap_bars,
            "start": round(float(self.start), 3),
            "end": round(float(self.end), 3),
            "duration": round(float(self.overlap_seconds), 3),
            "swap_time": round(float(self.swap_time), 3),
            "from_bpm": round(float(self.from_bpm), 3),
            "to_bpm": round(float(self.to_bpm), 3),
            "stretch_ratio": round(float(self.from_bpm / max(1e-6, self.to_bpm)), 5),
            "tempo_return_end": round(float(self.tempo_return_end), 3),
        }


@dataclass
class TrackPlan:
    index: int
    analysis: TrackAnalysis
    deck: str
    entry: float
    end: float
    start: float
    entrance_bars: int
    ramp_bars: int
    entrance_source_seconds: float
    ramp_source_seconds: float
    body_source_seconds: float
    entrance_duration: float
    ramp_bpms: list[float]
    ramp_durations: list[float]
    body_duration: float
    arrangement_duration: float
    outgoing_bars: int
    outgoing_tail_seconds: float
    bpm_segments: list[tuple[float, float, float]] = field(default_factory=list)
    incoming: TransitionPlan | None = None
    outgoing: TransitionPlan | None = None

    @property
    def arrangement_end(self) -> float:
        return self.start + self.arrangement_duration

    @property
    def deck_label(self) -> str:
        return self.deck

    def to_dict(self) -> dict[str, Any]:
        a = self.analysis
        return {
            "index": self.index,
            "id": a.id,
            "filename": a.filename,
            "title": a.title,
            "artist": a.artist,
            "album": a.album,
            "cover_url": a.cover_url,
            "deck": self.deck,
            "duration": round(a.duration, 3),
            "bpm": round(a.bpm, 3),
            "key": a.key,
            "camelot": a.camelot,
            "key_confidence": round(a.key_confidence, 4),
            "mean_energy": round(a.mean_energy, 4),
            "segments": [s.to_dict() for s in a.segments],
            "drop_times": [round(x, 3) for x in a.drop_times],
            "entry_source": round(self.entry, 3),
            "end_source": round(self.end, 3),
            "mix_start": round(self.start, 3),
            "mix_end": round(self.arrangement_end, 3),
            "entrance_seconds": round(self.entrance_duration, 3),
            "ramp_seconds": round(sum(self.ramp_durations), 3),
            "bars": round(self.arrangement_duration / max(1e-6, a.bar_duration), 2),
            "outgoing_bars": self.outgoing_bars,
            "outgoing_tail_seconds": round(self.outgoing_tail_seconds, 3),
            "bpm_segments": [
                [round(float(a), 3), round(float(b), 3), round(float(c), 3)]
                for a, b, c in self.bpm_segments
            ],
        }


@dataclass
class MixPlan:
    tracks: list[TrackPlan]
    transitions: list[TransitionPlan]
    duration: float
    master_bpm: float

    def track_by_id(self, track_id: str) -> TrackPlan | None:
        for t in self.tracks:
            if t.analysis.id == track_id:
                return t
        return None


# ---------------------------------------------------------------------------
# Playlist ordering
# ---------------------------------------------------------------------------


def camelot_distance(a: TrackAnalysis, b: TrackAnalysis) -> int:
    if a.camelot == b.camelot:
        return 0
    if a.camelot_number == b.camelot_number:
        return 1  # relative major/minor
    if a.camelot_letter == b.camelot_letter:
        diff = abs(a.camelot_number - b.camelot_number)
        wheel = min(diff, 12 - diff)
        return wheel
    diff = abs(a.camelot_number - b.camelot_number)
    wheel = min(diff, 12 - diff)
    return int(min(6, wheel + 1))


def transition_cost(a: TrackAnalysis, b: TrackAnalysis) -> float:
    key_cost = camelot_distance(a, b)
    bpm_ratio = abs(a.bpm - b.bpm) / max(1.0, a.bpm, b.bpm)
    energy_delta = abs(a.mean_energy - b.mean_energy)
    cost = key_cost * 3.0 + bpm_ratio * 30.0 + energy_delta * 0.8
    if bpm_ratio > 0.08:
        cost += 4.0
    if bpm_ratio > 0.16:
        cost += 8.0
    return float(cost)


def sort_tracks(tracks: list[TrackAnalysis]) -> list[TrackAnalysis]:
    n = len(tracks)
    if n <= 1:
        return list(tracks)
    if n > 14:
        # Greedy nearest-neighbour for very large crates.
        remaining = list(tracks)
        current = max(remaining, key=lambda t: t.mean_energy)
        ordered = [current]
        remaining.remove(current)
        while remaining:
            nxt = min(remaining, key=lambda t: transition_cost(current, t))
            ordered.append(nxt)
            remaining.remove(nxt)
            current = nxt
        return ordered

    # Held-Karp dynamic programming over every possible starting track.
    best_cost = math.inf
    best_path: list[int] = []
    n = len(tracks)
    for start in range(n):
        dp: dict[tuple[int, int], tuple[float, int]] = {(1 << start, start): (0.0, -1)}
        for mask in range(1, 1 << n):
            if not mask & (1 << start):
                continue
            for last in range(n):
                key = (mask, last)
                if key not in dp:
                    continue
                cost_so_far, _ = dp[key]
                for nxt in range(n):
                    if mask & (1 << nxt):
                        continue
                    new_mask = mask | (1 << nxt)
                    new_cost = cost_so_far + transition_cost(tracks[last], tracks[nxt])
                    new_key = (new_mask, nxt)
                    if new_key not in dp or new_cost < dp[new_key][0]:
                        dp[new_key] = (new_cost, last)
        full = (1 << n) - 1
        for last in range(n):
            key = (full, last)
            if key in dp and dp[key][0] < best_cost:
                best_cost = dp[key][0]
                path = []
                mask = full
                cur = last
                while cur != -1:
                    path.append(cur)
                    _, prev = dp[(mask, cur)]
                    mask ^= 1 << cur
                    cur = prev
                best_path = list(reversed(path))
    if best_path:
        return [tracks[i] for i in best_path]
    return list(tracks)


# ---------------------------------------------------------------------------
# Timing / structure planning
# ---------------------------------------------------------------------------


def _clampf(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _nearest_downbeat(track: TrackAnalysis, target: float, prefer_before: bool = True) -> float:
    dbs = np.asarray(track.downbeat_times, dtype=np.float64)
    if len(dbs) == 0:
        return max(0.0, target)
    if prefer_before:
        candidates = dbs[dbs <= target + 0.15]
        if len(candidates):
            return float(candidates[-1])
        return float(dbs[0])
    candidates = dbs[dbs >= target - 0.15]
    if len(candidates):
        return float(candidates[0])
    return float(dbs[-1])


def _track_end(track: TrackAnalysis, is_last: bool) -> float:
    if is_last:
        return float(track.duration)
    dbs = np.asarray(track.downbeat_times, dtype=np.float64)
    if len(dbs) == 0:
        return float(track.duration)
    last = float(dbs[-1])
    if last <= 2.0:
        return float(track.duration)
    return max(1.0, min(track.duration, last))


def _track_entry(track: TrackAnalysis, index: int, end: float) -> float:
    if index == 0:
        return 0.0
    bar = track.bar_duration
    fallback = 0.0
    if track.drop_times:
        fallback = max(0.0, track.drop_times[0] - config.TRANSITION_BARS * bar)
    elif track.segments:
        intro = next((s for s in track.segments if s.label == "intro"), None)
        if intro is not None:
            fallback = max(0.0, intro.end)
    fallback = _clampf(fallback, 0.0, max(0.0, end - 4 * bar))
    entry = _nearest_downbeat(track, fallback, prefer_before=True)
    entry = _clampf(entry, 0.0, max(0.0, end - 2 * bar))
    if end - entry < 2 * bar:
        entry = max(0.0, end - 2 * bar)
    return entry


def _ramp_targets(from_bpm: float, to_bpm: float, bars: int) -> list[float]:
    if bars <= 0:
        return []
    return [
        float(from_bpm + (to_bpm - from_bpm) * ((i + 1) / bars))
        for i in range(bars)
    ]


def build_mix_plan(tracks: list[TrackAnalysis]) -> MixPlan:
    if not tracks:
        raise ValueError("No tracks to mix")
    ordered = sort_tracks(tracks)
    ends = [_track_end(t, idx == len(ordered) - 1) for idx, t in enumerate(ordered)]
    entries = [_track_entry(t, idx, ends[idx]) for idx, t in enumerate(ordered)]

    plans: list[TrackPlan] = []
    transitions: list[TransitionPlan] = []
    prev_tail_bars = 0
    prev_tail_seconds = 0.0
    prev_plan: TrackPlan | None = None

    for i, track in enumerate(ordered):
        bar = track.bar_duration
        entry = entries[i]
        end = ends[i]
        available_bars = max(1, int(math.floor((end - entry) / bar)))

        entrance_bars = prev_tail_bars if i > 0 else 0
        entrance_source_seconds = entrance_bars * bar
        entrance_duration = prev_tail_seconds if i > 0 else 0.0
        # Leave at least one native bar for the body unless the track is very short.
        max_ramp = max(0, available_bars - entrance_bars - 1)
        ramp_bars = min(config.TEMPO_RETURN_BARS, max_ramp) if i > 0 else 0
        ramp_source_seconds = ramp_bars * bar
        body_start_source = entry + entrance_source_seconds + ramp_source_seconds
        if body_start_source > end:
            excess_bars = math.ceil((body_start_source - end) / bar)
            ramp_bars = max(0, ramp_bars - excess_bars)
            ramp_source_seconds = ramp_bars * bar
            body_start_source = entry + entrance_source_seconds + ramp_source_seconds
        body_source_seconds = max(0.0, end - body_start_source)
        body_duration = body_source_seconds

        prev_bpm = ordered[i - 1].bpm if i > 0 else track.bpm
        ramp_bpms = _ramp_targets(prev_bpm, track.bpm, ramp_bars)
        ramp_durations = [240.0 / max(1e-6, bpm) for bpm in ramp_bpms]

        total = entrance_duration + sum(ramp_durations) + body_duration
        start_global = 0.0 if prev_plan is None else prev_plan.start + prev_plan.arrangement_duration - prev_plan.outgoing_tail_seconds

        # Choose the outgoing transition span before constructing this track's
        # outgoing transition object. It must fit inside the native body.
        outgoing_bars = 0
        outgoing_tail_seconds = 0.0
        if i < len(ordered) - 1:
            next_track = ordered[i + 1]
            next_available = max(
                1, int(math.floor((ends[i + 1] - entries[i + 1]) / next_track.bar_duration))
            )
            available_native_body = max(0, int(math.floor(body_source_seconds / bar)))
            # Short edits should not spend most of their runtime in a transition.
            proportional_cap = max(
                1,
                int(math.floor(min(track.duration, next_track.duration) * 0.30 / max(0.2, bar))),
            )
            outgoing_bars = min(
                config.TRANSITION_BARS,
                available_native_body,
                max(1, next_available - 1),
                proportional_cap,
            )
            if outgoing_bars <= 0:
                outgoing_bars = min(1, available_native_body)
            outgoing_tail_seconds = outgoing_bars * bar
            if outgoing_bars > 0:
                # Make sure the fade doesn't leave the current track with no body.
                outgoing_tail_seconds = min(outgoing_tail_seconds, body_duration)

        bpm_segments: list[tuple[float, float, float]] = []
        if entrance_duration > 0:
            bpm_segments.append((0.0, entrance_duration, prev_bpm))
        cursor = entrance_duration
        for target_bpm, dur in zip(ramp_bpms, ramp_durations):
            bpm_segments.append((cursor, cursor + dur, target_bpm))
            cursor += dur
        if body_duration > 0:
            bpm_segments.append((cursor, cursor + body_duration, track.bpm))

        plan = TrackPlan(
            index=i,
            analysis=track,
            deck="A" if i % 2 == 0 else "B",
            entry=entry,
            end=end,
            start=start_global,
            entrance_bars=entrance_bars,
            ramp_bars=ramp_bars,
            entrance_source_seconds=entrance_source_seconds,
            ramp_source_seconds=ramp_source_seconds,
            body_source_seconds=body_source_seconds,
            entrance_duration=entrance_duration,
            ramp_bpms=ramp_bpms,
            ramp_durations=ramp_durations,
            body_duration=body_duration,
            arrangement_duration=total,
            outgoing_bars=outgoing_bars,
            outgoing_tail_seconds=outgoing_tail_seconds,
            bpm_segments=bpm_segments,
            incoming=None,
            outgoing=None,
        )

        if i > 0 and transitions:
            plan.incoming = transitions[-1]
            transitions[-1].end = start_global + entrance_duration
            transitions[-1].tempo_return_end = start_global + entrance_duration + sum(ramp_durations)
            transitions[-1].start = start_global
        plans.append(plan)

        if i < len(ordered) - 1:
            next_track = ordered[i + 1]
            from_seg = track.segment_at(end - min(bar, max(0.0, (end - entry) / 2)))
            to_seg = next_track.segment_at(entries[i + 1] + min(next_track.bar_duration, max(0.0, (ends[i + 1] - entries[i + 1]) / 2)))
            key_dist = camelot_distance(track, next_track)
            bpm_delta = abs(track.bpm - next_track.bpm)
            if key_dist <= 1 and bpm_delta <= 6:
                style = "harmonic_blend"
            elif bpm_delta > 6:
                style = "tempo_ride_swap"
            elif from_seg and from_seg.label == "outro" or to_seg and to_seg.label == "build":
                style = "vocal_push"
            else:
                style = "drop_swap"
            actions = [
                f"{outgoing_bars}-bar vocal/lead overlay",
                "drum hand-off on downbeat",
                "bass swap on strong beat",
                "echo/reverb tail on outgoing vocal",
            ]
            if outgoing_bars > 1:
                swap_bar = max(1, min(outgoing_bars - 1, int(round(outgoing_bars * 0.56))))
            else:
                swap_bar = 1
            swap_ratio = swap_bar / max(1, outgoing_bars)
            tr = TransitionPlan(
                index=len(transitions),
                from_index=i,
                to_index=i + 1,
                from_id=track.id,
                to_id=next_track.id,
                from_deck=plan.deck,
                to_deck="A" if (i + 1) % 2 == 0 else "B",
                style=style,
                actions=actions,
                overlap_bars=outgoing_bars,
                overlap_seconds=outgoing_tail_seconds,
                from_bpm=track.bpm,
                to_bpm=next_track.bpm,
                start=start_global + total - outgoing_tail_seconds,
                end=start_global + total,
                tempo_return_end=start_global + total,
                swap_ratio=swap_ratio,
            )
            transitions.append(tr)
            plan.outgoing = tr

        prev_plan = plan
        prev_tail_bars = outgoing_bars
        prev_tail_seconds = outgoing_tail_seconds

    # The final transition end already equals the previous track's end. Set the
    # incoming plan's start/end now that every start is known.
    for i, tr in enumerate(transitions):
        to_plan = plans[i + 1]
        tr.start = to_plan.start
        tr.end = to_plan.start + to_plan.entrance_duration
        tr.tempo_return_end = to_plan.start + to_plan.entrance_duration + sum(to_plan.ramp_durations)

    duration = max(p.arrangement_end for p in plans)
    if duration > config.MAX_MIX_SECONDS:
        raise ValueError(
            f"Estimated mix is {duration/60:.1f} min, above the configured safety ceiling. "
            "Trim the inputs or raise AI_DJ_MAX_MIX_SECONDS."
        )
    if duration < 2.0:
        raise ValueError("The planned mix is too short; provide longer tracks")

    return MixPlan(tracks=plans, transitions=transitions, duration=duration, master_bpm=plans[0].analysis.bpm)
