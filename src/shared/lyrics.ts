import { z } from 'zod';

/** A single timed word (or grapheme cluster group) inside a line. Times are song-relative ms. */
export const LyricWordSchema = z.object({
  text: z.string(),
  startMs: z.number().nonnegative(),
  endMs: z.number().nonnegative(),
  /** Follows the word before it without a space (Japanese, Chinese, Thai, sung syllables). */
  joined: z.boolean().optional(),
});
export type LyricWord = z.infer<typeof LyricWordSchema>;

export const LyricLineSchema = z.object({
  id: z.string(),
  startMs: z.number().nonnegative(),
  endMs: z.number().nonnegative(),
  text: z.string(),
  /** Present only when the source has word-level timing. */
  words: z.array(LyricWordSchema).optional(),
  /** Optional vocalist id, e.g. 'lead', 'feat', 'bg'. */
  singer: z.string().optional(),
});
export type LyricLine = z.infer<typeof LyricLineSchema>;

export const LyricsSyncLevelSchema = z.enum(['word', 'line', 'none']);
export type LyricsSyncLevel = z.infer<typeof LyricsSyncLevelSchema>;

export const LyricsDocumentSchema = z.object({
  trackKey: z.string(),
  sync: LyricsSyncLevelSchema,
  language: z.string().optional(),
  lines: z.array(LyricLineSchema),
  source: z.object({ provider: z.string(), attribution: z.string().optional() }),
});
export type LyricsDocument = z.infer<typeof LyricsDocumentSchema>;

/**
 * The timing editor's working copy: every line, timed or not. Kept next to the playable document
 * so a half-timed song can be picked up again exactly where it was left.
 */
export const DraftSchema = z.object({
  trackKey: z.string().min(1).max(512),
  offsetMs: z.number(),
  source: LyricsDocumentSchema.shape.source,
  lines: z
    .array(
      z.object({
        text: z.string(),
        startMs: z.number().nullable(),
        /** An explicit end (a silence after the line). null = until the next line. */
        endMs: z.number().nullable(),
        words: z.array(
          z.object({
            text: z.string(),
            startMs: z.number().nullable(),
            joined: z.boolean().optional(),
          }),
        ),
        singer: z.string().optional(),
      }),
    )
    .max(5000),
});
export type Draft = z.infer<typeof DraftSchema>;

export const TrackRefSchema = z.object({
  key: z.string(),
  title: z.string(),
  artists: z.array(z.string()),
  album: z.string().optional(),
  durationMs: z.number().positive(),
  artworkUrl: z.string().optional(),
  externalUrl: z.string().optional(),
});
export type TrackRef = z.infer<typeof TrackRefSchema>;
