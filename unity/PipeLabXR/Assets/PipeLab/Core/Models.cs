using System.Collections.Generic;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace PipeLab.Core
{
    // Wire types for the PipeLab service, matching shared/openapi.json. Unknown
    // fields are kept in Extra so a newer service never breaks an older headset.

    public sealed class ApiPort
    {
        [JsonProperty("id")] public string Id;
        [JsonProperty("position")] public double[] Position = { 0, 0, 0 };
        [JsonProperty("direction")] public string Direction;
        [JsonProperty("vector")] public double[] Vector;
        [JsonProperty("diameter")] public double? Diameter;
        [JsonExtensionData] public IDictionary<string, JToken> Extra;
    }

    public sealed class Origin
    {
        [JsonProperty("client_id")] public string ClientId;
        [JsonProperty("kind")] public string Kind;
        [JsonProperty("name")] public string Name;
    }

    public sealed class StatusReason
    {
        [JsonProperty("kind")] public string Kind;
        [JsonProperty("level")] public string Level;
        [JsonProperty("text")] public string Text;
    }

    public sealed class ApiComponent
    {
        [JsonProperty("id")] public string Id;
        [JsonProperty("type")] public string Type;
        [JsonProperty("name")] public string Name;
        [JsonProperty("position")] public double[] Position = { 0, 0, 0 };
        [JsonProperty("rotation")] public double Rotation;
        [JsonProperty("material")] public string Material;
        [JsonProperty("diameter")] public double Diameter;
        [JsonProperty("length")] public double Length;
        [JsonProperty("max_pressure")] public double MaxPressure;
        [JsonProperty("pressure_loss")] public double PressureLoss;
        [JsonProperty("flow_resistance")] public double FlowResistance;
        [JsonProperty("open")] public bool Open = true;
        [JsonProperty("opening")] public double Opening = 1;
        [JsonProperty("ports")] public List<ApiPort> Ports = new List<ApiPort>();
        [JsonProperty("properties")] public JObject Properties = new JObject();
        [JsonProperty("revision")] public int? Revision;
        [JsonProperty("origin")] public Origin Origin;

        // Simulation outputs (present on /simulate results, zero on stored parts).
        [JsonProperty("pressure")] public double Pressure;
        [JsonProperty("flow")] public double Flow;
        [JsonProperty("velocity")] public double Velocity;
        [JsonProperty("headloss")] public double Headloss;
        [JsonProperty("flowDirection")] public int FlowDirection;
        [JsonProperty("status")] public string Status = "normal";
        [JsonProperty("statusReasons")] public List<StatusReason> StatusReasons = new List<StatusReason>();

        [JsonExtensionData] public IDictionary<string, JToken> Extra;

        /// <summary>rotation3 lives in properties on the wire; the top-level copy wins when present.</summary>
        public double[] Rotation3()
        {
            if (Extra != null && Extra.TryGetValue("rotation3", out var top) && top is JArray a && a.Count >= 3)
                return a.ToObject<double[]>();
            return Properties?["rotation3"] is JArray p && p.Count >= 3 ? p.ToObject<double[]>() : null;
        }

        public string Fluid => (string)Properties?["fluid"] ?? (Extra != null && Extra.TryGetValue("fluid", out var f) ? (string)f : null);

        public ApiComponent Clone() => JsonConvert.DeserializeObject<ApiComponent>(JsonConvert.SerializeObject(this));
    }

    public sealed class ApiConnection
    {
        [JsonProperty("id")] public string Id;
        [JsonProperty("from_component")] public string FromComponent;
        [JsonProperty("from_port")] public string FromPort;
        [JsonProperty("to_component")] public string ToComponent;
        [JsonProperty("to_port")] public string ToPort;
    }

    public sealed class ApiProject
    {
        [JsonProperty("id")] public string Id;
        [JsonProperty("name")] public string Name;
        [JsonProperty("source_pressure")] public double SourcePressure = 40;
        [JsonProperty("seq")] public long Seq;
        [JsonProperty("components")] public List<ApiComponent> Components = new List<ApiComponent>();
        [JsonProperty("connections")] public List<ApiConnection> Connections = new List<ApiConnection>();
    }

    /// <summary>Envelope v2: {version, type, project_id, seq, origin, ts, payload}. Presence carries seq null.</summary>
    public sealed class EventEnvelope
    {
        [JsonProperty("version")] public int Version = 2;
        [JsonProperty("type")] public string Type;
        [JsonProperty("project_id")] public string ProjectId;
        [JsonProperty("seq")] public long? Seq;
        [JsonProperty("origin")] public Origin Origin;
        [JsonProperty("ts")] public double? Ts;
        [JsonProperty("payload")] public JObject Payload;
    }

    public sealed class Leak
    {
        [JsonProperty("component_id")] public string ComponentId;
        [JsonProperty("port_id")] public string PortId;
        [JsonProperty("position")] public double[] Position;
        [JsonProperty("pressure")] public double Pressure;
        [JsonProperty("kind")] public string Kind;          // leak | outlet | break
        [JsonProperty("flow")] public double Flow;          // L/min (standard L/min for gas)
        [JsonProperty("mass_flow")] public double MassFlow; // kg/h
        [JsonProperty("jet_speed")] public double JetSpeed; // m/s
    }

    public sealed class HydraulicsSummary
    {
        [JsonProperty("solver")] public string Solver;
        [JsonProperty("fluid")] public string Fluid;
        [JsonProperty("phase")] public string Phase;
        [JsonProperty("source_flow")] public double SourceFlow;
        [JsonProperty("mass_balance_residual")] public double MassBalanceResidual;
    }

    public sealed class Diagnostic
    {
        [JsonProperty("message")] public string Message;
        [JsonProperty("recommendation")] public string Recommendation;
    }

    public sealed class SimulationResult
    {
        [JsonProperty("components")] public List<ApiComponent> Components = new List<ApiComponent>();
        [JsonProperty("leaks")] public List<Leak> Leaks = new List<Leak>();
        [JsonProperty("hydraulics")] public HydraulicsSummary Hydraulics;
        [JsonProperty("diagnostic")] public Diagnostic Diagnostic;
    }

    /// <summary>Another visitor, from presence events (name, colour, the part they are editing).</summary>
    public sealed class Peer
    {
        [JsonProperty("id")] public string Id;
        [JsonProperty("name")] public string Name;
        [JsonProperty("color")] public string Color;
        [JsonProperty("selected")] public string Selected;
        [JsonProperty("device")] public string Device;
    }
}
