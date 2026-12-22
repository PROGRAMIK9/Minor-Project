using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using PipeLab.Core;

namespace PipeLab.Tests
{
    public sealed class MirrorTests
    {
        private static ApiProject Project(long seq = 10) => new ApiProject
        {
            Id = "p1",
            Name = "Kitchen",
            Seq = seq,
            Components = new List<ApiComponent>
            {
                new ApiComponent { Id = "tank", Type = "tank", Revision = 1, Properties = new JObject { ["fluid"] = "Diesel" } },
                new ApiComponent { Id = "pipe", Type = "pipe", Revision = 3 },
            },
            Connections = new List<ApiConnection>
            {
                new ApiConnection { Id = "e1", FromComponent = "tank", FromPort = "inlet", ToComponent = "pipe", ToPort = "inlet" },
            },
        };

        private static EventEnvelope Event(long seq, string type, JObject payload) =>
            new EventEnvelope { Seq = seq, Type = type, ProjectId = "p1", Payload = payload };

        [Test]
        public void AppliesEventsInOrderAndRejectsDuplicatesAndGaps()
        {
            var m = new ProjectMirror();
            m.Load(Project());
            var changed = new List<string>();
            m.Changed += changed.Add;
            Assert.AreEqual(ApplyResult.Applied, m.Apply(Event(11, "project_updated", new JObject { ["source_pressure"] = 55.0 })));
            Assert.AreEqual(55.0, m.SourcePressure);
            Assert.AreEqual(ApplyResult.Duplicate, m.Apply(Event(11, "project_updated", new JObject { ["source_pressure"] = 1.0 })));
            Assert.AreEqual(ApplyResult.Gap, m.Apply(Event(13, "project_updated", new JObject())));
            Assert.AreEqual(55.0, m.SourcePressure);
            Assert.AreEqual(11, m.Seq);
            Assert.AreEqual(ApplyResult.Ignored, m.Apply(new EventEnvelope { Type = "presence" }));
            CollectionAssert.AreEqual(new[] { "project_updated" }, changed);
        }

        [Test]
        public void UnknownEventTypesStillTakeTheirSeq()
        {
            var m = new ProjectMirror();
            m.Load(Project());
            Assert.AreEqual(ApplyResult.Applied, m.Apply(Event(11, "something_new", new JObject())));
            Assert.AreEqual(11, m.Seq);
        }

        [Test]
        public void RemovingAPartDropsItsConnections()
        {
            var m = new ProjectMirror();
            m.Load(Project());
            m.Apply(Event(11, "component_removed", new JObject { ["component_id"] = "pipe" }));
            Assert.IsNull(m.Component("pipe"));
            Assert.IsEmpty(m.Connections);
        }

        [Test]
        public void ALateOlderCopyOfAPartNeverOverwritesANewerOne()
        {
            var m = new ProjectMirror();
            m.Load(Project());
            m.Apply(Event(11, "component_updated", JObject.FromObject(new ApiComponent { Id = "pipe", Type = "pipe", Revision = 5, Open = false })));
            m.Saved(new ApiComponent { Id = "pipe", Type = "pipe", Revision = 4, Open = true }); // a slow HTTP reply
            Assert.AreEqual(5, m.Component("pipe").Revision);
            Assert.IsFalse(m.Component("pipe").Open);
        }

        [Test]
        public void ConnectionEventsAreAppliedInPlace()
        {
            var m = new ProjectMirror();
            m.Load(Project());
            m.Apply(Event(11, "connection_created", JObject.FromObject(new ApiConnection { Id = "e2", FromComponent = "pipe", FromPort = "outlet", ToComponent = "tank", ToPort = "inlet" })));
            m.Apply(Event(12, "connection_created", JObject.FromObject(new ApiConnection { Id = "e2", FromComponent = "pipe", FromPort = "outlet", ToComponent = "tank", ToPort = "inlet" })));
            Assert.AreEqual(2, m.Connections.Count);
            m.Apply(Event(13, "connection_removed", new JObject { ["connection_id"] = "e1" }));
            CollectionAssert.AreEqual(new[] { "e2" }, m.Connections.Select(c => c.Id));
        }

        [Test]
        public void AResetReplacesEverythingAndKeepsTheEventSeq()
        {
            var m = new ProjectMirror();
            m.Load(Project());
            var fresh = Project(seq: 2);
            fresh.Components.RemoveAt(1);
            m.Apply(Event(11, "project_reset", JObject.FromObject(fresh)));
            Assert.AreEqual(11, m.Seq);
            Assert.AreEqual(1, m.Components.Count);
        }

        [Test]
        public void TheNetworkCarriesTheSourceTanksFluid()
        {
            var m = new ProjectMirror();
            m.Load(Project());
            Assert.AreEqual("Diesel", m.FluidName);
            m.Load(new ApiProject { Id = "p2" });
            Assert.AreEqual("Fresh water", m.FluidName);
        }

        [Test]
        public void SimulationResultsArriveFromAnyClient()
        {
            var m = new ProjectMirror();
            m.Load(Project());
            var result = new JObject
            {
                ["components"] = new JArray(new JObject { ["id"] = "pipe", ["pressure"] = 12.5, ["status"] = "warning",
                    ["statusReasons"] = new JArray(new JObject { ["kind"] = "material", ["level"] = "warning", ["text"] = "PVC is not rated for Diesel" }) }),
                ["leaks"] = new JArray(new JObject { ["component_id"] = "pipe", ["port_id"] = "outlet", ["kind"] = "leak", ["mass_flow"] = 2.1 }),
                ["diagnostic"] = new JObject { ["message"] = "Diesel escaping" },
            };
            m.Apply(Event(11, "simulation_completed", result));
            Assert.AreEqual(12.5, m.LastResult.Components[0].Pressure);
            Assert.AreEqual("PVC is not rated for Diesel", m.LastResult.Components[0].StatusReasons[0].Text);
            Assert.AreEqual(2.1, m.LastResult.Leaks[0].MassFlow);
        }
    }
}
