using System;
using System.Collections.Generic;
using System.IO;
using System.Threading.Tasks;
using PipeLab.Core;

namespace PipeLab.Tests
{
    /// <summary>Finds the repository's shared/ folder from Unity (project root) or dotnet (bin folder).</summary>
    public static class Shared
    {
        public static string Path(string relative)
        {
            foreach (var start in new[] { Directory.GetCurrentDirectory(), AppContext.BaseDirectory })
            {
                var dir = new DirectoryInfo(start);
                while (dir != null)
                {
                    var candidate = System.IO.Path.Combine(dir.FullName, "shared", relative);
                    if (File.Exists(candidate)) return candidate;
                    dir = dir.Parent;
                }
            }
            throw new FileNotFoundException($"shared/{relative} not found above {Directory.GetCurrentDirectory()}");
        }

        public static string Read(string relative) => File.ReadAllText(Path(relative));

        /// <summary>The fakes complete synchronously, so this never blocks (Unity Test Framework 1.1 has no async tests).</summary>
        public static void Run(Func<Task> body) => body().GetAwaiter().GetResult();
        public static T Run<T>(Func<Task<T>> body) => body().GetAwaiter().GetResult();
    }

    public sealed class FakeHttp : IHttp
    {
        public readonly List<(string Method, string Url, IDictionary<string, string> Headers, string Body)> Sent =
            new List<(string, string, IDictionary<string, string>, string)>();
        public Func<string, string, string, HttpResponse> Handler = (m, u, b) => new HttpResponse { Status = 404, Body = "{\"detail\":\"Not Found\"}" };

        public Task<HttpResponse> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
        {
            Sent.Add((method, url, new Dictionary<string, string>(headers), body));
            return Task.FromResult(Handler(method, url, body));
        }
    }

    public sealed class FakeSocket : ISocket
    {
        public readonly string Url;
        public readonly List<string> Outbox = new List<string>();
        public bool IsClosed;
        public event Action Opened;
        public event Action<string> Message;
        public event Action Closed;

        public FakeSocket(string url) { Url = url; }
        public Task ConnectAsync() { Opened?.Invoke(); return Task.CompletedTask; }
        public Task SendAsync(string text) { Outbox.Add(text); return Task.CompletedTask; }
        public Task CloseAsync() { IsClosed = true; return Task.CompletedTask; }
        public void Receive(string json) => Message?.Invoke(json);
        public void Drop() => Closed?.Invoke();
    }

    public sealed class FakeSockets : ISocketFactory
    {
        public readonly List<FakeSocket> Made = new List<FakeSocket>();
        public ISocket Create(string url, IDictionary<string, string> headers)
        {
            var s = new FakeSocket(url);
            Made.Add(s);
            return s;
        }
    }
}
