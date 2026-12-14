from __future__ import annotations

import json
import logging
import math
import time
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import numpy as np

import analysis
import archive
import audio_utils
import config
import cue
import mix_renderer
import planning
import runtime_setup
import separation
import transcription

log = logging.getLogger(__name__)

ProgressFn = Callable[[str, float, str], None]

STAGE_LABELS = {
    "queued": "QUEUED",
    "analysis": "ANALYSIS / BPM + KEY",
    "planning": "CAMELOT SORT / TRANSITION PLAN",
    "separation": "DEMUCS / STEM SPLIT",
    "transcription": "BASIC PITCH / MIDI",
    "rendering": "TRANSITION RENDER / MIXDOWN",
    "finalizing": "MASTER / EXPORT",
    "done": "COMPLETE",
    "error": "ERROR",
}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sub_progress(report: ProgressFn | None, stage: str, base: float, span: float):
    def inner(fraction: float, message: str) -> None:
        if report:
            report(stage, base + span * float(np.clip(fraction, 0.0, 1.0)), message)

    return inner


def _probe_stem(path: Path) -> float:
    """Quick RMS probe from a few windows; avoids loading a whole stem just to compare energies."""
    try:
        import soundfile as sf

        info = sf.info(str(path))
        if info.frames <= 0:
            return 0.0
        with sf.SoundFile(str(path)) as fh:
            positions = [0.15, 0.4, 0.65, 0.85]
            total = 0.0
            count = 0
            for pos in positions:
                frame = int(info.frames * pos)
                fh.seek(min(frame, max(0, info.frames - 1)))
                block = fh.read(min(5 * info.samplerate, max(1, info.frames - frame)), dtype="float32", always_2d=True)
                if len(block):
                    total += float(np.sqrt(np.mean(block**2) + 1e-12))
                    count += 1
            return total / max(1, count)
    except Exception:
        return 0.0


def _stem_full_path(manifest: dict, name: str) -> Path | None:
    rel = manifest.get("stems", {}).get(name)
    if not rel:
        return None
    directory = Path(manifest.get("_directory", ""))
    path = directory / rel if str(directory) else Path(rel)
    return path if path.exists() else None


def _note_cache_path(path: Path, min_freq: float | None, max_freq: float | None) -> Path:
    digest = audio_utils.file_sha256(path)
    key = f"{digest}-{min_freq}-{max_freq}".replace(".", "_")
    return config.CACHE_DIR / "notes" / f"{key}.json"


def _transcribe_cached(path: Path, stem: str, min_freq: float | None, max_freq: float | None):
    cache_path = _note_cache_path(path, min_freq, max_freq)
    if cache_path.exists():
        try:
            cached = json.loads(cache_path.read_text(encoding="utf-8"))
            if isinstance(cached, list):
                return cached
        except Exception:
            pass
    notes = transcription.transcribe_notes(path, stem, min_freq, max_freq)
    try:
        cache_path.parent.mkdir(parents=True, exist_ok=True)
        cache_path.write_text(json.dumps(notes), encoding="utf-8")
    except Exception:
        pass
    return notes


@dataclass
class SourceNotes:
    lead: list[dict]
    bass: list[dict]
    lead_stem: str
    warnings: list[str]


def transcribe_track(manifest: dict, progress: Callable[[float, str], None] | None = None) -> SourceNotes:
    warnings: list[str] = []
    paths = {name: _stem_full_path(manifest, name) for name in ("vocals", "other", "bass")}
    vocals_energy = _probe_stem(paths["vocals"]) if paths["vocals"] else 0.0
    other_energy = _probe_stem(paths["other"]) if paths["other"] else 0.0
    bass_energy = _probe_stem(paths["bass"]) if paths["bass"] else 0.0
    lead_name = "vocals" if vocals_energy >= max(config.LEAD_ENERGY_THRESHOLD, other_energy * 0.16) else "other"
    if not paths["bass"] and paths["other"]:
        # Fallback/full-mix mode: split the full transcription by register.
        lead_path = paths.get(lead_name) or paths.get("other")
        lead_notes = (
            _transcribe_cached(lead_path, "full mix", 32.0, 6000.0)
            if lead_path
            else []
        )
        if progress:
            progress(1.0, "MIDI extracted from full-mix fallback")
        split = [n for n in lead_notes if int(n["pitch"]) >= 48]
        bass_notes = [n for n in lead_notes if int(n["pitch"]) < 48]
        warnings.append("Demucs bass stem unavailable; bass notes inferred from the full mix.")
        return SourceNotes(lead=split, bass=bass_notes, lead_stem=lead_name, warnings=warnings)

    lead_notes: list[dict] = []
    bass_notes: list[dict] = []
    if progress:
        progress(0.1, f"Choosing lead stem: {lead_name.upper()}")
    lead_path = paths.get(lead_name)
    if lead_path:
        max_freq = 2400.0 if lead_name == "vocals" else 5000.0
        lead_notes = _transcribe_cached(lead_path, lead_name, 60.0, max_freq)
        if not lead_notes and lead_name == "vocals" and other_energy > config.LEAD_ENERGY_THRESHOLD and paths.get("other"):
            if progress:
                progress(0.55, "Vocals silent; transcribing OTHER stem")
            other_path = paths.get("other")
            if other_path:
                lead_notes = _transcribe_cached(other_path, "other", 60.0, 5000.0)
                lead_name = "other"
    if paths["bass"]:
        if progress:
            progress(0.6, "Transcribing bass stem")
        bass_notes = _transcribe_cached(paths["bass"], "bass", 28.0, 420.0)
    else:
        warnings.append("No bass stem available for MIDI transcription.")
    if not lead_notes and other_energy <= config.LEAD_ENERGY_THRESHOLD:
        warnings.append("No melodic stem produced notes.")
    if progress:
        progress(1.0, f"MIDI ready: {len(lead_notes)} lead / {len(bass_notes)} bass notes")
    return SourceNotes(lead=lead_notes, bass=bass_notes, lead_stem=lead_name, warnings=warnings)


def _map_source_time(
    t: float,
    plan: planning.TrackPlan,
    entrance_src_end: float,
    ramp_src_end: float,
    ramp_duration_total: float,
    global_ramp_end: float,
) -> float:
    entry = plan.entry
    if t <= entry:
        return plan.start
    if plan.entrance_source_seconds > 0 and t <= entrance_src_end:
        frac = (t - entry) / plan.entrance_source_seconds
        return plan.start + frac * plan.entrance_duration
    if plan.ramp_source_seconds > 0 and t <= ramp_src_end:
        if not plan.ramp_durations:
            return plan.start + plan.entrance_duration
        k = int((t - entrance_src_end) / max(1e-6, plan.analysis.bar_duration))
        k = max(0, min(k, len(plan.ramp_durations) - 1))
        chunk_source_start = entrance_src_end + k * plan.analysis.bar_duration
        offset = max(0.0, min(plan.analysis.bar_duration, t - chunk_source_start))
        before = sum(plan.ramp_durations[:k])
        return (
            plan.start
            + plan.entrance_duration
            + before
            + (offset / max(1e-6, plan.analysis.bar_duration)) * plan.ramp_durations[k]
        )
    if t >= plan.end:
        return plan.arrangement_end
    if plan.body_source_seconds > 0:
        return global_ramp_end + (t - ramp_src_end)
    return plan.arrangement_end


def map_track_notes(
    plan: planning.TrackPlan,
    source: SourceNotes,
    max_notes: int,
) -> list[dict]:
    bars = plan.analysis.bar_duration
    entrance_src_end = plan.entry + plan.entrance_source_seconds
    ramp_src_end = entrance_src_end + plan.ramp_source_seconds
    global_ramp_end = plan.start + plan.entrance_duration + sum(plan.ramp_durations)
    out: list[dict] = []
    all_notes = [(n, "lead") for n in source.lead] + [(n, "bass") for n in source.bass]
    for note, stem_role in all_notes:
        s = float(note["start"])
        e = float(note.get("end", s + note.get("duration", 0.1)))
        if e <= plan.entry or s >= plan.end:
            continue
        s = max(s, plan.entry)
        e = min(e, plan.end)
        if e - s < 0.025:
            continue
        gs = _map_source_time(s, plan, entrance_src_end, ramp_src_end, sum(plan.ramp_durations), global_ramp_end)
        ge = _map_source_time(e, plan, entrance_src_end, ramp_src_end, sum(plan.ramp_durations), global_ramp_end)
        gs = max(plan.start, min(plan.arrangement_end, gs))
        ge = max(gs + 0.02, min(plan.arrangement_end, ge))
        if ge - gs < 0.025:
            continue
        out.append(
            {
                "pitch": int(note["pitch"]),
                "start_time": round(float(gs), 4),
                "duration": round(float(ge - gs), 4),
                "velocity": round(float(note.get("velocity", 0.7)), 3),
                "track_deck": plan.deck,
                "track_index": plan.index,
                "stem": stem_role,
            }
        )
    out.sort(key=lambda n: (n["start_time"], n["pitch"]))
    if len(out) > max_notes:
        # Keep the strongest notes but preserve chronological order.
        strongest = sorted(out, key=lambda n: n["velocity"], reverse=True)[:max_notes]
        out = sorted(strongest, key=lambda n: (n["start_time"], n["pitch"]))
    return out


def _bpm_segments(plan: planning.MixPlan) -> list[tuple[float, float, float, int]]:
    segments: list[tuple[float, float, float, int]] = []
    for track in plan.tracks:
        for start, end, bpm in track.bpm_segments:
            segments.append((track.start + start, track.start + end, bpm, track.index))
    segments.sort(key=lambda s: (s[0], s[3]))
    return segments


def _bpm_at(t: float, segments: list[tuple[float, float, float, int]], fallback: float) -> float:
    # Later tracks win overlapping transition time; their entrance BPM matches
    # the outgoing track by construction.
    found: tuple[float, int] | None = None
    for start, end, bpm, index in segments:
        if start <= t <= end + 1e-7:
            if found is None or index > found[1] or (index == found[1] and start >= 0):
                found = (bpm, index)
    if found is not None:
        return found[0]
    if segments:
        if t < segments[0][0]:
            return segments[0][2]
        return segments[-1][2]
    return fallback


def _dominant_track(t: float, plan: planning.MixPlan) -> planning.TrackPlan:
    current = plan.tracks[0]
    for tr in plan.tracks:
        if tr.start <= t + 1e-7:
            current = tr
    return current


def build_grid(plan: planning.MixPlan, duration: float) -> dict:
    segments = _bpm_segments(plan)
    bpm_curve = [{"time": 0.0, "bpm": round(float(plan.master_bpm), 3)}]
    for start, end, bpm, _index in segments:
        t = max(0.0, min(duration, start))
        if bpm_curve and abs(bpm_curve[-1]["time"] - t) < 1e-4:
            bpm_curve[-1]["bpm"] = round(float(bpm), 3)
        else:
            bpm_curve.append({"time": round(t, 3), "bpm": round(float(bpm), 3)})

    seconds = int(math.floor(duration))
    bpm_per_second = []
    for second in range(seconds + 1):
        bpm_per_second.append(round(float(_bpm_at(second, segments, plan.master_bpm)), 3))

    beats: list[dict] = []
    bars: list[dict] = []
    dt = 0.01
    accumulated = 0.0
    next_beat = 1.0
    beat_number = 1
    last_time = 0.0
    bpm = _bpm_at(0.0, segments, plan.master_bpm)
    track = _dominant_track(0.0, plan)
    beats.append(
        {
            "time": 0.0,
            "bar": 1,
            "beat": 1,
            "bpm": round(float(bpm), 3),
            "track_deck": track.deck,
        }
    )
    bars.append(
        {
            "index": 1,
            "start": 0.0,
            "bpm": round(float(bpm), 3),
            "track_deck": track.deck,
        }
    )
    n_steps = int(max(1, math.ceil(duration / dt)))
    t = 0.0
    for _ in range(n_steps):
        t_next = min(duration, t + dt)
        step = t_next - t
        bpm = _bpm_at(t_next, segments, plan.master_bpm)
        accumulated += bpm / 60.0 * step
        while accumulated >= next_beat and t_next > 0:
            beat_number += 1
            frac = (next_beat - (accumulated - bpm / 60.0 * step)) / max(1e-9, bpm / 60.0 * step) if step > 0 else 0
            beat_time = max(last_time + 0.001, t + step * max(0.0, min(1.0, frac)))
            beat_in_bar = ((beat_number - 1) % 4) + 1
            bar_index = (beat_number - 1) // 4 + 1
            bpm_at_beat = _bpm_at(beat_time, segments, bpm)
            track = _dominant_track(beat_time, plan)
            beats.append(
                {
                    "time": round(float(beat_time), 3),
                    "bar": int(bar_index),
                    "beat": int(beat_in_bar),
                    "bpm": round(float(bpm_at_beat), 3),
                    "track_deck": track.deck,
                }
            )
            if beat_in_bar == 1:
                bars.append(
                    {
                        "index": int(bar_index),
                        "start": round(float(beat_time), 3),
                        "bpm": round(float(bpm_at_beat), 3),
                        "track_deck": track.deck,
                    }
                )
            next_beat += 1.0
        last_time = t_next
        t = t_next

    # Include the actual final boundary for the UI timeline.
    bpm_curve.append({"time": round(float(duration), 3), "bpm": bpm_per_second[-1] if bpm_per_second else round(plan.master_bpm, 3)})
    return {
        "bpm_curve": bpm_curve,
        "bpm_per_second": bpm_per_second,
        "beats": beats,
        "bars": bars,
    }


def build_zones(plan: planning.MixPlan, duration: float) -> list[dict]:
    zones: list[dict] = []
    cursor = 0.0
    for tr in plan.transitions:
        if tr.start > cursor + 0.01:
            preceding = plan.tracks[tr.from_index]
            zones.append(
                {
                    "type": f"deck_{preceding.deck.lower()}",
                    "deck": preceding.deck,
                    "start": round(cursor, 3),
                    "end": round(tr.start, 3),
                    "track": preceding.index,
                    "track_id": preceding.analysis.id,
                }
            )
        if tr.end > tr.start + 0.01:
            zones.append(
                {
                    "type": "transition",
                    "deck": f"{tr.from_deck}→{tr.to_deck}",
                    "start": round(tr.start, 3),
                    "end": round(tr.end, 3),
                    "from_track": tr.from_index,
                    "to_track": tr.to_index,
                    "style": tr.style,
                }
            )
        cursor = max(cursor, tr.end)
    if duration > cursor + 0.01:
        last = plan.tracks[-1]
        zones.append(
            {
                "type": f"deck_{last.deck.lower()}",
                "deck": last.deck,
                "start": round(cursor, 3),
                "end": round(duration, 3),
                "track": last.index,
                "track_id": last.analysis.id,
            }
        )
    return zones


def build_metadata(
    mix_id: str,
    title: str,
    plan: planning.MixPlan,
    render: mix_renderer.RenderResult,
    source_notes: dict[str, SourceNotes],
    manifests: dict[str, dict],
    capabilities: dict,
    extra_warnings: list[str],
) -> dict:
    duration = float(render.duration)
    grid = build_grid(plan, duration)
    notes: list[dict] = []
    warnings = list(extra_warnings) + list(render.warnings)
    for track in plan.tracks:
        source = source_notes.get(track.analysis.id)
        if source:
            notes.extend(map_track_notes(track, source, config.MAX_NOTES))
            warnings.extend(source.warnings)
    already = set()
    unique_notes = []
    for n in notes:
        key = (n["track_index"], n["pitch"], n["start_time"])
        if key in already:
            continue
        already.add(key)
        unique_notes.append(n)
    unique_notes.sort(key=lambda n: (n["start_time"], n["pitch"]))
    unique_notes = [n for n in unique_notes if n["start_time"] < duration]
    if len(unique_notes) > config.MAX_NOTES:
        unique_notes = unique_notes[: config.MAX_NOTES]
    if len(render.stem_activity.get("VOCAL", [])) == 0:
        warnings.append("No vocal activity detected; the lead melody is carried by OTHER/BASS.")
    warnings = list(dict.fromkeys(warnings))

    tracks: list[dict] = []
    for tp in plan.tracks:
        d = tp.to_dict()
        manifest = manifests.get(tp.analysis.id, {})
        d["stem_mode"] = "demucs" if not manifest.get("fallback") else "full_mix_fallback"
        d["stem_device"] = manifest.get("device", "cpu")
        tracks.append(d)

    cover_url = next((track.get("cover_url") for track in tracks if track.get("cover_url")), None)
    transitions = [tr.to_dict() for tr in plan.transitions]
    zones = build_zones(plan, duration)
    stems = {name: values for name, values in render.stem_activity.items()}
    payload = {
        "version": 2,
        "mix_id": mix_id,
        "title": title,
        "created_at": _now(),
        "duration": round(duration, 3),
        "sample_rate": render.sample_rate,
        "master_bpm": round(float(plan.master_bpm), 3),
        "track_count": len(plan.tracks),
        "transition_count": len(plan.transitions),
        "note_count": len(unique_notes),
        "tracks": tracks,
        "cover_url": cover_url,
        "transitions": transitions,
        "zones": zones,
        "bpm_curve": grid["bpm_curve"],
        "bpm_per_second": grid["bpm_per_second"],
        "beats": grid["beats"],
        "bars": grid["bars"],
        "notes": unique_notes,
        "stems": stems,
        "capabilities": capabilities,
        "warnings": warnings,
        "audio_url": f"/api/mix/{mix_id}/audio?format=wav",
        "mp3_url": f"/api/mix/{mix_id}/audio?format=mp3",
        "timeline_url": f"/api/mix/{mix_id}/timeline",
        "cue_url": f"/api/mix/{mix_id}/cue",
        "archive_url": f"/api/archive/{mix_id}",
    }
    return payload


def process_mix(
    mix_id: str,
    inputs: list[Path],
    report: ProgressFn | None = None,
    title: str | None = None,
) -> dict:
    runtime_setup.configure_runtime()
    started = time.time()
    if not inputs:
        raise ValueError("No audio files supplied")
    if len(inputs) > config.MAX_TRACKS:
        raise ValueError(f"At most {config.MAX_TRACKS} tracks are supported per mix")

    mix_dir = config.MIX_DIR / mix_id
    mix_dir.mkdir(parents=True, exist_ok=True)
    capabilities = runtime_setup.lifecycle_capabilities()
    warnings: list[str] = []
    if not capabilities.get("rubberband_cli"):
        warnings.append("Rubber Band CLI not found; librosa phase-vocoder time stretch is used.")
    if not capabilities.get("demucs"):
        warnings.append("Demucs is unavailable; the mix will fall back to full-mix crossfades.")
    if not capabilities.get("basic_pitch"):
        warnings.append("Basic Pitch is unavailable; the timeline will contain no MIDI notes.")

    log.info("Mix %s: %d inputs", mix_id, len(inputs))
    if report:
        report("analysis", 0.015, f"Session {mix_id} · {len(inputs)} tracks")
    analyses: list[analysis.TrackAnalysis] = []
    for i, path in enumerate(inputs):
        base = 0.02 + 0.16 * (i / max(1, len(inputs)))
        span = 0.16 / max(1, len(inputs))
        if report:
            report("analysis", base, f"Analyzing {i+1}/{len(inputs)} · {path.name}")
        track_id = f"t{i+1:02d}"
        try:
            analyzed = analysis.analyze_track(
                path,
                track_id,
                filename=path.name,
                progress=_sub_progress(report, "analysis", base, span),
            )
        except Exception as exc:
            log.exception("Analysis failed on %s", path)
            raise RuntimeError(f"Could not analyze {path.name}: {exc}") from exc
        analyses.append(analyzed)
        if report:
            report(
                "analysis",
                base + span,
                f"BPM {analyzed.bpm:.1f} · {analyzed.key} / {analyzed.camelot} · {len(analyzed.segments)} sections",
            )
        log.info(
            "Analyzed %s: %.1f BPM, %s / %s, %.1fs",
            analyzed.title,
            analyzed.bpm,
            analyzed.key,
            analyzed.camelot,
            analyzed.duration,
        )

    if report:
        report("planning", 0.19, "Sorting by Camelot wheel + BPM distance")
    plan = planning.build_mix_plan(analyses)
    for i, tp in enumerate(plan.tracks):
        log.info(
            "Order %d: %s [%s] %.1f BPM %s, deck %s, entry %.1fs → %.1fs",
            i + 1,
            tp.analysis.title,
            tp.analysis.camelot,
            tp.analysis.bpm,
            tp.analysis.key,
            tp.deck,
            tp.entry,
            tp.end,
        )
    if report:
        tr_desc = ", ".join(
            f"{tr.from_deck}→{tr.to_deck} {tr.overlap_bars} bars / {tr.style}" for tr in plan.transitions
        )
        report("planning", 0.23, f"Playlist locked · {tr_desc or 'single track'}")
    # Persist the plan for debugging and future tooling.
    try:
        (mix_dir / "plan.json").write_text(
            json.dumps(
                {
                    "tracks": [t.to_dict() for t in plan.tracks],
                    "transitions": [t.to_dict() for t in plan.transitions],
                    "duration": plan.duration,
                },
                indent=2,
            ),
            encoding="utf-8",
        )
    except Exception:
        pass

    manifests: dict[str, dict] = {}
    for i, tp in enumerate(plan.tracks):
        base = 0.24 + 0.24 * (i / max(1, len(plan.tracks)))
        span = 0.24 / max(1, len(plan.tracks))
        if report:
            report("separation", base, f"Demucs htdemucs · {tp.analysis.title}")
        try:
            manifest = separation.separate_stems(
                tp.analysis.path,
                progress=_sub_progress(report, "separation", base, span),
            )
            manifest = separation.resolve_manifest_paths(
                manifest,
                separation.stem_cache_key(tp.analysis.path),
            )
            manifests[tp.analysis.id] = manifest
            if manifest.get("error"):
                warnings.append(f"Demucs error on {tp.analysis.title}: {manifest['error']}")
        except Exception as exc:
            log.exception("Separation failed %s", tp.analysis.title)
            warnings.append(f"Demucs failed on {tp.analysis.title}: {type(exc).__name__}")
            continue

    source_notes: dict[str, SourceNotes] = {}
    if config.TRANSCRIBE:
        for i, tp in enumerate(plan.tracks):
            manifest = manifests.get(tp.analysis.id)
            if not manifest:
                continue
            base = 0.49 + 0.18 * (i / max(1, len(plan.tracks)))
            span = 0.18 / max(1, len(plan.tracks))
            if report:
                report("transcription", base, f"Basic Pitch · {tp.analysis.title}")
            notes = transcribe_track(
                manifest,
                progress=_sub_progress(report, "transcription", base, span),
            )
            source_notes[tp.analysis.id] = notes
            warnings.extend(notes.warnings)
            if report:
                report(
                    "transcription",
                    base + span,
                    f"MIDI {len(notes.lead)} lead / {len(notes.bass)} bass notes",
                )
    else:
        warnings.append("MIDI transcription disabled by AI_DJ_TRANSCRIBE=0.")

    if report:
        report("rendering", 0.68, "Building beat-matched stem arrangement")
    render = mix_renderer.render_mix(
        plan,
        manifests,
        config.SAMPLE_RATE,
        report=report,
    )

    title = title or f"TWILIGHT DJ SET · {datetime.now().strftime('%d.%m.%Y %H:%M')}"
    if report:
        report("finalizing", 0.96, "Encoding WAV / MP3")
    wav_path = mix_dir / "mix.wav"
    audio_utils.write_wav(wav_path, render.audio, render.sample_rate)
    mp3_path = mix_dir / "mix.mp3"
    mp3_ok = audio_utils.encode_mp3(mp3_path, render.audio, render.sample_rate, config.MP3_BITRATE)
    if not mp3_ok:
        warnings.append("MP3 encoding unavailable; WAV only.")
    if report:
        report("finalizing", 0.98, "Writing timeline metadata")
    capabilities = runtime_setup.lifecycle_capabilities()
    capabilities["demucs_actual"] = any(not m.get("fallback") for m in manifests.values()) if manifests else False
    capabilities["elapsed_seconds"] = round(time.time() - started, 2)
    metadata = build_metadata(
        mix_id,
        title,
        plan,
        render,
        source_notes,
        manifests,
        capabilities,
        warnings,
    )
    timeline_path = mix_dir / "timeline.json"
    audio_utils.write_json(timeline_path, metadata)
    cue_path = cue.write_cue(mix_dir / "mix.cue", metadata, cue.safe_audio_name(title))
    result = {
        "mix_id": mix_id,
        "title": title,
        "duration": metadata["duration"],
        "track_count": metadata["track_count"],
        "master_bpm": metadata["master_bpm"],
        "note_count": len(metadata["notes"]),
        "transition_count": len(metadata["transitions"]),
        "audio_url": f"/api/mix/{mix_id}/audio?format=wav",
        "mp3_url": f"/api/mix/{mix_id}/audio?format=mp3" if mp3_ok else None,
        "timeline_url": f"/api/mix/{mix_id}/timeline",
        "cue_url": f"/api/mix/{mix_id}/cue",
        "archive_url": f"/api/archive/{mix_id}",
        "audio_path": str(wav_path),
        "mp3_path": str(mp3_path) if mp3_ok else None,
        "timeline_path": str(timeline_path),
        "cue_path": str(cue_path),
        "warnings": metadata["warnings"],
        "capabilities": capabilities,
    }
    archived = False
    try:
        archive.save_export(mix_id, title, mix_dir, metadata)
        archived = True
    except Exception as exc:
        log.exception("Archive export failed for %s", mix_id)
        metadata["warnings"].append(f"Archive export failed: {type(exc).__name__}")
        result["warnings"] = metadata["warnings"]
    result["archived"] = archived
    if archived:
        try:
            # Keep timeline warnings in sync if archiving failed after the first write.
            audio_utils.write_json(timeline_path, metadata)
        except Exception:
            pass
    if report:
        report(
            "finalizing",
            1.0,
            f"Complete · {metadata['duration']/60:.1f} min · {result['note_count']} notes · {len(metadata['warnings'])} warnings",
        )
    log.info("Mix %s complete in %.1fs", mix_id, time.time() - started)
    return result
