import { useCallback, useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { Copy, Printer, RefreshCw, X } from "lucide-react";
import markerUrl from "../../shared/marker/pipelab-marker.png";
import { apiBaseUrl } from "../services/api";

const STORAGE_KEY = "pipelab.deviceApi";
const LOCAL = /^(localhost|127\.|\[::1\]|0\.0\.0\.0)/;

/**
 * What the QR code holds: the service's own join page. A phone camera opens an
 * http link (it may ignore pipelab://), and the page hands over to the app;
 * HoloLens 2 reads the same URL straight from the code.
 */
export const joinUrl = (api: string, project: string) =>
  `${api.replace(/\/$/, "")}/join?project=${encodeURIComponent(project)}`;

export const isLocal = (url: string) => {
  try {
    return LOCAL.test(new URL(url).hostname);
  } catch {
    return true;
  }
};

type Network = { public_url: string | null; addresses: { url: string; reachable: boolean }[]; suggested: string | null };
type Check = "checking" | "ok" | "listens-locally" | "no-network" | "manual";

/**
 * "On device": the QR code that joins this project from a phone, HoloLens 2
 * or XREAL One Pro, and a printable sheet with the registration marker. The
 * service reports its own Wi-Fi address and whether devices can reach it.
 */
export default function DeviceDialog({ projectId, onClose }: { projectId: string | null; onClose: () => void }) {
  const [api, setApi] = useState(() => localStorage.getItem(STORAGE_KEY) ?? apiBaseUrl);
  const [check, setCheck] = useState<Check>(() => (localStorage.getItem(STORAGE_KEY) ? "manual" : "checking"));
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const link = useMemo(() => (projectId ? joinUrl(api, projectId) : null), [api, projectId]);

  const detect = useCallback(async () => {
    localStorage.removeItem(STORAGE_KEY);
    // Opened over the network already (not localhost): devices can use the same address.
    if (!isLocal(apiBaseUrl)) {
      setApi(apiBaseUrl);
      setCheck("ok");
      return;
    }
    setCheck("checking");
    try {
      const response = await fetch(`${apiBaseUrl}/network`);
      const net = (await response.json()) as Network;
      if (net.suggested) {
        setApi(net.suggested);
        setCheck("ok");
      } else if (net.addresses.length) {
        setApi(net.addresses[0].url);
        setCheck("listens-locally");
      } else {
        setCheck("no-network");
      }
    } catch {
      setCheck("no-network");
    }
  }, []);

  useEffect(() => {
    if (check === "checking") void detect();
    // Only on open; later checks come from the Check again button.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const local = isLocal(api);
  const warn = local || check === "listens-locally" || check === "no-network";
  const note = local
    ? "A phone or headset can't reach localhost. Enter this computer's Wi-Fi address."
    : check === "checking"
    ? "Finding this computer's Wi-Fi address…"
    : check === "ok"
    ? "Found this computer on the Wi-Fi. If the phone says the site can't be reached, check it's on the same Wi-Fi and that this computer's firewall allows port 8000."
    : check === "listens-locally"
    ? null
    : check === "no-network"
    ? "This computer isn't on a network the service can see. Connect to the same Wi-Fi as the device."
    : "Using the address you entered.";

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
                  onChange={(e) => {
                    const value = e.target.value.trim();
                    setApi(value);
                    setCheck("manual");
                    localStorage.setItem(STORAGE_KEY, value);
                  }}
                  aria-describedby="device-api-help"
                />
              </label>
              <div id="device-api-help" className={`device-note ${warn ? "warn" : ""}`}>
                {note ?? (
                  <>
                    The service only answers this computer, so devices can't reach it. Restart it listening on the
                    network:
                    <code className="device-cmd">uvicorn app.main:app --host 0.0.0.0 --port 8000</code>
                  </>
                )}
                {check !== "ok" && check !== "checking" && (
                  <button className="btn ghost device-recheck" onClick={() => void detect()}>
                    <RefreshCw size={13} /> Check again
                  </button>
                )}
              </div>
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
                  <Copy size={14} /> {copied ? "Copied" : "Copy"}
                </button>
              </div>
              <ol className="device-steps">
                <li><b>Phone</b> Scan the code, then point the camera at the printed marker, or tap a table to stand the model there. Pinch to resize.</li>
                <li><b>HoloLens 2</b> Open PipeLab XR and look at the code. It joins and stands the model where the code lies.</li>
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
