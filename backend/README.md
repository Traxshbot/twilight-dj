# Twilight DJ — Backend

FastAPI backend for the **streaming party queue**, segment-level Demucs transitions, Spotify imports, manual live stems and the legacy full-render/export path. It also serves the production `frontend/dist` build for the native desktop app.

## Quick start (Windows)

```powershell
cd backend
.\setup_backend.ps1
.\run_backend.ps1
```

API: `http://127.0.0.1:8001`  
Swagger: `http://127.0.0.1:8001/docs`  
Single-port UI: `http://127.0.0.1:8001/` after `npm run build`

The React frontend proxies `/api` to this port in development. In production, `main.py` serves `frontend/dist` at `/` and falls back to `index.html` for `/visualizer` and other SPA routes.

## Party queue

`POST /api/party/session` accepts multipart `files` (repeatable) and optional `title`. It returns `202` immediately with a queue where local tracks already have `audio_url`. The first track can play while the worker analyses BPM/key/drop and prepares incoming stems.

`POST /api/party/spotify` accepts a form `url` to a Spotify track, album or playlist. Metadata is resolved instantly from the public embed/oEmbed payload; the queue is created immediately and the current window downloads through two parallel `yt-dlp` workers using `ytsearch1:`, 192K MP3, a 10-second socket timeout, two retries, no playlist and a ±30-second duration guard. The first downloaded track starts playback; the rest keep filling the queue.

The AI ear in `party.py` scores every current/next pair (BPM ratio, Camelot, pitch shift, vocal-band protection, energy delta, history) and selects one of five transition styles. `POST /api/party/{id}/ear` accepts `mode`, `mood`, `style` and `force_mashup`; the plan is returned as `transition` in every party session response.

```text
POST   /api/party/session
POST   /api/party/spotify
GET    /api/party/{id}
POST   /api/party/{id}/advance[?target=N]
POST   /api/party/{id}/ear
POST   /api/party/{id}/moderation[?enabled=true|false]
GET    /api/party/{id}/track/{index}/audio
GET    /api/party/{id}/segment/{index}/{drop|outro}/{stem}.wav
DELETE /api/party/{id}
GET    /api/party
```

Each session exposes:

- current/next track and `current_index`;
- per-track `status`, `progress`, `message`, BPM, key, Camelot, drop/entry/outro times;
- prepared `drop` and `outro` segment stem URLs;
- `suggestion`: early vocal tease, build-up loop, bass kill / drop swap metadata;
- logs and queue readiness counters.

### Fast analysis

Party mode uses `analysis.quick_analyze()`:

- tempo from a short low-band excerpt;
- key from the first minute;
- coarse full-track RMS envelope for drop/outro boundaries;
- no Basic Pitch and no full beat grid.

Typical cost is a few seconds per track. The first track's audio is playable before analysis finishes.

### Segment Demucs

`separation.separate_segment()` runs Demucs only on transition windows:

- `drop`: 32 bars around the detected drop;
- `outro`: 16 bars at the end;
- `shifts=0`, `num_workers=4`, `overlap=0.10`;
- output cached per segment directory.

This avoids separating an entire 3–10 minute track for a party transition. Full-track Demucs is still available through `POST /api/live/stems` for the manual Live Decks console, and through the legacy render path.

## Spotify credentials

Public Spotify track, album and playlist pages work without credentials through the embed page's `__NEXT_DATA__` payload, with an oEmbed fallback for single tracks. For private playlists or larger page sizes, create an app at <https://developer.spotify.com/dashboard>, then:

```powershell
Copy-Item .env.example .env
notepad .env
```

```env
SPOTIFY_CLIENT_ID=your_id
SPOTIFY_CLIENT_SECRET=your_secret
```

Restart the backend. `.env` is loaded by `config.py`; the credentials are used by `SpotifyClientCredentials` when present, otherwise the embed fallback is used.

`yt-dlp` performs a `ytsearch1: artist - title audio` search and downloads the best audio through the portable ffmpeg binary. Tracks that cannot be downloaded are marked `error` and do not stop the rest of the queue.

## Live stems / inspection / covers

- `POST /api/inspect` — mutagen title/artist/album/duration/cover extraction without analysis.
- `GET /api/covers/{file}` — content-hashed embedded artwork.
- `POST /api/live/stems` — full-track Demucs for manual stem mutes in Live Decks.
- `GET /api/live/stems/{id}/{stem}.wav` — range-streamed stem WAVs.

M4A/AAC/MP4 decoding uses the portable **imageio-ffmpeg** binary; no system ffmpeg is required. `capabilities.ffmpeg` reports availability.

## Telegram crowd bot

The aiogram 3 service runs in a background thread with FastAPI and feeds the newest live Party Queue.

Dependencies `aiogram==3.34.0` and `qrcode==8.2` are installed by `requirements.txt`; QR is generated as SVG without Pillow.

- Configure the token from **TG BOT** in the Twilight DJ header or `backend/.env`:
  `TELEGRAM_BOT_TOKEN=your_botfather_token`, `TELEGRAM_BOT_ENABLED=1`.
- `GET /api/telegram/status` returns `enabled`, `running`, `bot_username`, `link`.
- `POST /api/telegram/config` accepts form `token` and `enabled`.
- `GET /api/telegram/qr` returns the PARTY QR as SVG.

Guests can send audio, Spotify/YouTube links or `Artist - Title`. Accepted requests are inserted after the current track in auto mode, or held in `pending_requests` when `CROWD LOCK` is enabled. The bot limits guests to two consecutive requests, posts boost/skip buttons, and sends the start push when the request becomes the current track.

Party mode prepares only the current track and `AI_DJ_PARTY_RETENTION` upcoming tracks. A background GC task releases played source files and trims segment stems outside that window; upcoming source audio stays on disk until playback.

In group chats, disable privacy mode in @BotFather (`/setprivacy` → Disable) or grant the bot admin rights so it receives normal audio/text messages.

### Party moderation API

```text
POST /api/party/{id}/moderation?enabled=true|false
POST /api/party/{id}/requests/{request_id}/approve
POST /api/party/{id}/requests/{request_id}/reject
POST /api/party/{id}/ear?mode=true|false&mood=smooth|club|mashup&style=0..5&force_mashup=true|false
```

The ear response includes the chosen `style_id`, `style_label`, `taste`, `mashup_score`, `bpm_diff`, `harmonic_fit`, `vocal_clash`, `energy_delta`, `history_penalty` and a human-readable `decision` for the UI.

## Legacy render

The full render path remains available from **PARTY DJ → RENDER SET**:

- `POST /api/mix` — Camelot ordering, full Demucs, Basic Pitch, Rubber Band, pedalboard.
- `GET /api/mix/{id}/status`, `/events`, `/timeline`, `/audio`, `/cue`.
- `GET /api/archive` — persistent `/exports` history.
- `GET /api/archive/{id}/audio`, `/timeline`, `/cue`.
- `DELETE /api/archive/{id}`.

Render outputs: WAV, 320 kbps MP3, CUE and `timeline.json`. Completed renders are copied to `<project>/exports/{mix_id}` with `audio.wav`, `audio.mp3`, `mix.cue`, `timeline.json` and `archive.json`. The archive keeps 30 sessions.

## Pipeline (render path)

1. Analysis — BPM, beat grid, Camelot key, sections/drops.
2. Camelot planning — dynamic programming over key/tempo/energy.
3. Demucs `htdemucs` — full stems on CUDA / MPS / CPU.
4. Basic Pitch ONNX — MIDI notes for lead and bass.
5. Transition render — Rubber Band tempo matching, stem push, drum hand-off, bass swap, echo tail, tempo return.
6. Master/export — pedalboard chain, WAV, MP3 320, CUE, timeline.

## Basic Pitch / TensorFlow

`basic-pitch==0.4.0` declares `tensorflow<2.15.1`, which has no Python 3.12 wheels. It is installed with `--no-deps` and runs through its supported ONNX model via `onnxruntime`. No TensorFlow is required. Party mode does not invoke Basic Pitch at all.

## Windows DLLs and Rubber Band

PyTorch needs `VCRUNTIME140_THREADS.dll`; requirements include the PyPI `msvc-runtime` package and `runtime_setup.py` adds the venv Scripts directory to the DLL search path. `setup_backend.ps1` installs the CPU-only PyTorch wheel from `download.pytorch.org/whl/cpu`; no CUDA or NVIDIA packages are required.

`setup_backend.ps1` downloads the portable **Rubber Band 4.0.0 CLI** into `tools/rubberband/`. The full renderer falls back to librosa stretching if it is missing.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `SPOTIFY_CLIENT_ID` | — | Spotify client id |
| `SPOTIFY_CLIENT_SECRET` | — | Spotify client secret |
| `TELEGRAM_BOT_TOKEN` | — | @BotFather token |
| `TELEGRAM_BOT_ENABLED` | `0` | auto-start crowd bot |
| `AI_DJ_MAX_UPLOAD_MB` | `500` | total upload cap |
| `AI_DJ_MAX_PARTY_TRACKS` | `50` | party queue cap |
| `AI_DJ_PARTY_RETENTION` | `2` | current + upcoming tracks kept prepared |
| `AI_DJ_CLEANUP_INTERVAL` | `15` | party asset GC interval, seconds |
| `AI_DJ_MAX_TRACKS` | `16` | legacy render cap |
| `AI_DJ_DEMUCS` | `1` | disable Demucs fallback |
| `AI_DJ_TRANSCRIBE` | `1` | legacy render MIDI |
| `AI_DJ_MAX_MIX_SECONDS` | `3600` | legacy render safety ceiling |
| `AI_DJ_MP3_BITRATE` | `320` | MP3 bitrate |
| `AI_DJ_EXPORTS` | `<project>/exports` | archive folder |

## Performance notes

Demucs on CPU is the expensive operation. Party mode shortens it to transition windows; the first track still starts immediately. `imageio-ffmpeg` also accelerates/decode M4A/AAC without a system install. Stems, covers and notes are cached by content hash.
