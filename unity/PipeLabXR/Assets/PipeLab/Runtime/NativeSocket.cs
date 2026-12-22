using System;
using System.Collections.Generic;
using System.Text;
using System.Threading.Tasks;
using NativeWebSocket;
using PipeLab.Core;

namespace PipeLab.Runtime
{
    /// <summary>ISocket over NativeWebSocket (Android, iOS, UWP/HoloLens, editor).</summary>
    public sealed class NativeSocket : ISocket
    {
        private readonly WebSocket _socket;
        public event Action Opened;
        public event Action<string> Message;
        public event Action Closed;

        public NativeSocket(string url, IDictionary<string, string> headers)
        {
            // Browsers cannot set socket headers, so the service reads identity from
            // the first presence message and the token from ?token=; pass them anyway.
            var sent = new Dictionary<string, string>();
            foreach (var h in headers)
                if (h.Key.StartsWith("X-Client") || h.Key == "Authorization") sent[h.Key] = h.Value;
            _socket = new WebSocket(url, sent);
            _socket.OnOpen += () => Opened?.Invoke();
            _socket.OnMessage += bytes => Message?.Invoke(Encoding.UTF8.GetString(bytes));
            _socket.OnClose += _ => Closed?.Invoke();
            _socket.OnError += _ => { };
        }

        public Task ConnectAsync()
        {
            // Connect() runs until the socket closes; do not await it.
            _ = _socket.Connect();
            return Task.CompletedTask;
        }

        public Task SendAsync(string text) => _socket.State == WebSocketState.Open ? _socket.SendText(text) : Task.CompletedTask;

        public Task CloseAsync() => _socket.State == WebSocketState.Open || _socket.State == WebSocketState.Connecting
            ? _socket.Close()
            : Task.CompletedTask;

        /// <summary>Deliver queued messages on the main thread; call from Update().</summary>
        public void Dispatch()
        {
#if !UNITY_WEBGL || UNITY_EDITOR
            _socket.DispatchMessageQueue();
#endif
        }
    }

    public sealed class NativeSocketFactory : ISocketFactory
    {
        public readonly List<NativeSocket> Open = new List<NativeSocket>();

        public ISocket Create(string url, IDictionary<string, string> headers)
        {
            var socket = new NativeSocket(url, headers);
            Open.Add(socket);
            socket.Closed += () => Open.Remove(socket);
            return socket;
        }

        public void Dispatch()
        {
            // A socket may close (and leave the list) while it dispatches; iterate over a copy.
            foreach (var socket in Open.ToArray()) socket.Dispatch();
        }
    }
}
