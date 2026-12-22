using System;

namespace PipeLab.Core
{
    /// <summary>A 3-vector in project coordinates (three.js frame: right-handed, Y up, metres).</summary>
    public readonly struct Vec3 : IEquatable<Vec3>
    {
        public readonly double X, Y, Z;
        public Vec3(double x, double y, double z) { X = x; Y = y; Z = z; }
        public static Vec3 From(double[] v) => v == null || v.Length < 3 ? default : new Vec3(v[0], v[1], v[2]);
        public double[] ToArray() => new[] { X, Y, Z };
        public static Vec3 operator +(Vec3 a, Vec3 b) => new Vec3(a.X + b.X, a.Y + b.Y, a.Z + b.Z);
        public static Vec3 operator -(Vec3 a, Vec3 b) => new Vec3(a.X - b.X, a.Y - b.Y, a.Z - b.Z);
        public static Vec3 operator *(Vec3 a, double k) => new Vec3(a.X * k, a.Y * k, a.Z * k);
        public double Length => Math.Sqrt(X * X + Y * Y + Z * Z);
        public double DistanceTo(Vec3 o) => (this - o).Length;
        public bool Equals(Vec3 o) => X == o.X && Y == o.Y && Z == o.Z;
        public override bool Equals(object obj) => obj is Vec3 v && Equals(v);
        public override int GetHashCode() => (X, Y, Z).GetHashCode();
        public override string ToString() => $"({X:0.###}, {Y:0.###}, {Z:0.###})";
    }

    /// <summary>A rotation quaternion (x, y, z, w).</summary>
    public readonly struct Quat
    {
        public readonly double X, Y, Z, W;
        public Quat(double x, double y, double z, double w) { X = x; Y = y; Z = z; W = w; }
        public static readonly Quat Identity = new Quat(0, 0, 0, 1);

        public Vec3 Rotate(Vec3 v)
        {
            // v' = q v q*, expanded (same as three.js Vector3.applyQuaternion).
            double ix = W * v.X + Y * v.Z - Z * v.Y;
            double iy = W * v.Y + Z * v.X - X * v.Z;
            double iz = W * v.Z + X * v.Y - Y * v.X;
            double iw = -X * v.X - Y * v.Y - Z * v.Z;
            return new Vec3(
                ix * W + iw * -X + iy * -Z - iz * -Y,
                iy * W + iw * -Y + iz * -X - ix * -Z,
                iz * W + iw * -Z + ix * -Y - iy * -X);
        }
    }

    /// <summary>
    /// The geometry every client must agree on. Parts store an Euler rotation in
    /// three.js order "XYZ" (the matrix is Rx * Ry * Rz). A port's world position is
    /// the part's position plus its local port position rotated by that Euler. The
    /// shared fixture shared/fixtures/port-world-positions.json checks this in the
    /// web client, the service and here.
    /// </summary>
    public static class TwinMath
    {
        /// <summary>three.js Quaternion.setFromEuler for order XYZ.</summary>
        public static Quat FromEulerXYZ(double x, double y, double z)
        {
            double c1 = Math.Cos(x / 2), c2 = Math.Cos(y / 2), c3 = Math.Cos(z / 2);
            double s1 = Math.Sin(x / 2), s2 = Math.Sin(y / 2), s3 = Math.Sin(z / 2);
            return new Quat(
                s1 * c2 * c3 + c1 * s2 * s3,
                c1 * s2 * c3 - s1 * c2 * s3,
                c1 * c2 * s3 + s1 * s2 * c3,
                c1 * c2 * c3 - s1 * s2 * s3);
        }

        /// <summary>A part's rotation: rotation3 when stored, else the legacy yaw.</summary>
        public static Quat RotationOf(ApiComponent c)
        {
            var r = c.Rotation3();
            return r != null && r.Length >= 3 ? FromEulerXYZ(r[0], r[1], r[2]) : FromEulerXYZ(0, c.Rotation, 0);
        }

        public static Vec3 WorldPort(Vec3 position, Quat rotation, Vec3 localPort) => position + rotation.Rotate(localPort);

        public static Vec3 WorldPort(ApiComponent c, ApiPort port) =>
            WorldPort(Vec3.From(c.Position), RotationOf(c), Vec3.From(port.Position));

        // ---- Project frame (right-handed) to Unity (left-handed): mirror Z. ----
        // A point (x, y, z) becomes (x, y, -z); a rotation by angle t about axis a
        // becomes a rotation by -t about the mirrored axis, i.e. (-qx, -qy, qz, qw).

        public static (float x, float y, float z) ToUnity(Vec3 v) => ((float)v.X, (float)v.Y, (float)-v.Z);

        public static (float x, float y, float z, float w) ToUnity(Quat q) => ((float)-q.X, (float)-q.Y, (float)q.Z, (float)q.W);

        public static Vec3 FromUnity(float x, float y, float z) => new Vec3(x, y, -z);

        /// <summary>
        /// Euler XYZ (three.js) of a Unity rotation, for writing a moved part back.
        /// Converts the quaternion to the project frame, then extracts XYZ angles the
        /// way three.js Euler.setFromRotationMatrix does.
        /// </summary>
        public static double[] EulerXYZFromUnity(float qx, float qy, float qz, float qw)
        {
            double x = -qx, y = -qy, z = qz, w = qw;
            // Rotation matrix elements (three.js Matrix4.makeRotationFromQuaternion).
            double m11 = 1 - 2 * (y * y + z * z), m12 = 2 * (x * y - z * w), m13 = 2 * (x * z + y * w);
            double m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - x * w);
            double m32 = 2 * (y * z + x * w), m33 = 1 - 2 * (x * x + y * y);
            double ey = Math.Asin(Math.Max(-1, Math.Min(1, m13)));
            double ex, ez;
            if (Math.Abs(m13) < 0.9999999)
            {
                ex = Math.Atan2(-m23, m33);
                ez = Math.Atan2(-m12, m11);
            }
            else
            {
                ex = Math.Atan2(m32, m22);
                ez = 0;
            }
            return new[] { ex, ey, ez };
        }
    }
}
