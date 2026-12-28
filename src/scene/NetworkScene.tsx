import { Component, lazy, Suspense, useCallback, useEffect, useState } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { useStore } from "../state/stores";
import { requestedRenderer } from "./requested";
import StaticNetwork from "./StaticNetwork";

// three.js is large: the page itself can show up before it has arrived.
// Its download starts right away, next to the project data.
const early = requestedRenderer() === "2d" ? null : import("./Scene3D");
early?.catch(() => {}); // reported by the boundary below
const Scene3D = lazy(() => early ?? import("./Scene3D"));

class CanvasErrorBoundary extends Component<
  { children: ReactNode; onError: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error, _info: ErrorInfo) {
    console.error("The 3D view stopped, switching to the 2D editor.", error);
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

/** WebGPU, else WebGL2, else a 2D editor. */
export default function NetworkScene() {
  const setRendererBackend = useStore((s) => s.setRendererBackend);
  const [flat, setFlat] = useState(() => requestedRenderer() === "2d");
  const fallBack = useCallback(() => setFlat(true), []);
  useEffect(() => {
    if (flat) setRendererBackend("2d");
  }, [flat, setRendererBackend]);
  if (flat) return <StaticNetwork />;
  return (
    <CanvasErrorBoundary onError={fallBack}>
      <Suspense fallback={<div className="scene-loading">Preparing network view…</div>}>
        <Scene3D onUnavailable={fallBack} />
      </Suspense>
    </CanvasErrorBoundary>
  );
}
