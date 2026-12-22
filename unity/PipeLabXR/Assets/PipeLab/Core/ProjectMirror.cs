using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace PipeLab.Core
{
    public enum ApplyResult
    {
        /// <summary>The event was the next in sequence and is now reflected.</summary>
        Applied,
        /// <summary>Already reflected (seq at or below the mirror's); dropped.</summary>
        Duplicate,
        /// <summary>An event was missed; reconnect with ?since=Seq to replay the gap.</summary>
        Gap,
        /// <summary>Not a project change (presence, errors, unknown types).</summary>
        Ignored,
    }

    /// <summary>
    /// The headset's copy of one project, kept in step with the service by applying
    /// its event log in sequence order, exactly as the web client does
    /// (src/state/stores.ts): events are applied in place, a duplicate is dropped,
    /// and a gap means "replay from the last seq I have" rather than guessing.
    /// </summary>
    public sealed class ProjectMirror
    {
        public string ProjectId { get; private set; }
        public string Name { get; private set; }
        public double SourcePressure { get; private set; } = 40;
        public long Seq { get; private set; }
        public SimulationResult LastResult { get; private set; }

        private readonly Dictionary<string, ApiComponent> _components = new Dictionary<string, ApiComponent>();
        private readonly List<ApiConnection> _connections = new List<ApiConnection>();

        public IReadOnlyCollection<ApiComponent> Components => _components.Values;
        public IReadOnlyList<ApiConnection> Connections => _connections;
        public ApiComponent Component(string id) => id != null && _components.TryGetValue(id, out var c) ? c : null;

        /// <summary>Raised after every change, with the event type (or "load").</summary>
        public event Action<string> Changed;

        public void Load(ApiProject project, long? seq = null)
        {
            ProjectId = project.Id;
            Name = project.Name;
            SourcePressure = project.SourcePressure;
            Seq = seq ?? project.Seq;
            _components.Clear();
            foreach (var c in project.Components) _components[c.Id] = c;
            _connections.Clear();
            _connections.AddRange(project.Connections);
            Changed?.Invoke("load");
        }

        public ApplyResult Apply(EventEnvelope e)
        {
            if (e == null || e.Seq == null) return ApplyResult.Ignored;
            long seq = e.Seq.Value;
            if (seq <= Seq) return ApplyResult.Duplicate;
            if (seq > Seq + 1) return ApplyResult.Gap;
            Seq = seq;
            var p = e.Payload ?? new JObject();
            switch (e.Type)
            {
                case "component_added":
                case "component_updated":
                    Upsert(p.ToObject<ApiComponent>());
                    break;
                case "component_removed":
                    var removed = (string)p["component_id"];
                    _components.Remove(removed);
                    _connections.RemoveAll(c => c.FromComponent == removed || c.ToComponent == removed);
                    break;
                case "connection_created":
                    var edge = p.ToObject<ApiConnection>();
                    _connections.RemoveAll(c => c.Id == edge.Id);
                    _connections.Add(edge);
                    break;
                case "connection_removed":
                    var gone = (string)p["connection_id"];
                    _connections.RemoveAll(c => c.Id == gone);
                    break;
                case "project_updated":
                    if (p["name"] != null) Name = (string)p["name"];
                    if (p["source_pressure"] != null) SourcePressure = (double)p["source_pressure"];
                    break;
                case "project_reset":
                    var project = p.ToObject<ApiProject>();
                    Load(project, seq);
                    return ApplyResult.Applied;
                case "simulation_completed":
                    LastResult = p.ToObject<SimulationResult>();
                    break;
                default:
                    // An event type this client does not know still takes its seq,
                    // so the order stays intact.
                    break;
            }
            Changed?.Invoke(e.Type);
            return ApplyResult.Applied;
        }

        /// <summary>
        /// Store a part as the service returned it. A copy older than the one held
        /// (lower revision, e.g. a late HTTP reply after the event) is ignored.
        /// </summary>
        public void Upsert(ApiComponent c)
        {
            if (c?.Id == null) return;
            if (_components.TryGetValue(c.Id, out var held) && held.Revision != null && c.Revision != null
                && c.Revision < held.Revision) return;
            _components[c.Id] = c;
        }

        /// <summary>Apply a part saved by this client's own write (an HTTP reply), then notify.</summary>
        public void Saved(ApiComponent c)
        {
            Upsert(c);
            Changed?.Invoke("component_saved");
        }

        /// <summary>What the network carries: the source tank's fluid, else fresh water.</summary>
        public string FluidName =>
            _components.Values.FirstOrDefault(c => c.Type == "tank")?.Fluid ?? "Fresh water";
    }
}
