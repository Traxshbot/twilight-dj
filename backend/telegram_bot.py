from __future__ import annotations

import asyncio
import logging
import re
import threading
import time
import uuid
from datetime import datetime
from pathlib import Path
from typing import Any

import config
import metadata as audio_metadata
import party
import spotify_import

log = logging.getLogger(__name__)

SPOTIFY_RE = re.compile(r"open\.spotify\.com/")
YOUTUBE_RE = re.compile(r"(youtube\.com|youtu\.be)")
SAFE_EXT = (".mp3", ".wav", ".flac", ".m4a", ".m4b", ".ogg", ".oga", ".aac", ".aiff", ".aif", ".webm")


def _write_env(key: str, value: str) -> None:
    path = config.BASE_DIR / ".env"
    lines: list[str] = []
    if path.exists():
        lines = path.read_text(encoding="utf-8").splitlines()
    found = False
    out: list[str] = []
    for line in lines:
        if line.strip().startswith(f"{key}="):
            out.append(f"{key}={value}")
            found = True
        else:
            out.append(line)
    if not found:
        out.append(f"{key}={value}")
    path.write_text("\n".join(out).rstrip() + "\n", encoding="utf-8")


class TelegramBotService:
    def __init__(self) -> None:
        self.token = config.TELEGRAM_BOT_TOKEN
        self.enabled = config.TELEGRAM_BOT_ENABLED
        self.running = False
        self.username: str | None = None
        self.error: str | None = None
        self.started_at: str | None = None
        self._thread: threading.Thread | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._bot = None
        self._dp = None
        self._monitor_task = None
        self._lock = threading.RLock()

    def status(self) -> dict[str, Any]:
        username = self.username if self.running else None
        return {
            "enabled": bool(self.enabled),
            "running": bool(self.running),
            "token_configured": bool(self.token),
            "bot_username": username,
            "link": f"https://t.me/{username}" if username else None,
            "qr_url": "/api/telegram/qr" if username else None,
            "error": self.error,
            "started_at": self.started_at,
        }

    def configure(self, token: str | None = None, enabled: bool | None = None) -> dict[str, Any]:
        with self._lock:
            if token is not None and token.strip():
                candidate = token.strip()
                if candidate != self.token:
                    was_enabled = self.enabled
                    if self._thread is not None and self._thread.is_alive():
                        self._stop_locked()
                    self.token = candidate
                    self.enabled = was_enabled
                    _write_env("TELEGRAM_BOT_TOKEN", self.token)
            if enabled is not None:
                self.enabled = bool(enabled)
                _write_env("TELEGRAM_BOT_ENABLED", "1" if self.enabled else "0")
            if self.enabled:
                if not self.token:
                    self.error = "TELEGRAM_BOT_TOKEN is empty. Create a bot with @BotFather."
                    self.running = False
                else:
                    self.error = None
                    self._start_locked()
            else:
                self._stop_locked()
            return self.status()

    def start_if_configured(self) -> None:
        if self.enabled and self.token:
            self._start_locked()

    def shutdown(self) -> None:
        self._stop_locked()

    def _start_locked(self) -> None:
        if self._thread is not None and self._thread.is_alive():
            return
        self.enabled = True
        self.error = None
        self._thread = threading.Thread(target=self._thread_main, name="telegram-crowd-bot", daemon=True)
        self._thread.start()

    def _stop_locked(self) -> None:
        self.enabled = False
        loop = self._loop
        if loop is not None and loop.is_running():
            async def shutdown() -> None:
                if self._monitor_task is not None:
                    self._monitor_task.cancel()
                if self._dp is not None:
                    await self._dp.stop_polling()
                if self._bot is not None:
                    await self._bot.session.close()

            try:
                future = asyncio.run_coroutine_threadsafe(shutdown(), loop)
                future.result(timeout=4)
            except Exception:
                pass
        if self._thread is not None:
            self._thread.join(timeout=4)
        self._thread = None
        self._loop = None
        self._bot = None
        self._dp = None
        self.running = False
        self.username = None
        self.started_at = None

    def _thread_main(self) -> None:
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        self._loop = loop
        try:
            loop.run_until_complete(self._run())
        except Exception as exc:
            log.exception("Telegram bot stopped: %s", exc)
            self.error = f"{type(exc).__name__}: {exc}"
            self.running = False
        finally:
            self.running = False
            self.username = None
            try:
                loop.run_until_complete(loop.shutdown_asyncgens())
            except Exception:
                pass
            loop.close()
            self._loop = None

    async def _run(self) -> None:
        try:
            from aiogram import Bot, Dispatcher, F, Router
            from aiogram.client.default import DefaultBotProperties
            from aiogram.filters import Command, CommandStart
            from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup, Message
        except Exception as exc:
            self.error = f"aiogram is not installed: {exc}"
            return

        try:
            bot = Bot(
                token=self.token,
                default=DefaultBotProperties(parse_mode=None),
            )
            self._bot = bot
            me = await bot.get_me()
            self.username = me.username
            self.running = True
            self.error = None
            self.started_at = datetime.now().isoformat(timespec="seconds")
            router = Router()
            self._dp = Dispatcher()
            self._dp.include_router(router)
            log.info("Telegram crowd bot online as @%s", self.username)

            def request_keyboard(track: party.PartyTrack) -> Any:
                boost = len(track.boost_voters)
                skip = len(track.skip_voters)
                return InlineKeyboardMarkup(
                    inline_keyboard=[
                        [
                            InlineKeyboardButton(
                                text="🔥 Буст в начало очереди" + (f" ({boost})" if boost else ""),
                                callback_data=f"tgboost:{track.request_id}",
                            ),
                            InlineKeyboardButton(
                                text=f"⏭ Скипнуть ({skip}/3)",
                                callback_data=f"tgskip:{track.request_id}",
                            ),
                        ]
                    ]
                )

            def find_request(session: party.PartySession, request_id: str) -> party.PartyTrack | None:
                with session.lock:
                    for track in list(session.tracks) + list(session.pending_requests):
                        if track.request_id == request_id:
                            return track
                return None

            def wait_minutes(session: party.PartySession, track: party.PartyTrack) -> int | None:
                if track.request_status != "approved" or track.index < 0:
                    return None
                with session.lock:
                    if track.index >= len(session.tracks):
                        return None
                    total = sum(max(0.0, item.duration) for item in session.tracks[session.current_index : track.index])
                return max(1, int(round((total / 60.0) * 0.6)))

            def accepted_text(session: party.PartySession, track: party.PartyTrack) -> str:
                current = session.tracks[session.current_index] if session.tracks else None
                bpm = current.bpm if current else track.bpm
                if track.request_status == "pending":
                    return (
                        f"Трек «{track.title}» от {track.requested_by} принят в предложку Twilight DJ. "
                        f"Он появится в очереди после подтверждения диджеем.\n"
                        f"Текущий BPM танцпола: {bpm:.0f}."
                    )
                minutes = wait_minutes(session, track)
                eta = f"Примерное время до старта: ~{minutes} мин." if minutes else "Трек будет вставлен в ближайшее окно сета."
                return (
                    f"Трек «{track.title}» от {track.requested_by} принят в очередь Twilight DJ! "
                    f"{eta} Текущий BPM танцпола: {bpm:.0f}."
                )

            async def submit_media(message: Message, media: Any, suffix: str) -> None:
                session = party.manager.live_session()
                if session is None:
                    await message.reply("DJ сейчас не в live-режиме. Попробуй позже.")
                    return
                user = message.from_user
                if user is None or not party.manager.can_submit(session, user.id):
                    await message.reply("Лимит: не больше 2 треков подряд от одного гостя. Подожди, пока очередь сдвинется.")
                    return
                request_id = uuid.uuid4().hex[:10]
                destination = session.directory / "telegram" / request_id / f"audio{suffix}"
                destination.parent.mkdir(parents=True, exist_ok=True)
                try:
                    await message.bot.download(media, destination=str(destination))
                    info = audio_metadata.extract_metadata(destination)
                except Exception as exc:
                    await message.reply(f"Не удалось принять аудио: {exc}")
                    return
                username = user.username or user.full_name or "guest"
                title = getattr(media, "title", None) or info.get("tag_title") or info.get("title") or "Telegram track"
                artist = getattr(media, "performer", None) or info.get("tag_artist") or info.get("artist") or "CROWD REQUEST"
                track = party.PartyTrack(
                    index=-1,
                    title=title,
                    artist=artist,
                    album=info.get("album") or "",
                    cover_url=info.get("cover_url"),
                    source="telegram",
                    path=destination,
                    duration=float(info.get("duration") or 0.0),
                    audio_ready=True,
                    prepared=False,
                    status="queued",
                    message="Crowd audio received",
                )
                result = party.manager.submit_request(
                    session,
                    track,
                    user_id=user.id,
                    username=username,
                    chat_id=message.chat.id,
                    message_id=message.message_id,
                )
                if result["status"] == "limit":
                    await message.reply("Лимит очереди: трек не принят.")
                    return
                reply = await message.reply(
                    accepted_text(session, track),
                    reply_markup=request_keyboard(track),
                )
                track.telegram_message_id = reply.message_id

            @router.message(CommandStart())
            async def on_start(message: Message) -> None:
                await message.reply(
                    "TWILIGHT DJ / CROWD REQUEST\n\n"
                    "Отправь аудио, ссылку Spotify/YouTube или текст «Артист - Название».\n"
                    "Трек попадёт в live-очередь, а диджей подготовит переход."
                )

            @router.message(Command("queue"))
            async def on_queue(message: Message) -> None:
                session = party.manager.live_session()
                if session is None:
                    await message.reply("DJ сейчас не в live-режиме.")
                    return
                with session.lock:
                    current = session.tracks[session.current_index] if session.tracks else None
                    upcoming = [t for t in session.tracks[session.current_index + 1 : session.current_index + 4]]
                    pending = len(session.pending_requests)
                lines = ["TWILIGHT DJ / LIVE QUEUE", ""]
                if current:
                    lines.append(f"NOW: {current.artist} — {current.title} · {current.bpm:.0f} BPM")
                for track in upcoming:
                    lines.append(f"NEXT: {track.artist} — {track.title}")
                if pending:
                    lines.append(f"MODERATION: {pending} awaiting approval")
                await message.reply("\n".join(lines))

            @router.message(F.audio)
            async def on_audio(message: Message) -> None:
                audio = message.audio
                suffix = Path(audio.file_name or "track.mp3").suffix.lower()
                if suffix not in SAFE_EXT:
                    await message.reply("Поддерживаются MP3, WAV, FLAC, M4A, OGG и AAC.")
                    return
                await submit_media(message, audio, suffix)

            @router.message(F.document)
            async def on_document(message: Message) -> None:
                document = message.document
                suffix = Path(document.file_name or "track.mp3").suffix.lower()
                if suffix not in SAFE_EXT and not (document.mime_type or "").startswith("audio/"):
                    await message.reply("Это не похоже на аудиофайл.")
                    return
                if suffix not in SAFE_EXT:
                    suffix = ".mp3"
                await submit_media(message, document, suffix)

            @router.message(F.text)
            async def on_text(message: Message) -> None:
                text = (message.text or "").strip()
                if not text or text.startswith("/"):
                    return
                session = party.manager.live_session()
                if session is None:
                    await message.reply("DJ сейчас не в live-режиме. Попробуй позже.")
                    return
                user = message.from_user
                if user is None or not party.manager.can_submit(session, user.id):
                    await message.reply("Лимит: не больше 2 треков подряд от одного гостя.")
                    return
                is_link = bool(re.match(r"^https?://", text))
                if not is_link and " - " not in text:
                    await message.reply(
                        "Пришли аудио, ссылку Spotify/YouTube или запрос в формате «Артист - Название»."
                    )
                    return
                request_id = uuid.uuid4().hex[:10]
                destination = session.directory / "telegram" / request_id
                destination.mkdir(parents=True, exist_ok=True)
                await message.bot.send_chat_action(chat_id=message.chat.id, action="upload_document")
                try:
                    path, chosen, meta = await asyncio.to_thread(self._download_source, text, destination)
                except Exception as exc:
                    await message.reply(f"Не удалось скачать трек: {exc}")
                    return
                username = user.username or user.full_name or "guest"
                track = party.PartyTrack(
                    index=-1,
                    title=meta.get("tag_title") or chosen.get("title") or text[:80],
                    artist=meta.get("tag_artist") or chosen.get("artist") or "CROWD REQUEST",
                    album=meta.get("album") or "",
                    cover_url=meta.get("cover_url") or chosen.get("cover_url"),
                    source="telegram",
                    spotify_url=chosen.get("spotify_url"),
                    path=path,
                    duration=float(meta.get("duration") or chosen.get("duration") or 0.0),
                    audio_ready=True,
                    prepared=False,
                    status="queued",
                    message="Crowd link downloaded",
                )
                result = party.manager.submit_request(
                    session,
                    track,
                    user_id=user.id,
                    username=username,
                    chat_id=message.chat.id,
                    message_id=message.message_id,
                )
                if result["status"] == "limit":
                    await message.reply("Лимит очереди: трек не принят.")
                    return
                reply = await message.reply(
                    accepted_text(session, track),
                    reply_markup=request_keyboard(track),
                )
                track.telegram_message_id = reply.message_id

            @router.callback_query(F.data.startswith("tgboost:") | F.data.startswith("tgskip:"))
            async def on_vote(callback: CallbackQuery) -> None:
                data = callback.data or ""
                action, _, request_id = data.partition(":")
                session = party.manager.live_session()
                if session is None:
                    await callback.answer("DJ сейчас не в live-режиме", show_alert=True)
                    return
                user = callback.from_user
                if user is None:
                    await callback.answer("Голос не принят", show_alert=True)
                    return
                if action == "tgboost":
                    result = party.manager.boost_request(session, request_id, user.id)
                    if result is None:
                        await callback.answer("Трек уже не в очереди", show_alert=True)
                        return
                    label = {
                        "boosted": "🔥 Буст принят — трек поднят в начало очереди",
                        "pending-boosted": "🔥 Буст принят — трек поднят в предложке",
                        "already": "Ты уже бустил этот трек",
                        "unavailable": "Этот трек уже играет",
                    }.get(result["status"], "Голос принят")
                    await callback.answer(label)
                    if result["status"] in ("boosted", "pending-boosted"):
                        track = find_request(session, request_id)
                        if track is not None and callback.message is not None:
                            try:
                                await callback.message.edit_reply_markup(reply_markup=request_keyboard(track))
                            except Exception:
                                pass
                    return
                result = party.manager.skip_request(session, request_id, user.id)
                if result is None:
                    await callback.answer("Трек уже не в очереди", show_alert=True)
                    return
                if result["status"] == "current":
                    await callback.answer("Нельзя скипнуть трек, который уже играет", show_alert=True)
                    return
                if result["removed"]:
                    await callback.answer("⏭ Трек скипнут тремя голосами", show_alert=True)
                    try:
                        await callback.message.edit_reply_markup(reply_markup=None)
                    except Exception:
                        pass
                else:
                    await callback.answer(f"Голос за скип: {result['count']}/3")
                    track = find_request(session, request_id)
                    if track is not None and callback.message is not None:
                        try:
                            await callback.message.edit_reply_markup(reply_markup=request_keyboard(track))
                        except Exception:
                            pass

            self._monitor_task = asyncio.create_task(self._monitor(bot))
            await self._dp.start_polling(bot, handle_signals=False)
        except Exception as exc:
            log.exception("Telegram bot failed: %s", exc)
            self.error = f"{type(exc).__name__}: {exc}"
        finally:
            self.running = False
            if self._monitor_task is not None:
                self._monitor_task.cancel()
                self._monitor_task = None
            if self._bot is not None:
                try:
                    await self._bot.session.close()
                except Exception:
                    pass

    def _download_source(self, text: str, destination: Path) -> tuple[Path, dict, dict]:
        """Blocking downloader used by the async Telegram handler."""
        chosen: dict[str, Any] = {}
        if SPOTIFY_RE.search(text):
            rows = spotify_import.resolve_tracks(text)
            if not rows:
                raise RuntimeError("Spotify returned no tracks")
            chosen = rows[0]
            path = spotify_import.download_track(
                chosen.get("artist", ""),
                chosen.get("title", ""),
                destination,
            )
        elif YOUTUBE_RE.search(text) or re.match(r"^https?://", text):
            path = spotify_import.download_query(text, destination)
        else:
            path = spotify_import.download_query(text, destination)
        info = audio_metadata.extract_metadata(path)
        return path, chosen, info

    async def _monitor(self, bot: Any) -> None:
        last_key: tuple[str, int] | None = None
        while self.running:
            try:
                session = party.manager.live_session()
                if session is not None:
                    with session.lock:
                        current = (
                            session.tracks[session.current_index]
                            if session.tracks and session.current_index < len(session.tracks)
                            else None
                        )
                    if current is not None and current.telegram_chat_id:
                        key = (session.id, current.index)
                        if key != last_key:
                            last_key = key
                            await bot.send_message(
                                current.telegram_chat_id,
                                f"🔥 Твой трек «{current.title}» прямо сейчас влетает в микс!",
                            )
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                log.debug("Telegram start notification skipped: %s", exc)
            await asyncio.sleep(2.2)


service = TelegramBotService()
