import type { AudioEngine, DeckId } from '../audio/engine'
import { inspectAudioFile } from './aiMixApi'

/**
 * Load files into a deck immediately, then enrich each track with embedded
 * ID3/FLAC metadata and cover art as the backend inspection completes.
 */
export async function addFilesToDeck(engine: AudioEngine, id: DeckId, files: File[]) {
  const entries = await engine.addFiles(id, files)
  await Promise.allSettled(
    entries.map(async (entry) => {
      if (!entry.file) return
      try {
        const meta = await inspectAudioFile(entry.file)
        engine.updateTrackMetadata(id, entry.id, {
          title: meta.title || entry.title,
          artist: meta.artist || entry.artist,
          album: meta.album,
          coverUrl: meta.cover_url,
          duration: meta.duration && meta.duration > 0 ? meta.duration : undefined,
        })
      } catch {
        // Metadata is optional; filename-derived values remain in place.
      }
    }),
  )
  return entries
}
