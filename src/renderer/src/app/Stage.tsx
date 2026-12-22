import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { LyricsDocument, TrackRef } from '@shared/lyrics';
import type { InterpretationPlan } from '@shared/interpretation';
import { seedFor, type ArtPalette } from '@/design/palette';
import { usePalette } from '@/design/usePalette';
import { useReducedMotion } from '@/design/useReducedMotion';
import { useDirector } from '@/director/store';
import {
  layerStyle,
  sceneTransitions,
  useTicker,
  type LayerPhase,
  type SceneTransitionId,
} from '@/engine';
import { runtime, usePlayback } from '@/state/playback';
import { useScene } from '@/state/scene';
import { findEntry } from '@/visualizations/registry';
import type { SceneProps, VisualizationModule } from '@/visualizations/types';
import { SceneBoundary } from './SceneBoundary';
import { toast } from './toast-store';

interface Frozen {
  lyrics: LyricsDocument | null;
  track: TrackRef | null;
  interpretation: InterpretationPlan | null;
  palette: ArtPalette;
  at: number;
}

/** A scene that crashed: show the plain one instead, and say so. */
function sceneFailed(name: string, error: unknown) {
  console.error(`[stage] ${name} stopped working`, error);
  if (useScene.getState().sceneId === 'prelude') {
    // Nothing plainer to fall back to: at least say so. Picking a scene or song tries again.
    toast(`${name} stopped working. Press S for another scene.`, 'error');
    return;
  }
  toast(`${name} stopped working. Showing Prelude instead.`, 'warning');
  useDirector.getState().setMode('manual');
  useScene.getState().select('prelude');
}

interface Layer {
  key: string;
  mod: VisualizationModule;
  variation: string;
  phase: LayerPhase;
  /** How this layer arrives and, later, leaves. */
  transition: SceneTransitionId;
  /** Exiting layers keep the song they were showing, frozen at the moment they left. */
  frozen?: Frozen;
}

const getTime = () => runtime.position();

let counter = 0;
const nextKey = (sceneId: string, variation: string) => `${sceneId}:${variation}:${counter++}`;

/**
 * Hosts the active visualisation. Scene code is loaded on demand. When the scene, variation or
 * song changes, the old layer sinks back while the new one surfaces, then the old one is
 * unmounted (freeing its DOM/GPU resources). Two scenes are mounted during a change, three for a
 * moment when scenes are switched faster than they can leave.
 *
 * On a song change the outgoing layer keeps showing the *old* song, frozen at its last frame,
 * so the hand-off reads as one conversation ending and the next beginning — never a blank cut.
 */
export function Stage() {
  const sceneId = useScene((s) => s.sceneId);
  const variation = useScene((s) => s.variation);
  const quality = useScene((s) => s.quality);
  const lyrics = usePlayback((s) => s.lyrics);
  const track = usePlayback((s) => s.track);
  const discontinuity = usePlayback((s) => s.discontinuity);
  const interpretation = useDirector((s) => s.interpretation);
  const palette = usePalette(track);
  const reducedMotion = useReducedMotion();
  // Read through a ref so the hand-off helper below stays stable across renders.
  const reducedRef = useRef(reducedMotion);
  useEffect(() => {
    reducedRef.current = reducedMotion;
  }, [reducedMotion]);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [label, setLabel] = useState<string | null>(null);
  /** A song change that also changes scene: the outgoing layer must keep the old song. */
  const pendingFrozen = useRef<Layer['frozen'] | undefined>(undefined);

  // Remember what the outgoing song looked like on its last frame.
  const last = useRef<{
    key: string | null;
    at: number;
    lyrics: LyricsDocument | null;
    track: TrackRef | null;
    interpretation: InterpretationPlan | null;
    palette: ArtPalette;
  }>({
    key: null,
    at: 0,
    lyrics: null,
    track: null,
    interpretation: null,
    palette,
  });
  useTicker(() => {
    const s = usePlayback.getState();
    if ((s.track?.key ?? null) === last.current.key) last.current.at = getTime();
  });

  /** Retire current layers and surface a new one (after the next two frames, so CSS animates). */
  const surface = (
    mod: VisualizationModule,
    v: string,
    frozen?: Layer['frozen'],
    transition: SceneTransitionId = 'sink',
  ) => {
    const id: SceneTransitionId = reducedRef.current ? 'fade' : transition;
    const key = nextKey(mod.meta.id, v);
    const retiring: string[] = [];
    setLayers((prev) => {
      // A layer already on its way out finishes its own exit undisturbed — but only the newest
      // one, so quick switching never piles scenes up.
      const leaving = prev.findLastIndex((l) => l.phase === 'exit');
      return [
        ...prev
          .filter((l, i) => l.phase !== 'exit' || i === leaving)
          .map((l) => {
            if (l.phase === 'exit') return l;
            retiring.push(l.key);
            return { ...l, phase: 'exit' as const, transition: id, frozen: l.frozen ?? frozen };
          }),
        { key, mod, variation: v, phase: 'enter', transition: id },
      ];
    });
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        setLayers((prev) => prev.map((l) => (l.key === key ? { ...l, phase: 'live' } : l))),
      ),
    );
    setTimeout(
      () => setLayers((prev) => prev.filter((l) => !retiring.includes(l.key))),
      sceneTransitions[id].totalMs,
    );
  };

  useEffect(() => {
    let cancelled = false;
    const entry = findEntry(sceneId);
    if (!entry) return;
    entry.load().then(
      (mod) => {
        if (cancelled) return;
        const frozen = pendingFrozen.current;
        pendingFrozen.current = undefined;
        surface(mod, variation, frozen, useScene.getState().transition);
        const v = mod.meta.variations.find((x) => x.id === variation);
        setLabel(`${mod.meta.name}${v && mod.meta.variations.length > 1 ? ` · ${v.name}` : ''}`);
      },
      (err: unknown) => {
        if (!cancelled && sceneId !== 'prelude') sceneFailed(entry.meta.name, err);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [sceneId, variation]);

  // Song change: hand over from the old conversation to the new one. Before anything is painted, so
  // the new song never shows, even for a frame, in the scene that is about to leave.
  const layersRef = useRef(layers);
  useLayoutEffect(() => {
    layersRef.current = layers;
  }, [layers]);
  useLayoutEffect(() => {
    const prev = last.current;
    const key = track?.key ?? null;
    if (prev.key === key) return;
    const frozen = {
      lyrics: prev.lyrics,
      track: prev.track,
      interpretation: prev.interpretation,
      palette: prev.palette,
      at: prev.at,
    };
    last.current = { key, at: 0, lyrics, track, interpretation, palette };
    const live = layersRef.current.find((l) => l.phase !== 'exit');
    if (prev.key === null || !live) return;
    const scene = useScene.getState();
    // The director may open the new song in a different scene: that scene change will do the
    // hand-off. Its code may still be loading, so the old song is held in place until then.
    if (live.mod.meta.id !== scene.sceneId || live.variation !== scene.variation) {
      pendingFrozen.current = frozen;
      setLayers((ls) =>
        ls.map((l) => (l.key === live.key ? { ...l, frozen: l.frozen ?? frozen } : l)),
      );
    } else if (!reducedMotion || live.frozen) surface(live.mod, live.variation, frozen);
    // The analysis is copied as it was when the song changed; later refinements don't hand over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track, lyrics, reducedMotion]);

  // Lyrics can arrive or change for the same song (imported, edited): keep the hand-off copy fresh.
  useEffect(() => {
    if ((track?.key ?? null) === last.current.key) {
      last.current.lyrics = lyrics;
      last.current.interpretation = interpretation;
      last.current.palette = palette;
    }
  }, [track, lyrics, interpretation, palette]);

  // The scene name appears briefly after a switch, then gets out of the way.
  useEffect(() => {
    if (!label) return;
    const t = setTimeout(() => setLabel(null), 2200);
    return () => clearTimeout(t);
  }, [label]);

  return (
    <main className="stage" data-testid="stage" data-scene={sceneId} data-variation={variation}>
      <div className={`stage__label caps ${label ? 'is-shown' : ''}`}>{label}</div>
      {layers.map((l) => {
        const f = l.frozen;
        const props: SceneProps = {
          lyrics: f ? f.lyrics : lyrics,
          track: f ? f.track : track,
          interpretation: f ? f.interpretation : interpretation,
          variation: l.variation,
          quality,
          reducedMotion,
          seed: seedFor((f ? f.track : track)?.key ?? ''),
          getTime: f ? () => f.at : getTime,
          discontinuity,
        };
        const { Scene } = l.mod;
        // Each layer wears its own song's colours, so a song on its way out keeps them.
        const tint = f ? f.palette : palette;
        return (
          <div
            key={l.key}
            className="scene-layer"
            data-phase={l.phase}
            style={{
              ...layerStyle(sceneTransitions[l.transition], l.phase),
              ['--tint-1' as string]: tint.tint1,
              ['--tint-2' as string]: tint.tint2,
            }}
          >
            <SceneBoundary
              onError={(e) => {
                // A layer on its way out just disappears; the scene that replaces it is fine.
                if (l.phase === 'exit') console.error('[stage] an outgoing scene failed', e);
                else sceneFailed(l.mod.meta.name, e);
              }}
            >
              <Scene {...props} />
            </SceneBoundary>
          </div>
        );
      })}
    </main>
  );
}
