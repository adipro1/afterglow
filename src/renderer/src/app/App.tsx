import { useEffect, useLayoutEffect } from 'react';
import { usePalette } from '@/design/usePalette';
import { useReducedMotion } from '@/design/useReducedMotion';
import { setReducedMotion } from '@/engine';
import { useEditor } from '@/lyrics/editor-store';
import { usePlayback } from '@/state/playback';
import { DropTarget } from './DropTarget';
import { LyricsPanel } from './LyricsPanel';
import { NowPlayingDock } from './NowPlayingDock';
import { Stage } from './Stage';
import { StatusCluster } from './StatusCluster';
import { TimingEditor } from './TimingEditor';
import { TitleBar } from './TitleBar';
import { Toast } from './Toast';
import { useIdle, useShortcuts, useWindowState, useWindowWidth } from './hooks';
import { Shortcuts } from './Shortcuts';
import { useUi } from './ui';
import { welcome } from './welcome';
import './app.css';

export function App() {
  const win = useWindowState();
  const track = usePlayback((s) => s.track);
  const palette = usePalette(track);
  const idle = useIdle(2800, win.isFullScreen);
  useShortcuts(win.isFullScreen);

  const reducedMotion = useReducedMotion();
  useLayoutEffect(() => setReducedMotion(reducedMotion), [reducedMotion]);

  useEffect(welcome, []);

  // An open side panel takes its strip of the window; the stage steps aside and stays whole.
  const lyricsOpen = useUi((s) => s.lyricsPanel);
  const editorOpen = useEditor((s) => s.open);
  const width = useWindowWidth();
  const panel = editorOpen ? 440 : lyricsOpen ? 404 : 0;
  const stageScale = panel ? Math.max(0.45, (width - panel) / width) : 1;

  // Content tint follows the artwork; the chrome never changes colour.
  useEffect(() => {
    const root = document.documentElement.style;
    root.setProperty('--tint-1', palette.tint1);
    root.setProperty('--tint-2', palette.tint2);
  }, [palette.tint1, palette.tint2]);

  const chromeHidden = win.isFullScreen && idle;

  return (
    <div
      className={`app ${win.isFullScreen ? 'is-fullscreen' : ''} ${win.isFocused ? '' : 'is-blurred'} ${chromeHidden ? 'is-idle' : ''}`}
      style={{ ['--stage-scale' as string]: stageScale, ['--panel-w' as string]: `${panel}px` }}
    >
      {!win.isFullScreen && <TitleBar isMaximized={win.isMaximized} hidden={false} />}
      <Stage />
      <NowPlayingDock hidden={chromeHidden} />
      <StatusCluster isFullScreen={win.isFullScreen} hidden={chromeHidden} />
      <LyricsPanel />
      <TimingEditor />
      <Shortcuts />
      <Toast />
      <DropTarget />
      <div className="grain" aria-hidden />
    </div>
  );
}
