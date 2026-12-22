using System.Collections.Generic;
using PipeLab.Core;
using UnityEngine;

namespace PipeLab.Runtime
{
    /// <summary>One part in the scene: its geometry, a collider for pointing at it, and its label.</summary>
    public sealed class PartView : MonoBehaviour
    {
        public string Id { get; private set; }
        public ApiComponent Data { get; private set; }

        /// <summary>Held by a hand or controller: the mirror must not pull it back mid-move.</summary>
        public bool Held;

        private PartGeometry.Built _built;
        private string _shapeKey;
        private readonly List<Material> _owned = new List<Material>();
        private readonly Dictionary<Renderer, Material> _original = new Dictionary<Renderer, Material>();
        private TextMesh _label;
        private BoxCollider _collider;
        private float _flowOffset;
        private float _flowSpeed;

        public static PartView Create(Transform parent, ApiComponent c)
        {
            var go = new GameObject(c.Name ?? c.Id);
            go.transform.SetParent(parent, false);
            var view = go.AddComponent<PartView>();
            view.Id = c.Id;
            return view;
        }

        /// <summary>Place the part and (re)build its shape when type, material, size or ports changed.</summary>
        public void Show(ApiComponent c, Catalog catalog, Materials materials)
        {
            Data = c;
            if (Held) return;
            var (px, py, pz) = TwinMath.ToUnity(Vec3.From(c.Position));
            transform.localPosition = new Vector3(px, py, pz);
            var (qx, qy, qz, qw) = TwinMath.ToUnity(TwinMath.RotationOf(c));
            transform.localRotation = new Quaternion(qx, qy, qz, qw);
            var key = $"{c.Type}|{c.Material}|{c.Diameter}|{PortsKey(c)}";
            if (key != _shapeKey)
            {
                // Destroy is deferred to the end of the frame: detach first, so the new
                // collider is fitted to the new shape only.
                var old = new List<Transform>();
                foreach (Transform child in transform) old.Add(child);
                foreach (var child in old)
                {
                    child.gameObject.SetActive(false);
                    child.SetParent(null, false);
                    Destroy(child.gameObject);
                }
                foreach (var m in _owned) Destroy(m);
                _owned.Clear();
                _built = PartGeometry.Build(gameObject, c, catalog, materials);
                _original.Clear();
                foreach (var r in _built.Shell) _original[r] = r.sharedMaterial;
                foreach (var r in _built.Core) _original[r] = r.sharedMaterial;
                _shapeKey = key;
                FitCollider();
                _label = Label.Create(transform, new Vector3(0, 0.75f, 0));
            }
            if (_built.Lever != null)
            {
                // The lever turns a quarter turn from open (along the pipe) to shut (across it).
                var opening = c.Open ? Mathf.Clamp01((float)c.Opening) : 0;
                _built.Lever.localRotation = Quaternion.Euler(0, 90 * (1 - opening), 0);
            }
        }

        /// <summary>Colour by a results view, show status, and drive the fluid and the gauge.</summary>
        public void Style(ViewMode view, double min, double max, ApiComponent result, FluidDefinition fluid, bool running, bool selected)
        {
            foreach (var m in _owned) Destroy(m);
            _owned.Clear();
            var metric = result == null ? null : Look.MetricOf(result, view);
            var status = result?.Status ?? "normal";
            Color? emission = status == "failed" ? new Color(0.6f, 0.05f, 0.05f)
                : status == "warning" ? new Color(0.45f, 0.3f, 0f)
                : selected ? new Color(0.05f, 0.12f, 0.45f) : (Color?)null;
            foreach (var renderer in _built.Shell)
            {
                var shared = _original[renderer];
                if (metric.HasValue && running)
                {
                    var t = (metric.Value - min) / (max - min);
                    var m = Materials.Tinted(shared, Materials.ToColor(Look.Cividis(t)), emission);
                    _owned.Add(m);
                    renderer.sharedMaterial = m;
                }
                else if (view == ViewMode.Fluid)
                {
                    // See into the pipe: the shell goes faint so the fluid shows.
                    var baseColour = Materials.GetColor(shared);
                    var m = Materials.Faint(shared, new Color(baseColour.r, baseColour.g, baseColour.b, 0.18f), emission);
                    _owned.Add(m);
                    renderer.sharedMaterial = m;
                }
                else if (emission.HasValue)
                {
                    var baseColour = Materials.GetColor(shared);
                    var m = Materials.Tinted(shared, baseColour, emission);
                    _owned.Add(m);
                    renderer.sharedMaterial = m;
                }
                else
                {
                    renderer.sharedMaterial = shared;
                }
            }
            var flowing = running && view == ViewMode.Fluid && result != null && result.Flow > 1e-6;
            foreach (var core in _built.Core)
            {
                core.enabled = flowing;
                if (!flowing) continue;
                var colour = Materials.ToColor(Rgb.Hex(fluid?.Colour ?? "#5ab4e6"), fluid?.IsGas == true ? 0.22f : 0.85f);
                var m = Materials.Tinted(_original[core], colour);
                _owned.Add(m);
                core.sharedMaterial = m;
            }
            // Scroll at the solved speed, compressed so slow flow still moves and fast flow does not blur.
            var v = (float)(result?.Velocity ?? 0) * (result?.FlowDirection < 0 ? -1 : 1);
            _flowSpeed = Mathf.Sign(v) * (0.25f + Mathf.Sqrt(Mathf.Abs(v)) * (fluid?.IsGas == true ? 0.8f : 1.4f));
            if (_built.Needle != null && result != null)
            {
                var fraction = Mathf.Clamp01((float)(result.Pressure / Mathf.Max(1, (float)Data.MaxPressure)));
                _built.Needle.localRotation = Quaternion.Euler(0, 0, -(135 - fraction * 270));
            }
            if (_label != null)
            {
                _label.text = LabelText(result, fluid, running, selected);
                _label.gameObject.SetActive(_label.text.Length > 0);
            }
        }

        private string LabelText(ApiComponent result, FluidDefinition fluid, bool running, bool selected)
        {
            if (Data == null) return "";
            if (running && result != null && (Data.Type == "pressure-gauge" || Data.Type == "flow-meter"))
                return Data.Type == "pressure-gauge" ? $"{result.Pressure:0.0} psi" : $"{result.Flow:0.00} {(fluid?.IsGas == true ? "std " : "")}L/min";
            if (!selected) return "";
            var text = Data.Name;
            if (running && result != null)
            {
                text += $"\n{result.Pressure:0.0} psi · {result.Flow:0.0} L/min";
                foreach (var reason in result.StatusReasons) text += $"\n{(reason.Level == "failed" ? "FAILS" : "WARNING")}: {reason.Text}";
            }
            return text;
        }

        private void Update()
        {
            if (_built == null || _built.Core.Count == 0 || !_built.Core[0].enabled) return;
            _flowOffset += _flowSpeed * Time.deltaTime;
            // Each core holds this part's own material (from Style), so this never clones.
            foreach (var core in _built.Core) core.sharedMaterial.mainTextureOffset = new Vector2(0, -_flowOffset);
        }

        private void FitCollider()
        {
            var renderers = GetComponentsInChildren<Renderer>();
            if (renderers.Length == 0) return;
            var bounds = new Bounds(transform.InverseTransformPoint(renderers[0].bounds.center), Vector3.zero);
            foreach (var r in renderers)
            {
                var b = r.bounds;
                bounds.Encapsulate(transform.InverseTransformPoint(b.min));
                bounds.Encapsulate(transform.InverseTransformPoint(b.max));
            }
            if (_collider == null) _collider = gameObject.AddComponent<BoxCollider>();
            _collider.center = bounds.center;
            // A little larger than the part: easier to hit with a hand ray.
            _collider.size = bounds.size + Vector3.one * 0.06f;
        }

        private static string PortsKey(ApiComponent c)
        {
            var key = "";
            foreach (var p in c.Ports) key += $"{p.Id}:{p.Position[0]:0.###},{p.Position[1]:0.###},{p.Position[2]:0.###};";
            return key;
        }

        private void OnDestroy()
        {
            foreach (var m in _owned) Destroy(m);
        }
    }

    /// <summary>A small world-space label that always faces the viewer.</summary>
    public sealed class Label : MonoBehaviour
    {
        public static TextMesh Create(Transform parent, Vector3 localPosition)
        {
            var go = new GameObject("Label");
            go.transform.SetParent(parent, false);
            go.transform.localPosition = localPosition;
            go.AddComponent<Label>();
            var text = go.AddComponent<TextMesh>();
            text.anchor = TextAnchor.LowerCenter;
            text.alignment = TextAlignment.Center;
            text.characterSize = 0.025f;
            text.fontSize = 48;
            text.color = Color.white;
            go.SetActive(false);
            return text;
        }

        private void LateUpdate()
        {
            var cam = Camera.main;
            if (cam == null) return;
            transform.rotation = Quaternion.LookRotation(transform.position - cam.transform.position, cam.transform.up);
        }
    }
}
