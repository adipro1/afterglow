# Phase 4.5 — Hardening

Before going further, everything built so far was given to an independent reviewer, and what it
found was fixed. That was done three times; the third review found no serious fault. This page says what changed and what is still open.

## What changed

**Your work is safe.** Unsaved timing can't be lost by closing, switching song or importing. Every
import can be undone. Failed saves and exports are reported. Timing always saves, however far lyrics
are moved.

**More lyric files work.** Older text encodings, files with two languages, several lines at the same
moment, subtitles without empty lines between them, and languages written without spaces (Japanese, Chinese, Thai) or right to left (Arabic).

**Your own music.** Titles and covers are read from the file. The same song is recognised by its
sound, even if you rename the file or edit its tags, and two songs that end in the same silence are
never confused. A damaged file is skipped with a message.

**Colour follows the song.** Two colours are taken from the cover, always light enough to read.
Songs without a cover get their own drawn one. Covers are never cropped or altered. When
songs change, the outgoing scene keeps its own colours.

**The scenes were reworked.**

| Scene       | What is new                                                                                        |
| ----------- | -------------------------------------------------------------------------------------------------- |
| Thread      | Typed words travel from the field into their bubble; larger text; older lines step back            |
| Lock Screen | The phone fills the frame; your lines are written on their card word by word                       |
| Drift       | Older messages make room before the next arrives; sent lines are written in the air, then enclosed |
| Prelude     | Lines move between places without flashing; words rise into light; long breaks show a growing line |

The camera now moves in slowly for louder parts of a song.

**Easier to use.** Side panels no longer cover the scene. `?` lists all shortcuts. The first start
says how to begin. With Windows' reduced-motion setting on,
nothing travels or drifts and scenes simply fade into each other.

**Sturdier.** If a scene fails, the app shows Prelude and carries on. The app's window can't open
other sites, use the camera or run outside code. It is served from its own private address, so it
can't read other files on the computer, and the packaged app checks that its code is unchanged.

## How it was checked

- Unit tests, and end-to-end tests that drive the real app, including very long lines, a word that
  fits on no line, Japanese, Arabic, keyboard only, reduced motion (measured while playing), quick
  scene switching, and a restart.
- Speed, measured alone on mains power: see the table in
  [phase-4-lyrics-director.md](phase-4-lyrics-director.md#speed).
- The packaged app was built, started and played (without an installer).

## Still open

- The **installer** itself has not been built or tried; that is phase 9.
- **Speed on battery** was not measured this time.
- No long memory test yet; it is now part of every phase's finish line.
