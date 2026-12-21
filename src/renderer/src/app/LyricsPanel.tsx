import { useRef, useState, type ChangeEvent } from 'react';
import type { SectionPlan } from '@shared/interpretation';
import { EdgePanel } from '@/design/EdgePanel';
import { Icon } from '@/design/Icon';
import { useDirector } from '@/director/store';
import { backToDemo, importLyricsFile, openAudioFiles, type ImportResult } from '@/lyrics/importer';
import { toLrc } from '@/lyrics/formats';
import { lyricsLibrary } from '@/lyrics/library';
import { usePlayback } from '@/state/playback';
import { findEntry } from '@/visualizations/registry';
import { formatTime } from './format';
import { openTimingEditor } from './timing';
import { toast } from './toast-store';
import { seekTo } from './transport';
import { useUi } from './ui';
import './panels.css';

const syncLabel = { word: 'Word-synced', line: 'Line-synced', none: 'Not timed' } as const;

const kindLabel = (s: SectionPlan) =>
  s.kind === 'pre-chorus'
    ? 'Pre-chorus'
    : s.kind.charAt(0).toUpperCase() +
      s.kind.slice(1) +
      (s.occurrence ? ` ${s.occurrence + 1}` : '');

function sceneName(sceneId: string, variation: string): string {
  const meta = findEntry(sceneId)?.meta;
  if (!meta) return sceneId;
  const v = meta.variations.find((x) => x.id === variation);
  return meta.variations.length > 1 && v ? `${meta.name} · ${v.name}` : meta.name;
}

async function undoImport(trackKey: string) {
  try {
    if (await lyricsLibrary.restorePrevious(trackKey)) toast('Your earlier lyrics are back.');
  } catch {
    toast('Your earlier lyrics couldn’t be restored.', 'error');
  }
}

async function removeLyrics(trackKey: string) {
  try {
    const removed = await lyricsLibrary.remove(trackKey);
    toast(
      'Your lyrics for this song were removed.',
      'info',
      null,
      removed
        ? {
            label: 'Undo',
            run: () =>
              void lyricsLibrary
                .restore(removed)
                .catch(() => toast('Your lyrics couldn’t be put back.', 'error')),
          }
        : null,
    );
  } catch {
    toast('Your lyrics couldn’t be removed.', 'error');
  }
}

/** Report an import to the user: one line, plus any warnings as detail. */
export function report(r: ImportResult): void {
  toast(
    r.message,
    r.ok ? (r.warnings.length ? 'warning' : 'success') : 'error',
    r.warnings.join(' ') || null,
    r.replacedFor ? { label: 'Undo', run: () => void undoImport(r.replacedFor!) } : null,
  );
}

export const reportSkipped = (name: string) =>
  toast(`"${name}" can’t be played, so it was skipped.`, 'warning');

export function LyricsPanel() {
  const open = useUi((s) => s.lyricsPanel);
  const track = usePlayback((s) => s.track);
  const lyrics = usePlayback((s) => s.lyrics);
  const origin = usePlayback((s) => s.lyricsOrigin);
  const fileName = usePlayback((s) => s.lyricsFileName);
  const sourceKind = usePlayback((s) => s.sourceKind);
  const interp = useDirector((s) => s.interpretation);
  const plan = useDirector((s) => s.plan);
  const sectionIndex = useDirector((s) => s.sectionIndex);
  const mode = useDirector((s) => s.mode);
  const lyricInput = useRef<HTMLInputElement>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const hasPrevious = !!(track && origin === 'imported' && lyricsLibrary.get(track.key)?.previous);

  const onLyricFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    try {
      report(await importLyricsFile(file));
    } finally {
      setBusy(false);
    }
  };
  const onAudioFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!files.length) return;
    setBusy(true);
    try {
      report(await openAudioFiles(files, reportSkipped));
    } finally {
      setBusy(false);
    }
  };
  const exportLrc = async () => {
    if (!lyrics || !track) return;
    const text = toLrc(lyrics, {
      title: track.title,
      artist: track.artists.join(', '),
      album: track.album,
      lengthMs: track.durationMs,
    });
    const saved = await window.afterglow?.lyrics.export({
      fileName: `${track.artists[0] ?? 'Lyrics'} - ${track.title}.lrc`,
      text,
    });
    if (saved) toast('Lyrics exported.', 'success');
  };

  const cueFor = (i: number) => plan?.cues.find((c) => c.sections.includes(i));

  return (
    <EdgePanel
      className={`side-panel lyrics-panel ${open ? 'is-open' : ''}`}
      intensity="quiet"
      radius={14}
      data-testid="lyrics-panel"
      role="region"
      aria-label="Lyrics"
      inert={!open}
    >
      <div className="side-panel__head">
        <span className="caps">Lyrics</span>
        <button
          className="iconbtn"
          aria-label="Close lyrics panel"
          onClick={() => useUi.getState().toggleLyricsPanel(false)}
        >
          <Icon name="close" size={14} />
        </button>
      </div>

      <div className="side-panel__scroll">
        <section className="lp-block">
          <div className="lp-track">{track?.title ?? 'Nothing playing'}</div>
          <div className="lp-sub">
            {origin === 'imported'
              ? `Your lyrics${fileName ? ` · ${fileName}` : ''}`
              : origin === 'demo'
                ? 'Demo lyrics'
                : origin === 'draft'
                  ? 'Being timed'
                  : 'No lyrics for this song yet'}
            {lyrics && lyrics.lines.length > 0 && (
              <>
                {' · '}
                <span data-testid="lyrics-sync">{syncLabel[lyrics.sync]}</span> ·{' '}
                {lyrics.lines.length} lines
              </>
            )}
          </div>
          <div className="lp-actions">
            <button
              className="btn"
              disabled={!track || busy}
              onClick={() => lyricInput.current?.click()}
              data-testid="import-lyrics"
            >
              <Icon name="lyrics" size={14} /> Import lyrics…
            </button>
            <button
              className="btn"
              disabled={!track}
              onClick={openTimingEditor}
              data-testid="open-editor"
            >
              <Icon name="tap" size={14} /> {lyrics?.lines.length ? 'Adjust timing' : 'Time lyrics'}
            </button>
            {lyrics && lyrics.lines.length > 0 && window.afterglow && (
              <button className="btn btn--quiet" onClick={() => void exportLrc()}>
                Export .lrc
              </button>
            )}
            {hasPrevious && (
              <button className="btn btn--quiet" onClick={() => void undoImport(track.key)}>
                Previous version
              </button>
            )}
            {origin === 'imported' && track && (
              <button className="btn btn--quiet" onClick={() => void removeLyrics(track.key)}>
                Remove mine
              </button>
            )}
          </div>
          <p className="lp-hint">
            .lrc, .srt or plain text. Your lyrics stay on this computer. Plain text opens the timing
            editor so you can tap along.
          </p>
        </section>

        <section className="lp-block">
          <div className="caps lp-label">Audio</div>
          <div className="lp-actions">
            <button
              className="btn"
              disabled={busy}
              onClick={() => audioInput.current?.click()}
              data-testid="open-audio"
            >
              <Icon name="note" size={14} /> Open audio file…
            </button>
            {sourceKind !== 'demo' && (
              <button className="btn btn--quiet" onClick={backToDemo}>
                Back to demo songs
              </button>
            )}
          </div>
          <p className="lp-hint">Or drop files anywhere on the window.</p>
        </section>

        {interp && (
          <section className="lp-block">
            <div className="lp-row-head">
              <span className="caps lp-label">Song map</span>
              <div className="seg" role="group" aria-label="Director">
                <button
                  className={mode === 'auto' ? 'is-on' : ''}
                  onClick={() => useDirector.getState().setMode('auto')}
                  data-testid="director-auto"
                >
                  Auto
                </button>
                <button
                  className={mode === 'manual' ? 'is-on' : ''}
                  onClick={() => useDirector.getState().setMode('manual')}
                >
                  Manual
                </button>
              </div>
            </div>
            <ol className="song-map" data-testid="song-map-list">
              {interp.sections.map((s) => {
                const cue = cueFor(s.index);
                const starts = cue && cue.sections[0] === s.index;
                return (
                  <li key={s.index}>
                    <button
                      className={`song-map__row ${s.index === sectionIndex ? 'is-now' : ''}`}
                      data-kind={s.kind}
                      aria-current={s.index === sectionIndex ? 'true' : undefined}
                      onClick={() => seekTo(s.startMs)}
                    >
                      <span className="song-map__time tabular">{formatTime(s.startMs)}</span>
                      <span className="song-map__kind">{kindLabel(s)}</span>
                      <span className="song-map__what">
                        {s.themes
                          .slice(0, 2)
                          .map((t) => t.id)
                          .join(', ') || '—'}
                        <em> · {s.mood.label}</em>
                      </span>
                      <span className="song-map__scene">
                        {starts && cue ? sceneName(cue.sceneId, cue.variation) : ''}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
            {interp.sections.every((x) => !x.themes.length) && (
              <p className="lp-hint">
                Themes are only recognised in English for now. Scenes follow the song’s shape.
              </p>
            )}
            <p className="lp-hint">
              <b>S</b> / <b>V</b> pick a scene yourself · <b>A</b> director on/off · <b>X</b> skip
              this scene here
            </p>
          </section>
        )}
      </div>

      <input
        ref={lyricInput}
        type="file"
        hidden
        accept=".lrc,.elrc,.srt,.vtt,.txt,text/plain"
        onChange={(e) => void onLyricFile(e)}
        data-testid="lyrics-file-input"
      />
      <input
        ref={audioInput}
        type="file"
        hidden
        multiple
        accept="audio/*,.mp3,.m4a,.aac,.flac,.wav,.ogg,.opus"
        onChange={(e) => void onAudioFiles(e)}
        data-testid="audio-file-input"
      />
    </EdgePanel>
  );
}
