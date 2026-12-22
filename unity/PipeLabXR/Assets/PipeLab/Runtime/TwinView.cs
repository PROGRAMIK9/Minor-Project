using System.Collections.Generic;
using System.Linq;
using PipeLab.Core;
using UnityEngine;

namespace PipeLab.Runtime
{
    /// <summary>
    /// The twin in the room: one PartView per part of the mirrored project,
    /// placed under this transform (the project origin). Registration moves this
    /// transform onto the printed marker; everything below it is project space.
    /// </summary>
    public sealed class TwinView : MonoBehaviour
    {
        public ViewMode View = ViewMode.Material;
        public bool Running;

        private TwinClient _client;
        private Materials _materials;
        private readonly Dictionary<string, PartView> _parts = new Dictionary<string, PartView>();
        private readonly List<LeakView> _leaks = new List<LeakView>();
        private bool _dirty;

        public IReadOnlyDictionary<string, PartView> Parts => _parts;

        public void Bind(TwinClient client)
        {
            if (_client != null) _client.Mirror.Changed -= OnChanged;
            _client = client;
            _materials ??= Materials.Default;
            client.Mirror.Changed += OnChanged;
            _dirty = true;
        }

        private void OnChanged(string type)
        {
            // A solved result arriving from any client means the simulation is on.
            if (type == "simulation_completed") Running = true;
            _dirty = true;
        }

        public void SetView(ViewMode view)
        {
            View = view;
            _dirty = true;
        }

        public void Refresh() => _dirty = true;

        private void LateUpdate()
        {
            if (!_dirty || _client == null) return;
            _dirty = false;
            Rebuild();
        }

        private void Rebuild()
        {
            var mirror = _client.Mirror;
            var catalog = _client.Catalog;
            var fluid = catalog?.Fluid(mirror.FluidName);
            var results = mirror.LastResult?.Components.ToDictionary(c => c.Id) ?? new Dictionary<string, ApiComponent>();
            var (min, max) = Look.RangeOf(results.Values, View);

            var seen = new HashSet<string>();
            foreach (var c in mirror.Components)
            {
                seen.Add(c.Id);
                if (!_parts.TryGetValue(c.Id, out var view)) _parts[c.Id] = view = PartView.Create(transform, c);
                view.Show(c, catalog, _materials);
                results.TryGetValue(c.Id, out var result);
                view.Style(View, min, max, result, fluid, Running, _client.Selected == c.Id);
            }
            foreach (var gone in _parts.Keys.Where(id => !seen.Contains(id)).ToList())
            {
                Destroy(_parts[gone].gameObject);
                _parts.Remove(gone);
            }

            foreach (var leak in _leaks) Destroy(leak.gameObject);
            _leaks.Clear();
            if (!Running || mirror.LastResult == null) return;
            // The web's ground is y = 0 in project space; pools and hazard rings sit there.
            foreach (var leak in mirror.LastResult.Leaks)
            {
                _leaks.Add(LeakView.Create(transform, leak, DirectionOf(leak), fluid, _materials, 0f));
            }
        }

        /// <summary>Out along the open port; a tap pours down; a burst body sprays up (as on the web).</summary>
        private Vector3 DirectionOf(Leak leak)
        {
            if (leak.Kind == "outlet") return Vector3.down;
            var owner = _client.Mirror.Component(leak.ComponentId);
            var port = owner?.Ports.FirstOrDefault(p => p.Id == leak.PortId);
            if (leak.Kind == "break" || owner == null || port == null) return Vector3.up;
            var local = TwinMath.RotationOf(owner).Rotate(Vec3.From(port.Position));
            var length = local.Length;
            if (length < 1e-9) return Vector3.up;
            var (x, y, z) = TwinMath.ToUnity(local * (1 / length));
            return new Vector3(x, y + 0.15f, z);
        }

        /// <summary>The part under a ray from the device's pointer, if any.</summary>
        public PartView Hit(Ray ray, float maxDistance = 20)
        {
            return Physics.Raycast(ray, out var hit, maxDistance) ? hit.collider.GetComponentInParent<PartView>() : null;
        }
    }
}
