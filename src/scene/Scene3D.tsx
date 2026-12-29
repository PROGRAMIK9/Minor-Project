import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";
import { useStore } from "../state/stores";
import { detectLowEndDevice } from "./quality";
import { createRenderer } from "./renderer";
import { setDetail } from "./materials";
import { requestedRenderer } from "./requested";
import { ALL_EFFECTS } from "./screen";
import { SceneContents } from "./SceneContents";
import { Ground, StudioLight } from "./Stage";

/** Full-screen passes are extra code, so they arrive after the first picture; without them the scene is still whole. */
const Effects = lazy(() => import("./Effects").catch(() => ({ default: () => null })));

/**
 * Frame-rate readout, plus automatic quality: every two slow seconds take one step down.
 * First the full-screen passes go, one by one, then resolution, and last the low profile takes over.
 * Frames after a pause are ignored, because the view only draws when needed.
 */
function PerfProbe({ dpr, onSlow, onFast }: { dpr: number; onSlow: () => void; onFast: () => void }) {
  const setPerf = useStore((s) => s.setPerf);
  const acc = useRef({ frames: 0, time: 0, fps: 0, slow: 0, fast: 0, reported: 0 });
  useFrame(({ gl }, dt) => {
    const a = acc.current;
    const now = performance.now();
    // Counters hold the previous frame here; they are cleared by hand once per frame.
    const { info } = gl as unknown as WebGPURenderer;
    const { drawCalls, triangles } = info.render;
    info.autoReset = false;
    info.reset();
    if (dt < .25) {
      a.frames++;
      a.time += dt;
    }
    if (now - a.reported < 500) return;
    if (a.frames >= 5) {
      const fps = a.frames / a.time;
      a.fps = a.fps ? a.fps * .5 + fps * .5 : fps;
      if (a.time > .35) {
        a.slow = a.fps < 36 ? a.slow + 1 : 0;
        a.fast = a.fps > 45 ? a.fast + 1 : 0;
        if (a.slow >= 4) {
          a.slow = 0;
          onSlow();
        }
        if (a.fast >= 10) {
          a.fast = 0;
          onFast();
        }
      }
    }
    setPerf({ fps: Math.round(a.fps), calls: drawCalls, triangles: Math.round(triangles), dpr });
    a.frames = a.time = 0;
    a.reported = now;
  });
  return null;
}

export default function Scene3D({ onUnavailable }: { onUnavailable: () => void }) {
  const quality = useStore((s) => s.quality);
  const setResolvedQuality = useStore((s) => s.setResolvedQuality);
  const detected = useMemo(() => detectLowEndDevice(), []);
  const [tooSlow, setTooSlow] = useState(false);
  const [forceWebGL, setForceWebGL] = useState(() => requestedRenderer() === "webgl");
  const low = quality === "low" || (quality === "auto" && (detected.low || tooSlow));
  // Graphics built into the processor keep the materials and shadows, without the costly full-screen passes.
  const lite = !low && quality === "auto" && detected.integrated;
  useEffect(() => setResolvedQuality(low ? "low" : lite ? "balanced" : "high"), [low, lite, setResolvedQuality]);
  // Antialiasing and the backend are fixed when a canvas starts, so changing them needs a new one.
  return (
    <Surface
      key={`${low}:${lite}:${forceWebGL}`}
      low={low}
      lite={lite}
      forceWebGL={forceWebGL}
      onTooSlow={() => setTooSlow(true)}
      onLost={() => forceWebGL ? onUnavailable() : setForceWebGL(true)}
      onUnavailable={onUnavailable}
    />
  );
}

function Surface({ low, lite, forceWebGL, onTooSlow, onLost, onUnavailable }: {
  low: boolean;
  lite: boolean;
  forceWebGL: boolean;
  onTooSlow: () => void;
  onLost: () => void;
  onUnavailable: () => void;
}) {
  const setRendererBackend = useStore((s) => s.setRendererBackend);
  const maxDpr = low || lite ? Math.min(window.devicePixelRatio || 1, 1) : Math.min(window.devicePixelRatio || 1, 1.75);
  const [dpr, setDpr] = useState(maxDpr);
  const [ready, setReady] = useState(false);
  const [settled, setSettled] = useState(false);
  const [level, setLevel] = useState(lite ? 1 : ALL_EFFECTS);
  const [animated, setAnimated] = useState(false);
  const steps = useRef(0);
  const current = useRef<ReturnType<typeof createRenderer> | null>(null);
  const callbacks = useRef({ onLost, onUnavailable });
  callbacks.current = { onLost, onUnavailable };

  setDetail(!low);
  useEffect(() => {
    if (!ready || low) return;
    const timer = window.setTimeout(() => setSettled(true), 900);
    return () => window.clearTimeout(timer);
  }, [ready, low]);

  const start = useCallback((canvas: HTMLCanvasElement | OffscreenCanvas) => {
    current.current = createRenderer({
      canvas: canvas as HTMLCanvasElement,
      low,
      forceWebGL,
      onReady: (backend) => {
        setRendererBackend(backend);
        setReady(true);
      },
      onLost: () => callbacks.current.onLost(),
      onError: (error) => {
        console.error("No 3D graphics available.", error);
        callbacks.current.onUnavailable();
      },
    });
    return current.current.renderer as unknown as THREE.WebGLRenderer;
  }, [low, forceWebGL, setRendererBackend]);
  useEffect(() => () => {
    current.current?.dispose();
    setRendererBackend(null);
  }, [setRendererBackend]);

  return (
    <>
      <Canvas
        shadows={!low}
        dpr={dpr}
        // Idle scenes draw nothing; water, dragging and placing are kept moving by Ticker.
        frameloop={ready ? "demand" : "never"}
        camera={{ position: [9, 8, 11], fov: 42, near: .1, far: 250 }}
        gl={start}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = 1;
        }}
        onPointerMissed={(event) => {
          const s = useStore.getState();
          if (event.button === 0 && !s.placing) s.setSelected(null);
        }}
      >
        {ready && (
          <>
            <Redraw />
            {animated && <Ticker />}
            <PerfProbe
              dpr={dpr}
              onSlow={() => {
                if (!low && useStore.getState().quality === "auto" && settled && level > 0) {
                  setLevel(level - 1);
                  return;
                }
                if (dpr <= .75 || ++steps.current > 3) {
                  if (useStore.getState().quality === "auto" && !low) onTooSlow();
                } else setDpr((d) => Math.max(.75, d - .25));
              }}
              // Give resolution back only if it was not taken away repeatedly.
              onFast={() => steps.current < 2 && setDpr((d) => Math.min(maxDpr, d + .25))}
            />
            <StudioLight low={low} shadowMap={lite ? 1024 : 2048} />
            <Ground low={low} />
            <SceneContents low={low} onAnimated={setAnimated} />
            {settled && <Suspense fallback={null}><Effects level={level} glow={!lite} /></Suspense>}
          </>
        )}
      </Canvas>
      {!ready && <div className="scene-loading">Preparing network view…</div>}
    </>
  );
}

/** Draws moving water at up to 60 pictures a second: a 144 Hz screen would otherwise more than double the work. */
function Ticker() {
  // Draws right away: asking for a redraw instead would wait for the next frame and halve the rate at 60 Hz.
  const advance = useThree((s) => s.advance);
  useEffect(() => {
    let last = 0;
    let frame = requestAnimationFrame(function tick(now) {
      frame = requestAnimationFrame(tick);
      if (now - last < 1000 / 60 - 2) return;
      last = now;
      advance(now);
    });
    return () => cancelAnimationFrame(frame);
  }, [advance]);
  return null;
}

/** Pipelines compile in the background, so a few more frames are needed after a change. */
function Redraw() {
  const invalidate = useThree((s) => s.invalidate);
  const components = useStore((s) => s.components);
  const selected = useStore((s) => s.selected);
  useEffect(() => {
    invalidate();
    const timers = [120, 500].map((ms) => window.setTimeout(() => invalidate(), ms));
    return () => timers.forEach(window.clearTimeout);
  }, [invalidate, components, selected]);
  return null;
}
