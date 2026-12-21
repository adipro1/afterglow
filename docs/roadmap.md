# AFTERGLOW — updated plan

_Status: proposal, waiting for the owner's approval · 22 Dec 2026. Once approved it replaces the
roadmap in §11 of [phase-0-plan.md](phase-0-plan.md)._

## In short

- The foundation, the first scenes, the motion engine and the lyrics system are done and have been
  through a critical review (see [phase-4.5-hardening.md](phase-4.5-hardening.md)).
- **What the app lacks most is variety.** It has two looks: messages and plain type. The director
  can only be as good as the scenes it can choose from.
- So the plan changes in three ways:
  1. **Three contrasting scenes come before Spotify**, starting with a short 3D trial.
  2. **8–10 excellent scenes instead of 25.** Each gets a storyboard you approve before it is built.
  3. **Settings, sync offset and quality levels come early**, because every later phase needs them.

## The phases

| Phase                    | What you get                                                                                                                                                                                                                                                      | Done when                                                                                                                                                  |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **5 · Three new worlds** | A 3D trial (a few days at most, may be thrown away), then: **Type** (the words themselves are the scene), **Night Drive** (cinematic 3D), **Room** (a place whose light and weather follow the song). Small Settings panel: quality, reduced motion, sync offset. | You approved a storyboard for each; every scene looks good paused at 10 moments and holds 60 fps on this laptop; the director uses all of them in one song |
| **6 · Spotify**          | Sign in, show what is playing, keep lyrics in time with it                                                                                                                                                                                                        | Pause, seek, skip, lost connection, expired sign-in and rate limits all handled; tested against a fake server first, then for real                         |
| **7 · More scenes**      | 3–5 more, one or two at a time, chosen from what your own songs need                                                                                                                                                                                              | Same bar as phase 5                                                                                                                                        |
| **8 · Everyday app**     | Scene gallery, desktop widget, full Settings, your lyrics library in one place                                                                                                                                                                                    | Everything reachable by keyboard; nothing needs explaining                                                                                                 |
| **9 · Release**          | Installer, icon, updates, a short guide                                                                                                                                                                                                                           | Installed, updated and removed on a clean Windows account; one-hour memory test                                                                            |

### Phase 5 in more detail

- **The 3D trial decides the rest.** One plain 3D scene, measured on the Iris Xe graphics. Budget:
  60 fps with at least 4 ms to spare per frame, no more than 60 MB of graphics memory, under
  300 KB of extra code, loaded only when a 3D scene is shown. If it misses the budget, the
  cinematic scene is built from layered flat images with depth instead.
- **Order:** Type first (lowest risk, most different from Messages), then Night Drive, then Room.
- **Storyboards:** six frames per scene (opening, quiet line, busy line, chorus, break, ending),
  before any code.

### Phase 6 in more detail

- **Song identity.** The same song has a different name and length on Spotify than in your own
  files. Lyrics must attach to the song, not to one source, and never to the wrong version.
- **Sync offset** per device (Bluetooth headphones can be 200 ms late) and per song.
- **Timing editor with Spotify playing.** We only ask Spotify for permission to _see_ playback, not
  control it, so the editor can follow but not seek. It will say so.
- **Rules we keep:** covers are shown whole and unaltered; the Spotify logo and a link back to the
  song appear wherever its titles or covers do; nothing from Spotify goes to any AI model; no
  unofficial access and no recording of its audio.
- **Security first.** Before any sign-in code: a review of the app's own window, its permissions and
  its connections. (The private address and locked-down package are already in place.)
- **Sign-in secrets** stay in Windows' protected storage, never in the app's window, logs or repo.

## Every phase must also pass

- All checks and end-to-end tests, including difficult lyrics, keyboard-only use, reduced motion.
- 60 fps on every scene, measured alone and on mains power; also noted on battery.
- A packaged copy starts and plays.
- An independent review with no real bug left open.
- A try with real music and lyric files of many kinds, not only test material.
- Motion measured while it plays, not only in still pictures.
- 20 minutes of play without memory growing steadily.

## What I need from you

1. **Approve the order**, or tell me you'd rather have Spotify first.
2. **Spotify's permission in writing.** Its public rules forbid timing lyrics to its music, so your
   permission is what makes phase 6 possible. Please check it covers (a) lyrics timed to playback
   and (b) how many people may use it. Without special approval an app is limited to 5 named users,
   and its owner needs Premium. Keep the document private; it doesn't belong in the repo.
3. **GitHub → Settings → Emails → "Keep my email addresses private"**: please switch it on yourself.
   Your oldest commits stay as they are, as you decided.

## Corrections to the original plan

- **GSAP is not used.** Our own time-based motion engine does the job and jumps exactly when seeking.
- **Letters and words** are split with the browser's `Intl.Segmenter`, for scripts without spaces.
- **The frame loop keeps running while paused**, because the ambient motion continues; the browser
  stops it when the window is hidden.
- **Speed is measured by a test**, not by an on-screen display.
