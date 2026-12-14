# TWILIGHT DJ

[![GitHub](https://img.shields.io/badge/GitHub-Traxshbot%2Ftwilight--dj-181717?logo=github)](https://github.com/Traxshbot/twilight-dj)
[![Native Windows](https://img.shields.io/badge/Windows-WebView2%20%2F%20pywebview-E61E6E)](https://github.com/Traxshbot/twilight-dj)

A full-stack **streaming party DJ**: a React/Vite/TypeScript console with Web Audio and Canvas visuals, powered by a FastAPI backend that starts playing immediately, prepares the next track in the background and performs club-style transitions.

The interface remains a dense technical console: light matte panels, 1 px rules, monospaced microtype, graphite ink and neon-pink accents. The party engine adds live queue status, DJ action readouts, realtime FFT notes, segment-level Demucs stems and Spotify imports.

## Native Windows app

The finished Windows UI runs in a native **pywebview** window using the system **Edge WebView2** engine. There is no Electron/Chromium bundle and no Vite server in production.

```powershell
npm install
npm run build                 # writes frontend/dist
# or: cd frontend; npm run build
.\backend\setup_backend.ps1   # first run only, installs the Python stack
```

Launch it by double-clicking **`Twilight_DJ.vbs`**, or create a Desktop shortcut:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\create_shortcut.ps1
```

`desktop.py` starts FastAPI on the canonical local origin `http://127.0.0.1:8001`, waits for `/api/health`, and opens **Twilight DJ** at 1440×900 (minimum 1100×700) with `twilight_dj.ico`.

- **F11** toggles fullscreen in either window.
- **PROJ** opens `/visualizer` in a second native window; on a multi-monitor system it goes fullscreen on the secondary display.
- **`Twilight_DJ.vbs --projector`** (or `desktop.py --projector`) opens the projector window immediately at launch.
- Closing the main window also closes the projector, stops Uvicorn and the Telegram bot, clears session temp files and exits the process.

FastAPI serves the production build from `frontend/dist` at `/`; `/visualizer` is handled as an SPA route. The API remains on the same origin, so the app works with only one server and no Vite dev process.

## Screens

### Main console
![Twilight DJ main console](docs/screenshots/01-console.jpg)

### Party queue / AI EAR
![Twilight DJ Party AI Ear](docs/screenshots/02-party-ai-ear.jpg)

### Projector telemetry
![Twilight DJ projector](docs/screenshots/03-projector.jpg)

## Quick start (development)

```powershell
# Terminal 1 — backend
cd backend
.\setup_backend.ps1     # first run only
.\run_backend.ps1

# Terminal 2 — frontend
npm install              # first run only
npm run dev
```

Or double-click **`start-studio.cmd`** — it starts both and opens `http://127.0.0.1:5173`.

- Frontend: `http://127.0.0.1:5173`
- API: `http://127.0.0.1:8001`
- Swagger: `http://127.0.0.1:8001/docs`

Requires Node.js 20+, Python 3.12 and a Web Audio-capable browser / WebView2. The backend setup script creates `.venv`, installs the AI stack, the portable Rubber Band CLI, the portable ffmpeg binary and the Windows MSVC runtime workaround.

## PARTY DJ — streaming queue

Open **PARTY DJ** in the header.

1. Drop local files (MP3 / WAV / FLAC / M4A / AAC) or paste a Spotify URL.
2. The first decoded track starts playing immediately — no playlist render wait.
3. The backend prepares the incoming tracks asynchronously while the current track plays:
   - fast BPM / key / drop analysis;
   - 32-bar Demucs window around the drop;
   - 16-bar outro window;
   - `shifts=0`, `num_workers=4`, cached by file hash and segment bounds.
4. When the next track is armed, the frontend starts the live transition sequence.

### What the party engine does

- **AI ear / mashup taste** — structure, BPM, Camelot, vocal-band energy, energy delta and transition history produce a 0–100 compatibility score before every blend.
- **01 HARMONIC MASHUP** — pitch-locked Deck B vocals over Deck A, HPF/reverb/delay, then original drums/bass handoff.
- **02 LONG EQ BLEND** — 16/32-bar low-cut blend with a clean bass swap on bar 9/17.
- **03 TENSION BUILD & DROP SWAP** — progressive 1 → 1/2 → 1/4 loop, HPF rise and drop swap.
- **04 DUB ECHO / FILTER WASH** — 3/16 echo, reverb and low-pass exit for BPM/genre/vocal gaps.
- **05 DOUBLE DROP / VINYL CUT** — double drop or a short vinyl brake into the new drop.
- **Early vocal tease / mashup** — the incoming track's vocal stem is overlaid over the current beat and bass before the drop.
- **Build-up loop** — the current deck loops `1 → 1/2 → 1/4` bar with a rising high-pass filter and echo send.
- **Drop swap** — at the target drop the outgoing bass is killed, the crossfader cuts to the incoming deck and the new drop lands.
- **Queue advance** — after the swap the old deck is reparked, the next track is preloaded and the queue advances.

Every transition is armed on the next bar boundary. The **AI EAR** panel in the queue console shows the decision, taste score, BPM/key/vocal metrics, `AUTO EAR`, mood presets, manual style buttons and **FORCE MASHUP NOW**.

The **TWILIGHT DJ ACTION** panel and the bottom **PARTY BAR** show the current action, current/next track and preparation state. **NEXT DROP / MIX NOW** forces the transition (or skips straight to the drop swap during a build-up).

### Realtime visuals

Basic Pitch is not used in party mode. The Piano Roll and 3D Rhythm Lane consume a lightweight **Web Audio FFT pitch detector** running on the master analyser. Notes are generated in realtime with no full-track inference.

### Projector live sync

The main console broadcasts a 30 Hz telemetry frame over `BroadcastChannel('twilight_dj_sync')` (with a `localStorage` fallback): 128-band frequency data, time-domain scope data, bass energy, BPM/bar/beat progress, deck, track metadata, AI-ear decision and QR URL. `/visualizer?projector=1` consumes the same frame through a remote analyser facade, so every canvas, the running track ticker and the PARTY QR stay in sync with the audio-playing main window. Desktop windows both use `http://127.0.0.1:8001`, so the channel is shared natively.

### Spotify import

Public track, album and playlist URLs work immediately through Spotify's public embed payload (with a lightweight oEmbed fallback). Metadata arrives before audio: title, artist, duration and cover are queued immediately, while `yt-dlp` fetches the first window of tracks in two parallel workers using `ytsearch1`, 192K MP3, a 10-second socket timeout, two retries, no playlists and a ±30-second duration guard against long mixes/snippets. For private playlists or the full Web API page size, create a free app at <https://developer.spotify.com/dashboard>, then copy:

```powershell
cd backend
Copy-Item .env.example .env
notepad .env
```

Fill in:

```env
SPOTIFY_CLIENT_ID=your_client_id
SPOTIFY_CLIENT_SECRET=your_client_secret
```

Restart the backend. The **SPOTIFY URL** tab reads the playlist metadata, downloads the first track with `yt-dlp` and keeps filling the queue in the background. Local files start faster because their audio is already on disk.

## Telegram Party Crowd Bot

The bot runs inside the FastAPI process and feeds the same live Party Queue.

1. Create a bot with **@BotFather**.
2. Open **TG BOT** in the Twilight DJ header (or copy `.env.example` to `.env` and set `TELEGRAM_BOT_TOKEN`).
3. Paste the token and press **TG BOT: ON** / **SAVE & START**.
4. Show the **PARTY QR** from the header or ZEN projector. Guests scan it and send:
   - audio files: MP3, WAV, FLAC, M4A, OGG, AAC;
   - Spotify/YouTube links;
   - text requests like `Artist - Title`.

For a **group chat**, disable privacy mode in @BotFather (`/setprivacy` → Disable) or make the bot a group admin; otherwise Telegram only delivers commands and replies to it.

The bot downloads the track, tags it `Requested by @username`, queues it and immediately starts BPM/key analysis plus background segment stems. It replies with the estimated wait and the current dancefloor BPM, then pushes **🔥 Твой трек прямо сейчас влетает в микс!** when the request starts.

Inline buttons under the bot message:

- **🔥 Буст в начало очереди** — moves a request directly after the current track;
- **⏭ Скипнуть (N/3)** — removes a request after three distinct guest votes.

Each guest can submit at most two consecutive tracks. The **CROWD LOCK / MODERATION** control in Party DJ holds new Telegram requests for admin approval instead of auto-inserting them; approve/reject them in the queue panel.

The **PARTY QR** widget is shown in the top technical bar and in ZEN. Opening `/visualizer` starts directly in projector mode, with the current request badge on the artwork panel.

## LIVE DECKS

Switch to **LIVE DECKS** for the manual performance console:

- smooth / sharp crossfader curves;
- 3-band EQ + KILL per deck;
- Teenage-Engineering-style filter knob;
- SYNC and ±12% pitch fader;
- four performance pads per deck: hot cues and 1/2, 1, 4, 8 bar beat loops;
- **PREP STEMS** for realtime Demucs stem mutes (VOCAL / DRUMS / BASS / OTHER);
- local ID3 metadata and cover art.

## RENDER / EXPORT / ARCHIVE

The legacy full render remains available from **PARTY DJ → RENDER SET**:

- full playlist Camelot ordering;
- full Demucs separation;
- Basic Pitch MIDI transcription;
- Rubber Band tempo matching and pedalboard mastering;
- WAV + 320 kbps MP3 + CUE + timeline JSON.

Completed renders are copied to **`/exports/{mix_id}`**. **ARCHIVE** lists the last 30 sessions and can download WAV/MP3/CUE/JSON or reload a mix into the visualizers. The archive survives backend restarts.

## Visual presets and ZEN

Both the Orbital and Dot Matrix headers select one of four presets:

| Mode | Visual |
|---|---|
| `01 ORBITAL` | rotating bodies and probes around the black sphere |
| `02 CYBER GRID / LIDAR` | 3D spectral point cloud and polar lidar sweep |
| `03 CRT GLITCH` | RGB-shifted oscilloscope, kick glitches and scanlines |
| `04 MINIMAL WAVE` | reduced signal field and a single neon trace |

**ZEN** hides the header and control consoles, requests fullscreen and leaves the visual grid and artwork. Exit with **EXIT ZEN**, `Esc` or `Z`.

## Metadata and covers

- `mutagen` reads ID3, FLAC pictures, MP4 `covr` and Ogg picture blocks.
- Covers are content-hashed and served from `/api/covers/{file}`.
- Missing artwork becomes deterministic seeded SVG geometry.
- M4A/AAC/MP4 audio is decoded through the portable `imageio-ffmpeg` binary — no system ffmpeg required.

## API overview

### Party queue

```text
POST   /api/party/session            multipart files + title
POST   /api/party/spotify            form url + optional title
GET    /api/party/{id}               queue, per-track status, stems, suggestion, logs
POST   /api/party/{id}/advance       ?target=index or ?uid=track-uid (frontend queue advance)
GET    /api/party/{id}/track/{i}/audio
GET    /api/party/{id}/segment/{i}/{drop|outro}/{stem}.wav
POST   /api/party/{id}/moderation?enabled=true|false
POST   /api/party/{id}/ear          ?mode=true|false&mood=smooth|club|mashup&style=0..5&force_mashup=true|false
POST   /api/party/{id}/requests/{request_id}/approve
POST   /api/party/{id}/requests/{request_id}/reject
DELETE /api/party/{id}
```

### Telegram

```text
GET  /api/telegram/status
POST /api/telegram/config       form token + enabled
GET  /api/telegram/qr           SVG QR for the online bot
```

### Live stems / inspection

```text
POST /api/live/stems     full-track Demucs for the Live Decks console
POST /api/inspect        tags / cover / duration without analysis
GET  /api/covers/{file}
```

### Full render / archive

```text
POST /api/mix
GET  /api/mix/{id}/status | events | timeline | audio | cue
GET  /api/archive       list persistent exports
GET  /api/archive/{id}/audio | timeline | cue
POST /api/archive/{id}  import an active completed job
DELETE /api/archive/{id}
```

See [`backend/README.md`](backend/README.md) for request/response details and configuration.

## Project map

```text
desktop.py               pywebview Windows shell, fixed 8001 origin, cleanup
Twilight_DJ.vbs          hidden pythonw launcher (no console)
create_shortcut.ps1      Desktop shortcut with twilight_dj.ico
twilight_dj.ico          application / shortcut icon
frontend/dist/           production build served by FastAPI

src/
  audio/engine.ts          two decks, EQ, filters, stems, echo send, overlays, party loading
  components/
    party/PartyConsole.tsx party queue upload / Spotify / live progress
    party/PartyBar.tsx     persistent action + NEXT DROP bar
    telegram/PartyQr.tsx   PARTY QR widget for header / projector
    telegram/TelegramSettings.tsx token + TG BOT toggle
    live/LiveConsole.tsx   manual performance console
    ai/AiMixConsole.tsx    legacy full render compiler
    archive/ArchiveDrawer.tsx
    visualizers/           orbital, matrix, piano roll, rhythm lane, analyzers
    visualizers/ProjectorOverlay.tsx live ticker + PARTY QR for /visualizer
  hooks/useRealtimeNotes.ts FFT pitch notes for party visuals
  lib/partyApi.ts           queue client and types
  lib/partyDj.ts            party transition choreography
  lib/projectorSync.ts      BroadcastChannel telemetry + remote analyser
  lib/desktopBridge.ts      pywebview projector / close bridge
  hooks/useProjectorSync.ts broadcaster and receiver hooks
  lib/aiMixApi.ts           render/archive client
  App.tsx
  index.css

backend/
  main.py              FastAPI app and party/live/telegram/render endpoints
  party.py             streaming queue manager, quick prep and segment stems
  telegram_bot.py      aiogram crowd bot, guest requests, votes, start pushes
  spotify_import.py    Spotify embed/API lookup + yt-dlp download
  analysis.py          fast party analysis + full render analysis
  separation.py        full-track and segment Demucs
  planning.py          Camelot planning for the render path
  mix_renderer.py      render path stem arrangement and mastering
  transcription.py     Basic Pitch ONNX (render path only)
  effects.py           pedalboard FX
  metadata.py          mutagen tags and covers
  cue.py               CUE generation
  archive.py           persistent /exports history
  jobs.py              full render job worker
  runtime_setup.py     DLLs, ffmpeg, Rubber Band, model caches

exports/               persistent renders: WAV, MP3, CUE, timeline, archive.json
```

## Configuration

Environment variables live in `backend/config.py`; copy `backend/.env.example` to `.env`.

| Variable | Default | Meaning |
|---|---|---|
| `SPOTIFY_CLIENT_ID` | - | Spotify developer app client id |
| `SPOTIFY_CLIENT_SECRET` | - | Spotify developer app secret |
| `TELEGRAM_BOT_TOKEN` | - | @BotFather token for the crowd bot |
| `TELEGRAM_BOT_ENABLED` | `0` | auto-start bot with the backend |
| `AI_DJ_MAX_UPLOAD_MB` | `500` | upload cap |
| `AI_DJ_MAX_PARTY_TRACKS` | `50` | party queue cap |
| `AI_DJ_PARTY_RETENTION` | `2` | current + upcoming tracks whose stems stay on disk |
| `AI_DJ_CLEANUP_INTERVAL` | `15` | party asset GC interval, seconds |
| `AI_DJ_MAX_TRACKS` | `16` | legacy render cap |
| `AI_DJ_DEMUCS_MODEL` | `htdemucs` | Demucs model |
| `AI_DJ_MAX_MIX_SECONDS` | `3600` | legacy render safety ceiling |
| `AI_DJ_EXPORTS` | `<project>/exports` | archive folder |

## Notes

- The party queue starts the first track as soon as its audio URL exists; background prep never blocks playback.
- Only the current track and `AI_DJ_PARTY_RETENTION` upcoming tracks keep prepared stems. Played or far-ahead segment stems are removed by the background GC; played source files are released too. Upcoming source audio is always kept until it plays.
- Segment stems use `shifts=0`, four workers and a short transition window; full Demucs is reserved for the manual LIVE DECKS stem buttons and the legacy render.
- Spotify downloads depend on `yt-dlp` and the public availability of the matching YouTube source. Some tracks can fail and are marked in the queue log without stopping subsequent tracks.
- The backend serializes Demucs inference. Party segment prep and manual stems share the same model and cache.
- Render jobs and party sessions are capped and archived separately; `/exports` keeps the last 30 completed renders.
