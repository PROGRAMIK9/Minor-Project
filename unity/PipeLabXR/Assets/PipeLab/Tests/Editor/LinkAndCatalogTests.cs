using NUnit.Framework;
using PipeLab.Core;

namespace PipeLab.Tests
{
    public sealed class JoinLinkTests
    {
        [Test]
        public void ReadsTheDeviceLinkTheWebShows()
        {
            Assert.IsTrue(JoinLink.TryParse("pipelab://join?api=http%3A%2F%2F192.168.1.20%3A8000&project=abc-123&token=t%20k", out var link));
            Assert.AreEqual("http://192.168.1.20:8000", link.Api);
            Assert.AreEqual("abc-123", link.Project);
            Assert.AreEqual("t k", link.Token);
            Assert.IsTrue(JoinLink.TryParse(link.ToString(), out var again));
            Assert.AreEqual(link.Api, again.Api);
            Assert.AreEqual(link.Token, again.Token);
        }

        [Test]
        public void ReadsAPlainWebLinkWithProjectAndApi()
        {
            Assert.IsTrue(JoinLink.TryParse("https://pipelab.example/?project=p9&api=https://api.example/", out var link));
            Assert.AreEqual("https://api.example", link.Api);
            Assert.AreEqual("p9", link.Project);
        }

        [Test]
        public void ReadsTheServiceJoinPageTheQrCodeHolds()
        {
            Assert.IsTrue(JoinLink.TryParse("http://172.17.6.250:8000/join?project=p1", out var link));
            Assert.AreEqual("http://172.17.6.250:8000", link.Api);
            Assert.AreEqual("p1", link.Project);
            Assert.IsFalse(link.PointsAtLocalhost);
            Assert.IsTrue(JoinLink.TryParse("https://lab.example/api/join/?project=p2", out var behindProxy));
            Assert.AreEqual("https://lab.example/api", behindProxy.Api);
        }

        [TestCase("http://localhost:8000/join?project=p1")]
        [TestCase("pipelab://join?api=http%3A%2F%2F127.0.0.1%3A8000&project=p1")]
        [TestCase("pipelab://join?api=http%3A%2F%2F0.0.0.0%3A8000&project=p1")]
        public void KnowsALocalhostLinkCantWorkOnADevice(string text)
        {
            Assert.IsTrue(JoinLink.TryParse(text, out var link));
            Assert.IsTrue(link.PointsAtLocalhost);
        }

        [TestCase("")]
        [TestCase("hello")]
        [TestCase("pipelab://join?project=p1")]
        [TestCase("pipelab://join?api=ftp://x&project=p1")]
        [TestCase("pipelab://other?api=http://x&project=p1")]
        [TestCase("https://example.com/menu")]
        public void IgnoresAnythingElse(string text)
        {
            Assert.IsFalse(JoinLink.TryParse(text, out _));
        }
    }

    public sealed class CatalogTests
    {
        private static Catalog Load() => Catalog.Parse(Shared.Read("catalog.json"));

        [Test]
        public void ReadsTheSharedCatalogue()
        {
            var c = Load();
            Assert.AreEqual(3, c.Part("tee").Ports.Count);
            Assert.IsNotNull(c.Part("pressure-gauge"));
            Assert.That(c.Fluids.Count, Is.GreaterThanOrEqualTo(10));
            Assert.AreEqual("Fresh water", c.Fluids[0].Name);
        }

        [Test]
        public void FluidsCarryPhaseHazardAndMaterialRules()
        {
            var c = Load();
            Assert.IsTrue(c.Fluid("Natural gas").IsGas);
            Assert.IsTrue(c.Fluid("natural GAS").Flammable);
            Assert.IsFalse(c.Fluid("Diesel").IsGas);
            Assert.IsTrue(c.Fluid("Diesel").Flammable);
            Assert.IsTrue(c.Fluid("Natural gas").Unsuitable.ContainsKey("PVC"));
            Assert.AreEqual("Fresh water", c.Fluid("Lemonade").Name);
            Assert.That(c.Fluid("Natural gas").VelocityLimit, Is.GreaterThan(c.Fluid("Fresh water").VelocityLimit));
        }

        [Test]
        public void SizesAndMaterialsMatchTheWeb()
        {
            var c = Load();
            Assert.AreEqual("DN25", c.Size(0.025).Key);
            Assert.AreEqual("DN40", c.Size(0.04).Key);
            Assert.AreEqual("DN25", c.Size(0.25).Key, "legacy scene-unit diameters read as DN25");
            Assert.AreEqual(1.0, c.Size(0.025).Scale);
            Assert.IsNotNull(c.Material("Copper").Colour);
        }
    }
}
