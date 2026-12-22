using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json;
using Newtonsoft.Json.Linq;

namespace PipeLab.Core
{
    // ---- Platform seams: UnityWebRequest and NativeWebSocket in Runtime/, fakes in tests. ----

    public sealed class HttpResponse
    {
        public int Status;
        public string Body;
        public bool Ok => Status >= 200 && Status < 300;
    }

    public interface IHttp
    {
        Task<HttpResponse> SendAsync(string method, string url, IDictionary<string, string> headers, string body);
    }

    public interface ISocket
    {
        event Action Opened;
        event Action<string> Message;
        event Action Closed;
        Task ConnectAsync();
        Task SendAsync(string text);
        Task CloseAsync();
    }

    public interface ISocketFactory
    {
        ISocket Create(string url, IDictionary<string, string> headers);
    }

    /// <summary>Who this headset is to everyone else: shown in presence and on every edit's origin.</summary>
    public sealed class ClientIdentity
    {
        public string Id = Guid.NewGuid().ToString("N");
        public string Name = "Headset";
        public string Color = "#1D3BFF";
        /// <summary>"Phone", "HoloLens 2" or "XREAL One Pro".</summary>
        public string Device = "Phone";
    }

    /// <summary>A write refused because someone else changed the part first (HTTP 412).</summary>
    public sealed class Conflict
    {
        public ApiComponent Current;
        public JObject Attempted;
        public string By => Current?.Origin?.Name is string n && n.Length > 0 ? n : "another client";
    }

    public sealed class ApiException : Exception
    {
        public readonly int Status;
        public ApiException(int status, string message) : base(message) { Status = status; }
    }

    /// <summary>
    /// The XR client's connection to a PipeLab project. It speaks the same protocol
    /// as the web client (src/services/api.ts), so the service cannot tell them
    /// apart except by origin kind "unity":
    ///
    /// * Writes to one part go one at a time, each with If-Match: "revision". When
    ///   an earlier write of ours moved the part from r to r+1, the next edit made
    ///   from r is ours too and is sent against r+1, so only a change by someone
    ///   else can cause a 412; that 412 becomes a Conflict, never an overwrite.
    /// * Events arrive in seq order over /ws/projects/{id}?since=N. The service
    ///   replays everything after N first, then says replay_complete. A gap closes
    ///   the socket, and reconnecting with since=lastSeq replays what was missed.
    /// * Presence (name, colour, selected part, device) is relayed, not stored.
    /// </summary>
    public sealed class TwinClient : IDisposable
    {
        public const string ClientKind = "unity";
        public static readonly TimeSpan Heartbeat = TimeSpan.FromSeconds(12);
        public static readonly TimeSpan PeerExpiry = TimeSpan.FromSeconds(40);

        public readonly ProjectMirror Mirror = new ProjectMirror();
        public readonly ClientIdentity Identity;
        public Catalog Catalog { get; private set; }
        public string ApiBase { get; }
        public string Token { get; set; }

        public bool Live { get; private set; }
        public string Selected { get; private set; }
        public IReadOnlyDictionary<string, Peer> Peers => _peers;

        public event Action<bool> LiveChanged;
        public event Action<Conflict> ConflictRaised;
        public event Action<string> Error;
        public event Action PeersChanged;

        private readonly IHttp _http;
        private readonly ISocketFactory _sockets;
        private readonly Dictionary<string, Peer> _peers = new Dictionary<string, Peer>();
        private readonly Dictionary<string, DateTime> _peerSeen = new Dictionary<string, DateTime>();
        private readonly Dictionary<string, SemaphoreSlim> _queues = new Dictionary<string, SemaphoreSlim>();
        private readonly Dictionary<string, Dictionary<int, int>> _ownRevisions = new Dictionary<string, Dictionary<int, int>>();
        private ISocket _socket;
        private bool _closed;
        private int _attempt;
        private DateTime _lastBeat = DateTime.MinValue;

        public TwinClient(string apiBase, IHttp http, ISocketFactory sockets, ClientIdentity identity)
        {
            ApiBase = apiBase.TrimEnd('/');
            _http = http;
            _sockets = sockets;
            Identity = identity;
        }

        // ---------------------------------------------------------------- join

        /// <summary>Read the catalogue and the project, then follow its events from the snapshot's seq.</summary>
        public async Task JoinAsync(string projectId, Catalog bundledCatalog = null)
        {
            Catalog = bundledCatalog;
            try
            {
                var catalog = await RequestAsync("GET", "/catalog");
                Catalog = Catalog.Parse(catalog);
            }
            catch (Exception) when (bundledCatalog != null)
            {
                // Offline or an older service: the bundled copy is the same file.
            }
            var project = JsonConvert.DeserializeObject<ApiProject>(await RequestAsync("GET", $"/projects/{projectId}"));
            Mirror.Load(project);
            _closed = false;
            await OpenSocketAsync();
        }

        private async Task OpenSocketAsync()
        {
            var ws = ApiBase.StartsWith("https", StringComparison.OrdinalIgnoreCase)
                ? "wss" + ApiBase.Substring(5)
                : "ws" + ApiBase.Substring(ApiBase.IndexOf(':'));
            var url = $"{ws}/ws/projects/{Mirror.ProjectId}?since={Mirror.Seq}";
            if (!string.IsNullOrEmpty(Token)) url += $"&token={Uri.EscapeDataString(Token)}";
            var socket = _sockets.Create(url, Headers());
            _socket = socket;
            socket.Opened += () =>
            {
                _attempt = 0;
                Announce();
            };
            socket.Message += text => OnMessage(socket, text);
            socket.Closed += () => OnClosed(socket);
            await socket.ConnectAsync();
        }

        private void OnMessage(ISocket socket, string text)
        {
            EventEnvelope e;
            try { e = JsonConvert.DeserializeObject<EventEnvelope>(text); }
            catch (JsonException) { return; }
            if (e == null) return;
            switch (e.Type)
            {
                case "replay_complete":
                    SetLive(true);
                    return;
                case "presence":
                case "presence_leave":
                    ReceivePresence(e);
                    return;
            }
            if (Mirror.Apply(e) == ApplyResult.Gap)
            {
                // Something never reached us: drop this socket and replay from Seq.
                _ = socket.CloseAsync();
            }
        }

        private async void OnClosed(ISocket socket)
        {
            if (_closed || socket != _socket) return;
            SetLive(false);
            _attempt++;
            var delay = TimeSpan.FromMilliseconds(Math.Min(10000, 500 * Math.Pow(2, Math.Min(_attempt, 5))));
            await Task.Delay(delay);
            if (_closed || socket != _socket) return;
            try { await OpenSocketAsync(); }
            catch (Exception ex) { Error?.Invoke(ex.Message); OnClosed(_socket); }
        }

        private void SetLive(bool live)
        {
            if (Live == live) return;
            Live = live;
            LiveChanged?.Invoke(live);
        }

        // ------------------------------------------------------------- presence

        /// <summary>Tell peers who we are and what we hold. Call on select and from Tick().</summary>
        public void Announce()
        {
            _lastBeat = DateTime.UtcNow;
            var payload = new JObject
            {
                ["id"] = Identity.Id,
                ["name"] = Identity.Name,
                ["color"] = Identity.Color,
                ["selected"] = Selected,
                ["device"] = Identity.Device,
            };
            Send("presence", payload);
        }

        public void Select(string componentId)
        {
            Selected = componentId;
            Announce();
        }

        /// <summary>Heartbeat and peer expiry, the same timing as the web client. Call every frame or second.</summary>
        public void Tick()
        {
            var now = DateTime.UtcNow;
            if (now - _lastBeat >= Heartbeat) Announce();
            var expired = _peerSeen.Where(p => now - p.Value >= PeerExpiry).Select(p => p.Key).ToList();
            foreach (var id in expired) { _peers.Remove(id); _peerSeen.Remove(id); }
            if (expired.Count > 0) PeersChanged?.Invoke();
        }

        private void ReceivePresence(EventEnvelope e)
        {
            var peer = e.Payload?.ToObject<Peer>();
            if (peer?.Id == null || peer.Id == Identity.Id) return;
            var known = _peers.ContainsKey(peer.Id);
            if (e.Type == "presence_leave")
            {
                _peers.Remove(peer.Id);
                _peerSeen.Remove(peer.Id);
            }
            else
            {
                if (string.IsNullOrEmpty(peer.Name) || string.IsNullOrEmpty(peer.Color)) return;
                _peers[peer.Id] = peer;
                _peerSeen[peer.Id] = DateTime.UtcNow;
                if (!known) Announce(); // answer the newcomer without waiting a heartbeat
            }
            PeersChanged?.Invoke();
        }

        private void Send(string type, JObject payload)
        {
            var socket = _socket;
            if (socket == null || Mirror.ProjectId == null) return;
            var envelope = new JObject
            {
                ["version"] = 2,
                ["type"] = type,
                ["project_id"] = Mirror.ProjectId,
                ["payload"] = payload,
            };
            _ = socket.SendAsync(envelope.ToString(Formatting.None));
        }

        // --------------------------------------------------------------- writes

        /// <summary>Open, close or throttle a valve or tap.</summary>
        public Task<ApiComponent> SetValveAsync(string componentId, bool open, double opening) =>
            PatchAsync(componentId, new JObject { ["open"] = open, ["opening"] = Math.Max(0, Math.Min(1, opening)) });

        /// <summary>Move a part (project frame) and set its Euler XYZ rotation.</summary>
        public Task<ApiComponent> MoveAsync(string componentId, Vec3 position, double[] rotation3) =>
            PatchAsync(componentId, new JObject
            {
                ["position"] = new JArray(position.X, position.Y, position.Z),
                ["properties"] = new JObject { ["rotation3"] = new JArray(rotation3) },
            });

        /// <summary>Set the fluid the network carries (on the source tank).</summary>
        public Task<ApiComponent> SetFluidAsync(string tankId, string fluid) =>
            PatchAsync(tankId, new JObject { ["properties"] = new JObject { ["fluid"] = fluid } });

        public async Task SetSourcePressureAsync(double psi)
        {
            var body = new JObject { ["source_pressure"] = psi }.ToString(Formatting.None);
            await RequestAsync("PUT", $"/projects/{Mirror.ProjectId}", body);
        }

        /// <summary>Solve the network. Every client also receives the result as simulation_completed.</summary>
        public async Task<SimulationResult> SimulateAsync()
        {
            var body = new JObject { ["source_pressure"] = Mirror.SourcePressure }.ToString(Formatting.None);
            return JsonConvert.DeserializeObject<SimulationResult>(
                await RequestAsync("POST", $"/projects/{Mirror.ProjectId}/simulate", body));
        }

        /// <summary>
        /// Change some fields of one part, conditionally on the revision this client
        /// last saw. Returns the saved part, or null after raising ConflictRaised.
        /// </summary>
        public async Task<ApiComponent> PatchAsync(string componentId, JObject changes)
        {
            var gate = QueueFor(componentId);
            await gate.WaitAsync();
            try
            {
                var held = Mirror.Component(componentId);
                if (held == null) throw new ApiException(404, "That part is no longer in the project.");
                int? baseRevision = held.Revision == null ? (int?)null : LatestOwnRevision(componentId, held.Revision.Value);
                var headers = Headers();
                if (baseRevision != null) headers["If-Match"] = $"\"{baseRevision}\"";
                var response = await _http.SendAsync("PATCH", $"{ApiBase}/projects/{Mirror.ProjectId}/components/{componentId}",
                    headers, changes.ToString(Formatting.None));
                if (response.Status == 412)
                {
                    var current = JObject.Parse(response.Body)["detail"]?["current"]?.ToObject<ApiComponent>();
                    if (current != null) Mirror.Saved(current);
                    ConflictRaised?.Invoke(new Conflict { Current = current, Attempted = changes });
                    return null;
                }
                if (!response.Ok) throw new ApiException(response.Status, Detail(response));
                var saved = JsonConvert.DeserializeObject<ApiComponent>(response.Body);
                if (baseRevision != null && saved.Revision != null) RememberOwnWrite(componentId, baseRevision.Value, saved.Revision.Value);
                Mirror.Saved(saved);
                return saved;
            }
            finally
            {
                gate.Release();
            }
        }

        private SemaphoreSlim QueueFor(string id)
        {
            lock (_queues)
            {
                if (!_queues.TryGetValue(id, out var gate)) _queues[id] = gate = new SemaphoreSlim(1, 1);
                return gate;
            }
        }

        /// <summary>Follow our own chain of revisions: r -> r+1 written by us means an edit from r is ours.</summary>
        public int LatestOwnRevision(string componentId, int revision)
        {
            if (!_ownRevisions.TryGetValue(componentId, out var chain)) return revision;
            var current = revision;
            for (var hops = 0; chain.TryGetValue(current, out var next) && hops < 10000; hops++) current = next;
            return current;
        }

        public void RememberOwnWrite(string componentId, int from, int to)
        {
            if (!_ownRevisions.TryGetValue(componentId, out var chain)) _ownRevisions[componentId] = chain = new Dictionary<int, int>();
            chain[from] = to;
        }

        // --------------------------------------------------------------- plumbing

        private Dictionary<string, string> Headers()
        {
            var headers = new Dictionary<string, string>
            {
                ["Content-Type"] = "application/json",
                ["X-Client-Id"] = Identity.Id,
                ["X-Client-Kind"] = ClientKind,
                // Header values must be Latin-1; the service decodes this.
                ["X-Client-Name"] = Uri.EscapeDataString(Identity.Name ?? ""),
            };
            if (!string.IsNullOrEmpty(Token)) headers["Authorization"] = $"Bearer {Token}";
            return headers;
        }

        private async Task<string> RequestAsync(string method, string path, string body = null)
        {
            var response = await _http.SendAsync(method, ApiBase + path, Headers(), body);
            if (!response.Ok) throw new ApiException(response.Status, Detail(response));
            return response.Body;
        }

        private static string Detail(HttpResponse response)
        {
            try
            {
                var detail = JObject.Parse(response.Body)["detail"];
                return detail?.Type == JTokenType.String ? (string)detail : $"API {response.Status}: {response.Body}";
            }
            catch (JsonException)
            {
                return $"API {response.Status}: {response.Body}";
            }
        }

        public void Dispose()
        {
            _closed = true;
            if (_socket != null && Mirror.ProjectId != null)
                Send("presence_leave", new JObject { ["id"] = Identity.Id });
            _ = _socket?.CloseAsync();
            _socket = null;
        }
    }
}
