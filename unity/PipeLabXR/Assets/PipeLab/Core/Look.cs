using System;
using System.Collections.Generic;
using System.Linq;

namespace PipeLab.Core
{
    /// <summary>The results views, the same as the web's View menu (src/scene/look.tsx).</summary>
    public enum ViewMode { Material, Fluid, Pressure, Velocity, Flow, Headloss }

    public readonly struct Rgb
    {
        public readonly float R, G, B;
        public Rgb(float r, float g, float b) { R = r; G = g; B = b; }

        public static Rgb Hex(string hex)
        {
            hex = (hex ?? "#000000").TrimStart('#');
            if (hex.Length != 6) return new Rgb(0, 0, 0);
            int v = Convert.ToInt32(hex, 16);
            return new Rgb(((v >> 16) & 255) / 255f, ((v >> 8) & 255) / 255f, (v & 255) / 255f);
        }
    }

    public static class Look
    {
        // Cividis: perceptually uniform and readable with colour-vision deficiency.
        // The same nine stops as the web, interpolated in linear RGB.
        private static readonly string[] CividisStops =
        {
            "#00204d", "#00336f", "#39486b", "#575d6d", "#707173",
            "#8a8779", "#a69d75", "#c4b56c", "#e4cf5b", "#ffea46",
        };

        private static float ToLinear(float c) => c <= 0.04045f ? c / 12.92f : (float)Math.Pow((c + 0.055f) / 1.055f, 2.4f);
        private static float ToSrgb(float c) => c <= 0.0031308f ? c * 12.92f : 1.055f * (float)Math.Pow(c, 1 / 2.4f) - 0.055f;

        /// <summary>Cividis at t in [0, 1], as sRGB.</summary>
        public static Rgb Cividis(double t)
        {
            t = double.IsNaN(t) ? 0 : Math.Max(0, Math.Min(1, t));
            double x = t * (CividisStops.Length - 1);
            int i = Math.Min(CividisStops.Length - 2, (int)Math.Floor(x));
            float f = (float)(x - i);
            var a = Rgb.Hex(CividisStops[i]);
            var b = Rgb.Hex(CividisStops[i + 1]);
            float Mix(float p, float q) => ToSrgb(ToLinear(p) + (ToLinear(q) - ToLinear(p)) * f);
            return new Rgb(Mix(a.R, b.R), Mix(a.G, b.G), Mix(a.B, b.B));
        }

        /// <summary>The value a results view colours by; null in the material and fluid views.</summary>
        public static double? MetricOf(ApiComponent c, ViewMode view)
        {
            switch (view)
            {
                case ViewMode.Pressure: return c.Pressure;
                case ViewMode.Velocity: return c.Velocity;
                case ViewMode.Flow: return c.Flow;
                case ViewMode.Headloss: return c.Headloss;
                default: return null;
            }
        }

        public static (double min, double max) RangeOf(IEnumerable<ApiComponent> parts, ViewMode view)
        {
            var values = parts.Where(p => p.Type != "tank").Select(p => MetricOf(p, view)).Where(v => v.HasValue)
                .Select(v => v.Value).ToList();
            if (values.Count == 0) return (0, 1);
            double min = values.Min(), max = values.Max();
            return max - min < 1e-9 ? (min, min + 1) : (min, max);
        }

        public static string Unit(ViewMode view, bool gas)
        {
            switch (view)
            {
                case ViewMode.Pressure: return "psi";
                case ViewMode.Velocity: return "m/s";
                case ViewMode.Flow: return gas ? "std L/min" : "L/min";
                case ViewMode.Headloss: return "psi";
                default: return "";
            }
        }

        /// <summary>A leak tag, worded as the web words it.</summary>
        public static string LeakLabel(Leak leak, FluidDefinition fluid)
        {
            if (leak.Kind == "break") return $"BREAK · {Math.Round(leak.Pressure)} PSI";
            var name = fluid == null || fluid.Group == "Water" ? "" : fluid.Name.ToUpperInvariant() + " ";
            bool gas = fluid?.IsGas == true;
            var amount = gas
                ? $"{leak.MassFlow.ToString(leak.Kind == "outlet" ? "0.00" : "0.0")} KG/H"
                : $"{leak.Flow.ToString(leak.Kind == "outlet" ? "0.0" : "0")} L/MIN";
            if (leak.Kind == "outlet") return $"OUTLET · {name}{amount}";
            var gasWord = gas && fluid.Name.IndexOf("gas", StringComparison.OrdinalIgnoreCase) < 0 ? "GAS " : "";
            return $"{name}{gasWord}LEAK · {amount}{(fluid?.Flammable == true ? " · FLAMMABLE" : "")}";
        }
    }
}
