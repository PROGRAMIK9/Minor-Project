using System.Linq;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using PipeLab.Core;

namespace PipeLab.Tests
{
    public sealed class ClientTests
    {
        private const string Api = "http://192.168.1.20:8000";

        private static string ProjectJson(int pipeRevision = 3) => new JObject
        {
            ["id"] = "p1", ["name"] = "Kitchen", ["source_pressure"] = 40, ["seq"] = 7,
            ["components"] = new JArray(
                new JObject { ["id"] = "tank", ["type"] = "tank", ["revision"] = 1, ["properties"] = new JObject { ["fluid"] = "Natural gas" } },
                new JObject { ["id"] = "valve", ["type"] = "valve", ["revision"] = pipeRevision, ["open"] = true, ["opening"] = 1 }),
            ["connections"] = new JArray(),
        }.ToString();

        private static (TwinClient client, FakeHttp http, FakeSockets sockets) Joined()
        {
            var http = new FakeHttp();
            http.Handler = (method, url, body) =>
            {
                if (url.EndsWith("/catalog")) return new HttpResponse { Status = 200, Body = Shared.Read("catalog.json") };
                if (url.EndsWith("/projects/p1")) return new HttpResponse { Status = 200, Body = ProjectJson() };
                return new HttpResponse { Status = 404, Body = "{\"detail\":\"Not Found\"}" };
            };
            var sockets = new FakeSockets();
            var client = new TwinClient(Api + "/", http, sockets, new ClientIdentity { Id = "me", Name = "Ana headset", Device = "HoloLens 2" });
            Shared.Run(() => client.JoinAsync("p1"));
            return (client, http, sockets);
        }

        [Test]
        public void JoinsFromTheSnapshotSeqAndSaysWhoItIs()
        {
            var (client, http, sockets) = Joined();
            Assert.AreEqual("ws://192.168.1.20:8000/ws/projects/p1?since=7", sockets.Made.Single().Url);
            Assert.AreEqual("Natural gas", client.Mirror.FluidName);
            Assert.IsTrue(client.Catalog.Fluid(client.Mirror.FluidName).IsGas);
            var headers = http.Sent[0].Headers;
            Assert.AreEqual("unity", headers["X-Client-Kind"]);
            Assert.AreEqual("me", headers["X-Client-Id"]);
            Assert.AreEqual("Ana%20headset", headers["X-Client-Name"]);
            var hello = JObject.Parse(sockets.Made[0].Outbox[0]);
            Assert.AreEqual("presence", (string)hello["type"]);
            Assert.AreEqual("HoloLens 2", (string)hello["payload"]["device"]);
        }

        [Test]
        public void FallsBackToTheBundledCatalogueWhenTheServiceHasNone()
        {
            var http = new FakeHttp();
            http.Handler = (m, url, b) => url.EndsWith("/projects/p1")
                ? new HttpResponse { Status = 200, Body = ProjectJson() }
                : new HttpResponse { Status = 404, Body = "{\"detail\":\"Not Found\"}" };
            var client = new TwinClient(Api, http, new FakeSockets(), new ClientIdentity());
            var bundled = Catalog.Parse(Shared.Read("catalog.json"));
            Shared.Run(() => client.JoinAsync("p1", bundled));
            Assert.AreSame(bundled, client.Catalog);
        }

        [Test]
        public void WritesAreConditionalOnTheRevisionHeld()
        {
            var (client, http, _) = Joined();
            http.Handler = (m, url, body) => new HttpResponse
            {
                Status = 200,
                Body = new JObject { ["id"] = "valve", ["type"] = "valve", ["revision"] = 4, ["open"] = false, ["opening"] = 1 }.ToString(),
            };
            var saved = Shared.Run(() => client.SetValveAsync("valve", false, 1));
            var patch = http.Sent.Last();
            Assert.AreEqual("PATCH", patch.Method);
            Assert.AreEqual($"{Api}/projects/p1/components/valve", patch.Url);
            Assert.AreEqual("\"3\"", patch.Headers["If-Match"]);
            Assert.AreEqual(false, (bool)JObject.Parse(patch.Body)["open"]);
            Assert.AreEqual(4, saved.Revision);
            Assert.IsFalse(client.Mirror.Component("valve").Open);
            Assert.AreEqual(4, client.LatestOwnRevision("valve", 3), "our own 3 -> 4 is followed");
        }

        [Test]
        public void AStaleWriteBecomesAConflictNamingWhoChangedIt()
        {
            var (client, http, _) = Joined();
            http.Handler = (m, url, body) => new HttpResponse
            {
                Status = 412,
                Body = new JObject
                {
                    ["detail"] = new JObject
                    {
                        ["message"] = "changed meanwhile",
                        ["current"] = new JObject
                        {
                            ["id"] = "valve", ["type"] = "valve", ["revision"] = 9, ["open"] = true, ["opening"] = 0.4,
                            ["origin"] = new JObject { ["client_id"] = "web-1", ["kind"] = "web", ["name"] = "Ravi" },
                        },
                    },
                }.ToString(),
            };
            Conflict raised = null;
            client.ConflictRaised += c => raised = c;
            var saved = Shared.Run(() => client.SetValveAsync("valve", false, 1));
            Assert.IsNull(saved);
            Assert.AreEqual("Ravi", raised.By);
            Assert.AreEqual(9, client.Mirror.Component("valve").Revision, "theirs is kept");
            Assert.AreEqual(0.4, client.Mirror.Component("valve").Opening);
        }

        [Test]
        public void AGapClosesTheSocketAndReplaysFromTheLastSeq()
        {
            var (client, _, sockets) = Joined();
            var socket = sockets.Made[0];
            socket.Receive(new JObject { ["type"] = "replay_complete" }.ToString());
            Assert.IsTrue(client.Live);
            socket.Receive(new JObject { ["type"] = "project_updated", ["seq"] = 8, ["payload"] = new JObject { ["source_pressure"] = 50 } }.ToString());
            Assert.AreEqual(50, client.Mirror.SourcePressure);
            socket.Receive(new JObject { ["type"] = "project_updated", ["seq"] = 10, ["payload"] = new JObject { ["source_pressure"] = 70 } }.ToString());
            Assert.IsTrue(socket.IsClosed, "seq 9 never came: reconnect with since=8");
            Assert.AreEqual(8, client.Mirror.Seq);
            Assert.AreEqual(50, client.Mirror.SourcePressure);
        }

        [Test]
        public void PeersComeAndGoAndOwnEchoesAreIgnored()
        {
            var (client, _, sockets) = Joined();
            var socket = sockets.Made[0];
            JObject Presence(string type, string id) => new JObject
            {
                ["type"] = type,
                ["payload"] = new JObject { ["id"] = id, ["name"] = "Ravi", ["color"] = "#FFB000", ["device"] = "Web" },
            };
            socket.Receive(Presence("presence", "me").ToString());
            Assert.AreEqual(0, client.Peers.Count);
            socket.Receive(Presence("presence", "web-1").ToString());
            Assert.AreEqual("Ravi", client.Peers["web-1"].Name);
            socket.Receive(Presence("presence_leave", "web-1").ToString());
            Assert.AreEqual(0, client.Peers.Count);
        }
    }
}
