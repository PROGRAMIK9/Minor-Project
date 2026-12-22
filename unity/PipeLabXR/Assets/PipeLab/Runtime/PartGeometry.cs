using System.Collections.Generic;
using PipeLab.Core;
using UnityEngine;

namespace PipeLab.Runtime
{
    /// <summary>
    /// Builds each part from primitives, in the part's own frame, with the web
    /// renderer's dimensions (src/scene/NetworkScene.tsx): a DN25 pipe is 0.15 in
    /// radius, other sizes scale by the catalogue's visual scale, and straight
    /// parts run between their own ports, so a joint closes where the solver says.
    /// </summary>
    public static class PartGeometry
    {
        public const float BoreRadius = 0.15f;

        public sealed class Built
        {
            public readonly List<Renderer> Shell = new List<Renderer>();
            public readonly List<Renderer> Core = new List<Renderer>(); // the fluid inside, shown in the fluid view
            public Transform Lever;        // a valve's handle, turned by its opening
            public Transform Needle;       // a gauge's needle, swept by its pressure
        }

        public static Built Build(GameObject part, ApiComponent c, Catalog catalog, Materials materials)
        {
            var built = new Built();
            var bore = (float)(catalog?.Size(c.Diameter)?.Scale ?? 1);
            var r = BoreRadius * bore;
            var shell = materials.ForMaterial(c.Material, catalog);
            var ports = new List<Vector3>();
            foreach (var p in c.Ports) ports.Add(ToLocal(p.Position));
            Vector3 P(int i) => i < ports.Count ? ports[i] : Vector3.zero;

            switch (c.Type)
            {
                case "pipe":
                case "custom":
                    built.Shell.Add(Segment(part, P(0), P(1), r, shell));
                    built.Core.Add(Segment(part, P(0), P(1), r * 0.7f, materials.Fluid, "Fluid"));
                    break;
                case "curved-pipe":
                    Arc(part, P(0), P(1), r, shell, built.Shell);
                    Arc(part, P(0), P(1), r * 0.7f, materials.Fluid, built.Core, "Fluid");
                    break;
                case "valve":
                case "check-valve":
                case "flow-meter":
                    built.Shell.Add(Segment(part, P(0), P(1), r, shell));
                    built.Core.Add(Segment(part, P(0), P(1), r * 0.7f, materials.Fluid, "Fluid"));
                    if (c.Type == "valve")
                    {
                        var pivot = new GameObject("Lever pivot").transform;
                        pivot.SetParent(part.transform, false);
                        pivot.localPosition = new Vector3(0, r, 0);
                        var lever = Box(pivot.gameObject, new Vector3(0, 0.27f, 0), new Vector3(0.08f, 0.55f, 0.08f), materials.Handle);
                        built.Shell.Add(lever);
                        built.Lever = pivot;
                    }
                    else if (c.Type == "check-valve")
                    {
                        built.Shell.Add(Sphere(part, new Vector3(0, 0.12f, 0), 0.26f, shell));
                    }
                    else
                    {
                        built.Shell.Add(Box(part, new Vector3(0, 0.2f, 0), new Vector3(0.3f, 0.14f, 0.22f), materials.Dark));
                    }
                    break;
                case "tap":
                    built.Shell.Add(Segment(part, P(0), Vector3.zero, r * 0.6f, shell));
                    built.Shell.Add(Segment(part, new Vector3(0, -0.24f, 0), new Vector3(0, 0.32f, 0), 0.09f, shell));
                    built.Shell.Add(Segment(part, new Vector3(0, 0.2f, 0), P(1) + new Vector3(0, 0.2f, 0), 0.07f, shell));
                    built.Shell.Add(Segment(part, P(1) + new Vector3(0, 0.2f, 0), P(1), 0.05f, shell));
                    built.Shell.Add(Box(part, new Vector3(0, 0.4f, 0), new Vector3(0.035f, 0.18f, 0.2f), materials.Handle));
                    break;
                case "tank":
                    built.Shell.Add(Segment(part, new Vector3(0, -0.425f, 0), new Vector3(0, 0.925f, 0), 0.48f, shell));
                    foreach (var port in ports)
                    {
                        var flat = new Vector3(port.x, 0, port.z);
                        var wall = flat.sqrMagnitude > 1e-6f ? flat.normalized * 0.46f : Vector3.zero;
                        built.Shell.Add(Segment(part, new Vector3(wall.x, port.y, wall.z), port, 0.13f, shell));
                    }
                    break;
                case "tee":
                    foreach (var port in ports) built.Shell.Add(Segment(part, port, Vector3.zero, r, shell));
                    built.Core.Add(Segment(part, P(0), P(1), r * 0.7f, materials.Fluid, "Fluid"));
                    break;
                case "pressure-gauge":
                    built.Shell.Add(Segment(part, P(0), Vector3.zero, 0.05f, shell));
                    built.Shell.Add(Segment(part, Vector3.zero, new Vector3(0, 0.2f, 0), 0.05f, shell));
                    // The dial faces +Z in the project frame, which is -Z in Unity's.
                    built.Shell.Add(Segment(part, new Vector3(0, 0.2f, 0.045f), new Vector3(0, 0.2f, -0.045f), 0.24f, shell));
                    var face = Segment(part, new Vector3(0, 0.2f, -0.046f), new Vector3(0, 0.2f, -0.05f), 0.205f, materials.Dial);
                    built.Shell.Add(face);
                    var needle = new GameObject("Needle").transform;
                    needle.SetParent(part.transform, false);
                    needle.localPosition = new Vector3(0, 0.2f, -0.055f);
                    Box(needle.gameObject, new Vector3(0, 0.08f, 0), new Vector3(0.012f, 0.16f, 0.004f), materials.Needle);
                    built.Needle = needle;
                    break;
                case "cap":
                    built.Shell.Add(Segment(part, P(0), -P(0), 0.17f * bore, shell));
                    break;
                default:
                    built.Shell.Add(Segment(part, P(0), P(Mathf.Min(1, ports.Count - 1)), r, shell));
                    break;
            }
            foreach (var core in built.Core) core.enabled = false;
            return built;
        }

        /// <summary>A local port position, project frame to Unity frame (Z mirrored).</summary>
        public static Vector3 ToLocal(double[] p)
        {
            var (x, y, z) = TwinMath.ToUnity(Vec3.From(p));
            return new Vector3(x, y, z);
        }

        /// <summary>A cylinder of the given radius from a to b (Unity's cylinder is 2 tall, 0.5 in radius).</summary>
        public static Renderer Segment(GameObject parent, Vector3 a, Vector3 b, float radius, Material material, string name = "Shell")
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Cylinder);
            go.name = name;
            Object.Destroy(go.GetComponent<Collider>());
            go.transform.SetParent(parent.transform, false);
            var axis = b - a;
            var length = Mathf.Max(0.001f, axis.magnitude);
            go.transform.localPosition = (a + b) / 2;
            go.transform.localRotation = axis.sqrMagnitude > 1e-8f ? Quaternion.FromToRotation(Vector3.up, axis.normalized) : Quaternion.identity;
            go.transform.localScale = new Vector3(radius * 2, length / 2, radius * 2);
            var renderer = go.GetComponent<Renderer>();
            renderer.sharedMaterial = material;
            return renderer;
        }

        public static Renderer Box(GameObject parent, Vector3 centre, Vector3 size, Material material)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Cube);
            go.name = "Detail";
            Object.Destroy(go.GetComponent<Collider>());
            go.transform.SetParent(parent.transform, false);
            go.transform.localPosition = centre;
            go.transform.localScale = size;
            var renderer = go.GetComponent<Renderer>();
            renderer.sharedMaterial = material;
            return renderer;
        }

        public static Renderer Sphere(GameObject parent, Vector3 centre, float diameter, Material material)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Sphere);
            go.name = "Detail";
            Object.Destroy(go.GetComponent<Collider>());
            go.transform.SetParent(parent.transform, false);
            go.transform.localPosition = centre;
            go.transform.localScale = Vector3.one * diameter;
            var renderer = go.GetComponent<Renderer>();
            renderer.sharedMaterial = material;
            return renderer;
        }

        /// <summary>A quarter bend from port a to port b around the part's origin, as short segments.</summary>
        private static void Arc(GameObject parent, Vector3 a, Vector3 b, float radius, Material material, List<Renderer> into, string name = "Shell")
        {
            const int steps = 10;
            var previous = a;
            for (var i = 1; i <= steps; i++)
            {
                var point = Vector3.Slerp(a, b, i / (float)steps);
                into.Add(Segment(parent, previous, point, radius, material, name));
                previous = point;
            }
        }
    }
}
