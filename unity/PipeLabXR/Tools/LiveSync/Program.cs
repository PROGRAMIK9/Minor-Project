using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using Newtonsoft.Json.Linq;
using PipeLab.Core;

namespace PipeLab.LiveSync
{
    /// <summary>
    /// Joins a project as a Unity client would ("unity" origin, device "Console"),
    /// then: toggles a valve and waits for its own event to come back in order,
    /// makes a deliberately stale write and expects a conflict naming the editor,
    /// and (with --hold N) stays joined so a browser can watch and edit.
    /// Exit code 0 only if every check passed.
    /// </summary>
    public static class Program
    {
        public static async Task<int> Main(string[] args)
        {
            if (args.Length < 2)
            {
                Console.Error.WriteLine("usage: LiveSync <api-url> <project-id> [--hold seconds] [--valve id]");
                return 2;
            }
            var api = args[0];
            var project = args[1];
            var hold = Arg(args, "--hold", 0);
            var sockets = new NetSockets();
            Pump = sockets.Dispatch;
            var client = new TwinClient(api, new NetHttp(), sockets, new ClientIdentity
            {
                Id = "console-" + Guid.NewGuid().ToString("N").Substring(0, 6),
                Name = "Console twin",
                Color = "#14A05A",
                Device = "Console",
            });
            var events = new List<string>();
            client.Mirror.Changed += t => { lock (events) events.Add(t); };
            Conflict conflict = null;
            client.ConflictRaised += c => conflict = c;
            var failures = 0;
            void Check(bool ok, string what)
            {
                Console.WriteLine($"{(ok ? "PASS" : "FAIL")}  {what}");
                if (!ok) failures++;
            }

            await client.JoinAsync(project);
            await WaitFor(() => client.Live, 5000);
            Check(client.Live, $"joined {client.Mirror.Name} at seq {client.Mirror.Seq}, socket live");
            Check(client.Catalog?.Fluids.Count >= 10, $"catalogue from GET /catalog ({client.Catalog?.Fluids.Count} fluids)");

            var valveId = ArgText(args, "--valve") ?? client.Mirror.Components.FirstOrDefault(c => c.Type == "valve")?.Id;
            var valve = valveId == null ? null : client.Mirror.Component(valveId);
            if (valve == null)
            {
                Check(false, "project has a valve to toggle");
                return 1;
            }
            var before = client.Mirror.Seq;
            var wasOpen = valve.Open;
            var saved = await client.SetValveAsync(valve.Id, !wasOpen, valve.Opening);
            await WaitFor(() => client.Mirror.Seq > before, 5000);
            Check(saved != null && saved.Open == !wasOpen, $"valve {valve.Name} {(wasOpen ? "shut" : "opened")} (revision {saved?.Revision})");
            Check(client.Mirror.Seq == before + 1 && client.Mirror.Component(valve.Id).Open == !wasOpen,
                $"own event came back in order (seq {before} -> {client.Mirror.Seq})");

            // A stale write: claim an old revision through the raw API, as a lagging headset would.
            var http = new NetHttp();
            var stale = await http.SendAsync("PATCH", $"{api.TrimEnd('/')}/projects/{project}/components/{valve.Id}",
                new Dictionary<string, string>
                {
                    ["Content-Type"] = "application/json",
                    ["If-Match"] = "\"1\"",
                    ["X-Client-Id"] = "console-stale",
                    ["X-Client-Kind"] = "unity",
                    ["X-Client-Name"] = "Stale%20headset",
                }, "{\"opening\":0.5}");
            var current = stale.Status == 412 ? JObject.Parse(stale.Body)["detail"]?["current"] : null;
            Check(stale.Status == 412 && current != null, $"stale write refused with 412 and the current part (got {stale.Status})");

            // Someone else edits it (as the web does); the device must see it arrive.
            var seqBeforeWeb = client.Mirror.Seq;
            var web = await http.SendAsync("PATCH", $"{api.TrimEnd('/')}/projects/{project}/components/{valve.Id}",
                new Dictionary<string, string>
                {
                    ["Content-Type"] = "application/json",
                    ["X-Client-Id"] = "web-ravi",
                    ["X-Client-Kind"] = "web",
                    ["X-Client-Name"] = "Ravi",
                }, "{\"opening\":0.9}");
            await WaitFor(() => client.Mirror.Seq > seqBeforeWeb, 5000);
            var seenWeb = client.Mirror.Component(valve.Id);
            Check(web.Ok && Math.Abs(seenWeb.Opening - 0.9) < 1e-9 && seenWeb.Origin?.Name == "Ravi",
                $"an edit by Ravi arrives on the device (opening {seenWeb.Opening}, origin {seenWeb.Origin?.Kind}:{seenWeb.Origin?.Name})");

            // And through the client: mirror deliberately held back to revision 1.
            var held = client.Mirror.Component(valve.Id).Clone();
            held.Revision = 1;
            client.Mirror.Load(new ApiProject
            {
                Id = project, Name = client.Mirror.Name, Seq = client.Mirror.Seq, SourcePressure = client.Mirror.SourcePressure,
                Components = client.Mirror.Components.Select(c => c.Id == valve.Id ? held : c).ToList(),
                Connections = client.Mirror.Connections.ToList(),
            });
            var result = await client.SetValveAsync(valve.Id, wasOpen, valve.Opening);
            Check(result == null && conflict != null, $"client turns it into a conflict: changed by {conflict?.By}");
            Check(conflict?.By == "Ravi" && client.Mirror.Component(valve.Id).Revision == seenWeb.Revision,
                "mirror keeps Ravi's version after the conflict");

            // Put it back as it was, then optionally stay for a browser to watch.
            await client.SetValveAsync(valve.Id, wasOpen, valve.Opening);
            if (hold > 0)
            {
                Console.WriteLine($"holding {hold}s; edit in the browser to see events arrive here");
                var seen = 0;
                for (var t = 0; t < hold * 10; t++)
                {
                    Pump();
                    client.Tick();
                    lock (events)
                    {
                        foreach (var e in events.Skip(seen)) Console.WriteLine($"event  {e}  seq {client.Mirror.Seq}");
                        seen = events.Count;
                    }
                    await Task.Delay(100);
                }
                Console.WriteLine($"peers seen: {string.Join(", ", client.Peers.Values.Select(p => p.Name))}");
            }
            client.Dispose();
            await Task.Delay(300);
            Console.WriteLine(failures == 0 ? "all checks passed" : $"{failures} check(s) failed");
            return failures == 0 ? 0 : 1;
        }

        private static int Arg(string[] args, string name, int fallback)
        {
            var i = Array.IndexOf(args, name);
            return i >= 0 && i + 1 < args.Length && int.TryParse(args[i + 1], out var v) ? v : fallback;
        }

        private static string ArgText(string[] args, string name)
        {
            var i = Array.IndexOf(args, name);
            return i >= 0 && i + 1 < args.Length ? args[i + 1] : null;
        }

        /// <summary>Delivers queued socket messages on the main flow, as Unity's Update() does.</summary>
        private static Action Pump = () => { };

        private static async Task WaitFor(Func<bool> condition, int ms)
        {
            for (var t = 0; t < ms; t += 25)
            {
                Pump();
                if (condition()) return;
                await Task.Delay(25);
            }
        }
    }

    internal sealed class NetHttp : IHttp
    {
        private static readonly HttpClient Http = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };

        public async Task<HttpResponse> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
        {
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri)) throw new ArgumentException($"not an absolute URL: [{url}]");
            var request = new HttpRequestMessage(new HttpMethod(method), uri);
            if (body != null) request.Content = new StringContent(body, Encoding.UTF8, "application/json");
            foreach (var h in headers)
            {
                if (h.Key == "Content-Type") continue;
                request.Headers.TryAddWithoutValidation(h.Key, h.Value);
            }
            var response = await Http.SendAsync(request);
            return new HttpResponse { Status = (int)response.StatusCode, Body = await response.Content.ReadAsStringAsync() };
        }
    }

    /// <summary>
    /// ClientWebSocket receives on a pool thread; like NativeWebSocket in Unity, it
    /// only queues, and Dispatch() hands messages over on the caller's flow, so
    /// the mirror is never touched from two threads.
    /// </summary>
    internal sealed class NetSocket : ISocket
    {
        private readonly ClientWebSocket _ws = new ClientWebSocket();
        private readonly ConcurrentQueue<string> _inbox = new ConcurrentQueue<string>();
        private volatile bool _closed;
        private readonly Uri _url;
        private readonly SemaphoreSlim _send = new SemaphoreSlim(1, 1);
        public event Action Opened;
        public event Action<string> Message;
        public event Action Closed;

        public NetSocket(string url, IDictionary<string, string> headers)
        {
            _url = new Uri(url);
            foreach (var h in headers)
                if (h.Key.StartsWith("X-Client")) _ws.Options.SetRequestHeader(h.Key, h.Value);
        }

        public async Task ConnectAsync()
        {
            await _ws.ConnectAsync(_url, CancellationToken.None);
            Opened?.Invoke();
            _ = Task.Run(Receive);
        }

        private async Task Receive()
        {
            var buffer = new byte[1 << 16];
            var text = new StringBuilder();
            try
            {
                while (_ws.State == WebSocketState.Open)
                {
                    var r = await _ws.ReceiveAsync(new ArraySegment<byte>(buffer), CancellationToken.None);
                    if (r.MessageType == WebSocketMessageType.Close) break;
                    text.Append(Encoding.UTF8.GetString(buffer, 0, r.Count));
                    if (!r.EndOfMessage) continue;
                    _inbox.Enqueue(text.ToString());
                    text.Clear();
                }
            }
            catch (WebSocketException ex) { Console.WriteLine($"socket: {ex.Message}"); }
            _closed = true;
        }

        public void Dispatch()
        {
            while (_inbox.TryDequeue(out var text))
            {
                try { Message?.Invoke(text); }
                catch (Exception ex) { Console.WriteLine($"FAIL  handling a message threw: {ex}"); }
            }
            if (_closed)
            {
                _closed = false;
                Closed?.Invoke();
            }
        }

        public async Task SendAsync(string text)
        {
            await _send.WaitAsync();
            try { await _ws.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(text)), WebSocketMessageType.Text, true, CancellationToken.None); }
            finally { _send.Release(); }
        }

        public async Task CloseAsync()
        {
            if (_ws.State == WebSocketState.Open)
                await _ws.CloseAsync(WebSocketCloseStatus.NormalClosure, "bye", CancellationToken.None);
        }
    }

    internal sealed class NetSockets : ISocketFactory
    {
        private readonly List<NetSocket> _made = new List<NetSocket>();

        public ISocket Create(string url, IDictionary<string, string> headers)
        {
            var socket = new NetSocket(url, headers);
            _made.Add(socket);
            return socket;
        }

        public void Dispatch()
        {
            foreach (var socket in _made.ToArray()) socket.Dispatch();
        }
    }
}
