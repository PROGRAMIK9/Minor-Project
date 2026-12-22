import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { Copy, Printer, X } from "lucide-react";
import markerUrl from "../../shared/marker/pipelab-marker.png";
import { apiBaseUrl } from "../services/api";

const STORAGE_KEY = "pipelab.deviceApi";
const LOCAL = /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/;

/** The link the Unity app opens: pipelab://join?api=…&project=… (also read by HoloLens from the QR code). */
export const joinLink = (api: string, project: string) =>
  `pipelab://join?api=${encodeURIComponent(api.replace(/\/$/, ""))}&project=${encodeURIComponent(project)}`;

const isLocal = (url: string) => {
  try {
    return LOCAL.test(new URL(url).hostname);
  } catch {
    return true;
  }
};

/**
 * "Open on device": the QR code that joins this project from a phone, HoloLens 2
 * or XREAL One Pro, and a printable sheet with the registration marker.
 */
export default function DeviceDialog({ projectId, onClose }: { projectId: string | null; onClose: () => void }) {
  const [api, setApi] = useState(() => localStorage.getItem(STORAGE_KEY) ?? apiBaseUrl);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const link = useMemo(() => (projectId ? joinLink(api, projectId) : null), [api, projectId]);
  const local = isLocal(api);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEY, api);
  }, [api]);

  useEffect(() => {
    if (!link) return setQr(null);
    let live = true;
    // Medium error correction: still reads when the sheet is creased or glossy.
    void QRCode.toDataURL(link, { errorCorrectionLevel: "M", margin: 2, width: 480 }).then((url) => {
      if (live) setQr(url);
    });
    return () => {
      live = false;
    };
  }, [link]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const printSheet = () => {
    document.body.classList.add("print-device-sheet");
    const done = () => {
      document.body.classList.remove("print-device-sheet");
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    window.print();
  };

  return (
    <div className="device-backdrop" role="presentation" onClick={onClose}>
      <section
        className="device-dialog panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="device-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="device-head">
          <div>
            <span className="eyebrow">Mixed reality</span>
            <h2 id="device-title">Open on device</h2>
          </div>
          <button className="icon-button" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>

        {!projectId ? (
          <p className="device-note">Connecting to the service… the code appears once the project is saved.</p>
        ) : (
          <div className="device-body">
            <figure className="device-qr">
              {qr ? <img src={qr} alt="QR code that opens this project in PipeLab XR" /> : <div className="device-qr-wait" />}
              <figcaption>Scan with the phone camera, or look at it with HoloLens 2.</figcaption>
            </figure>
            <div className="device-side">
              <label className="device-field">
                <span>Service address on this Wi-Fi</span>
                <input
                  className="input"
                  value={api}
                  spellCheck={false}
                  onChange={(e) => setApi(e.target.value.trim())}
                  aria-describedby="device-api-help"
                />
              </label>
              <p id="device-api-help" className={`device-note ${local ? "warn" : ""}`}>
                {local ? (
                  <>
                    A headset or phone can't reach localhost. Enter this computer's Wi-Fi address (for example
                    http://192.168.1.20:8000) and start the service with <code className="nowrap">--host 0.0.0.0</code>.
                  </>
                ) : (
                  "Devices on the same network use this address. Changes sync both ways, live."
                )}
              </p>
              <div className="device-link">
                <code>{link}</code>
                <button
                  className="btn ghost"
                  onClick={() => {
                    if (!link) return;
                    void navigator.clipboard?.writeText(link).then(() => {
                      setCopied(true);
                      setTimeout(() => setCopied(false), 1600);
                    });
                  }}
                >
                  <Copy size={14} /> {copied ? "Copied" : "Copy link"}
                </button>
              </div>
              <ol className="device-steps">
                <li><b>Phone</b> Scan the code, then point the camera at the printed marker, or tap a table to stand the model there. Pinch to resize.</li>
                <li><b>HoloLens 2</b> Open PipeLab XR and look at the code: it joins and anchors the model where the code lies.</li>
                <li><b>XREAL One Pro</b> Scan the code with the Beam Pro, put the glasses on and look at the marker. Without XREAL Eye the model floats ahead of you.</li>
              </ol>
              <button className="btn primary" onClick={printSheet}>
                <Printer size={14} /> Print marker sheet
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Printed, not shown: true-size marker and code with the placement rule. */}
      <article className="device-sheet" aria-hidden="true">
        <h1>PipeLab · registration sheet</h1>
        <p>
          Lay the square for your device flat where the model should stand (the centre of the web grid; cut the two
          apart if you use both). The arrow points to the back of the scene. Print at 100% scale: the marker must
          measure 150 mm across.
        </p>
        <div className="device-sheet-row">
          <figure>
            <img className="sheet-marker" src={markerUrl} alt="" />
            <figcaption>Phone and XREAL marker · 150 mm</figcaption>
          </figure>
          <figure className="sheet-qr-figure">
            {qr && <img className="sheet-qr" src={qr} alt="" />}
            <figcaption>
              HoloLens 2 code · 70 mm · joins this project
              <span className="sheet-link">{link}</span>
            </figcaption>
          </figure>
        </div>
      </article>
    </div>
  );
}
