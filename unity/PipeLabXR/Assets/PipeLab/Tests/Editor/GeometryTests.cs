using System;
using Newtonsoft.Json.Linq;
using NUnit.Framework;
using PipeLab.Core;

namespace PipeLab.Tests
{
    public sealed class GeometryTests
    {
        /// <summary>The same fixture the web (Vitest) and the service read: where a rotated part's port lands.</summary>
        [Test]
        public void PortWorldPositionsMatchTheSharedFixture()
        {
            var fixture = JObject.Parse(Shared.Read("fixtures/port-world-positions.json"));
            Assert.AreEqual("XYZ", (string)fixture["euler_order"]);
            var tolerance = (double)fixture["tolerance"];
            var cases = (JArray)fixture["cases"];
            Assert.That(cases.Count, Is.GreaterThanOrEqualTo(8));
            foreach (var c in cases)
            {
                var r = c["rotation3"].ToObject<double[]>();
                var got = TwinMath.WorldPort(Vec3.From(c["position"].ToObject<double[]>()),
                    TwinMath.FromEulerXYZ(r[0], r[1], r[2]), Vec3.From(c["port"].ToObject<double[]>()));
                var want = Vec3.From(c["expected"].ToObject<double[]>());
                Assert.That(got.DistanceTo(want), Is.LessThan(tolerance), $"{c["name"]}: got {got}, want {want}");
            }
        }

        [Test]
        public void ComponentRotationPrefersRotation3OverTheLegacyYaw()
        {
            var c = new ApiComponent { Rotation = 1.0 };
            c.Properties["rotation3"] = new JArray(0, Math.PI / 2, 0);
            var port = TwinMath.RotationOf(c).Rotate(new Vec3(1, 0, 0));
            Assert.That(port.DistanceTo(new Vec3(0, 0, -1)), Is.LessThan(1e-9));
            var legacy = new ApiComponent { Rotation = Math.PI / 2 };
            Assert.That(TwinMath.RotationOf(legacy).Rotate(new Vec3(1, 0, 0)).DistanceTo(new Vec3(0, 0, -1)), Is.LessThan(1e-9));
        }

        /// <summary>Unity is left-handed: mirroring Z must carry rotations across exactly.</summary>
        [Test]
        public void UnityConversionMirrorsRotationsConsistently()
        {
            var rng = new Random(7);
            for (var i = 0; i < 200; i++)
            {
                var q = TwinMath.FromEulerXYZ(rng.NextDouble() * 6 - 3, rng.NextDouble() * 6 - 3, rng.NextDouble() * 6 - 3);
                var v = new Vec3(rng.NextDouble() - 0.5, rng.NextDouble() - 0.5, rng.NextDouble() - 0.5);
                var (ux, uy, uz, uw) = TwinMath.ToUnity(q);
                var (mx, my, mz) = TwinMath.ToUnity(v);
                var inUnity = new Quat(ux, uy, uz, uw).Rotate(new Vec3(mx, my, mz));
                var (ex, ey, ez) = TwinMath.ToUnity(q.Rotate(v));
                Assert.That(inUnity.DistanceTo(new Vec3(ex, ey, ez)), Is.LessThan(1e-5));

                // And back: a pose read from a Unity transform gives the same rotation.
                // Unity quaternions are 32-bit floats and asin amplifies their rounding
                // near gimbal lock, so this agrees to ~1e-5 (10 µm on a metre), not 1e-9.
                var e = TwinMath.EulerXYZFromUnity(ux, uy, uz, uw);
                var back = TwinMath.FromEulerXYZ(e[0], e[1], e[2]);
                Assert.That(back.Rotate(v).DistanceTo(q.Rotate(v)), Is.LessThan(1e-4));
            }
        }
    }
}
