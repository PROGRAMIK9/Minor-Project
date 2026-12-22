using PipeLab.Core;
using UnityEngine;

namespace PipeLab.Runtime
{
    /// <summary>
    /// Fluid leaving the network, drawn the way the web draws it: a liquid jet
    /// whose throw grows with the square root of Torricelli's speed and lands in a
    /// pool; a gas plume of fading haze; a red ring on the floor around anything
    /// flammable. Positions arrive in the project frame from the solver.
    /// </summary>
    public sealed class LeakView : MonoBehaviour
    {
        private const float Gravity = 9.81f;
        private Material _poolMaterial;

        private void OnDestroy()
        {
            if (_poolMaterial != null) Destroy(_poolMaterial);
        }

        public static LeakView Create(Transform twin, Leak leak, Vector3 direction, FluidDefinition fluid, Materials materials, float floorY)
        {
            var go = new GameObject($"Leak {leak.ComponentId}:{leak.PortId}");
            go.transform.SetParent(twin, false);
            go.transform.localPosition = PartGeometry.ToLocal(leak.Position);
            var view = go.AddComponent<LeakView>();
            view.Build(leak, direction, fluid, materials, floorY);
            return view;
        }

        private void Build(Leak leak, Vector3 direction, FluidDefinition fluid, Materials materials, float floorY)
        {
            bool gas = fluid?.IsGas == true;
            var colour = Materials.ToColor(Rgb.Hex(fluid == null || fluid.Group == "Water" ? "#8fdcff" : fluid.Colour));
            var ps = gameObject.AddComponent<ParticleSystem>();
            ps.Stop(true, ParticleSystemStopBehavior.StopEmittingAndClear);
            var main = ps.main;
            main.simulationSpace = ParticleSystemSimulationSpace.Local;
            main.scalingMode = ParticleSystemScalingMode.Hierarchy;
            var emission = ps.emission;
            var shape = ps.shape;
            shape.shapeType = ParticleSystemShapeType.Cone;
            transform.localRotation = Quaternion.LookRotation(direction.sqrMagnitude > 1e-6f ? direction.normalized : Vector3.up);
            var renderer = GetComponent<ParticleSystemRenderer>();
            renderer.sharedMaterial = materials.Particle;

            if (gas)
            {
                // Haze: fast at the port, slowing and spreading as it mixes with air.
                var reach = Mathf.Min(2.2f, 0.5f + Mathf.Sqrt(Mathf.Max(0, (float)leak.MassFlow)) * 0.35f);
                main.startLifetime = 1.6f;
                main.startSpeed = reach * 1.2f;
                main.startSize = 0.08f;
                main.gravityModifier = -0.03f; // fuel gases here are lighter than air or close to it; let it lift a little
                main.startColor = new Color(colour.r, colour.g, colour.b, 0.18f);
                shape.angle = 14;
                shape.radius = 0.02f;
                emission.rateOverTime = 40;
                var size = ps.sizeOverLifetime;
                size.enabled = true;
                size.size = new ParticleSystem.MinMaxCurve(1, AnimationCurve.Linear(0, 0.4f, 1, 4f));
                var drag = ps.limitVelocityOverLifetime;
                drag.enabled = true;
                drag.drag = 2.5f;
                var fade = ps.colorOverLifetime;
                fade.enabled = true;
                var gradient = new Gradient();
                gradient.SetKeys(
                    new[] { new GradientColorKey(colour, 0), new GradientColorKey(colour, 1) },
                    new[] { new GradientAlphaKey(0.22f, 0), new GradientAlphaKey(0, 1) });
                fade.color = gradient;
            }
            else
            {
                bool outlet = leak.Kind == "outlet";
                // Shown speed grows with sqrt(Torricelli) so a stronger leak throws farther without leaving the room.
                var jet = (float)(leak.JetSpeed > 0 ? leak.JetSpeed : Mathf.Sqrt(2 * Gravity * (float)leak.Pressure * 0.70307f));
                main.startSpeed = outlet ? 1.2f : 1.6f * Mathf.Sqrt(Mathf.Max(0.1f, jet));
                main.startLifetime = 2.5f;
                main.startSize = outlet ? 0.03f : 0.04f;
                main.gravityModifier = 1;
                main.startColor = new Color(colour.r, colour.g, colour.b, 0.9f);
                shape.angle = outlet ? 3 : 9;
                shape.radius = 0.01f;
                emission.rateOverTime = Mathf.Clamp(20 + (float)leak.Flow * 2, 20, 400);
                var collision = ps.collision;
                collision.enabled = true;
                collision.type = ParticleSystemCollisionType.Planes;
                var floor = new GameObject("Floor plane").transform;
                floor.SetParent(transform.parent, false);
                floor.localPosition = new Vector3(0, floorY, 0);
                floor.SetParent(transform, true);
                collision.SetPlane(0, floor);
                collision.bounce = 0.05f;
                collision.lifetimeLoss = 0.6f;
                if (!outlet) Pool(colour, materials, floorY, (float)leak.Flow, direction);
            }
            if (fluid?.Flammable == true && leak.Kind != "outlet")
            {
                var radius = Mathf.Min(2.4f, 0.35f + Mathf.Sqrt(Mathf.Max(0, (float)(gas ? leak.MassFlow : leak.Flow / 10))) * 0.4f);
                Ring(materials.Ring, floorY, radius);
            }
            ps.Play();
        }

        private void Pool(Color colour, Materials materials, float floorY, float flow, Vector3 direction)
        {
            var pool = PartGeometry.Segment(transform.parent.gameObject, Vector3.zero, new Vector3(0, 0.004f, 0), 1, materials.Fluid, "Pool");
            var r = Mathf.Min(1.4f, 0.22f + Mathf.Sqrt(Mathf.Max(0, flow)) * 0.06f);
            pool.transform.localScale = new Vector3(r * 2, 0.002f, r * 2);
            // Roughly where the jet lands: launched along the port, falling from its height.
            var height = Mathf.Max(0.05f, transform.localPosition.y - floorY);
            var flat = new Vector3(direction.x, 0, direction.z);
            pool.transform.localPosition = new Vector3(transform.localPosition.x, floorY + 0.003f, transform.localPosition.z)
                                           + flat.normalized * Mathf.Sqrt(height) * 0.8f;
            _poolMaterial = Materials.Tinted(materials.Fluid, new Color(colour.r, colour.g, colour.b, 0.7f));
            pool.sharedMaterial = _poolMaterial;
            pool.transform.SetParent(transform, true);
        }

        private void Ring(Material material, float floorY, float radius)
        {
            var go = new GameObject("Hazard ring");
            go.transform.SetParent(transform.parent, false);
            go.transform.localPosition = new Vector3(transform.localPosition.x, floorY + 0.01f, transform.localPosition.z);
            var line = go.AddComponent<LineRenderer>();
            line.useWorldSpace = false;
            line.loop = true;
            line.widthMultiplier = 0.03f;
            line.sharedMaterial = material;
            const int n = 64;
            line.positionCount = n;
            for (var i = 0; i < n; i++)
            {
                var a = i / (float)n * Mathf.PI * 2;
                line.SetPosition(i, new Vector3(Mathf.Cos(a) * radius, 0, Mathf.Sin(a) * radius));
            }
            go.transform.SetParent(transform, true);
        }
    }
}
