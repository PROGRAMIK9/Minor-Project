using System;
using System.Collections.Generic;
using System.Linq;
using Newtonsoft.Json.Linq;

namespace PipeLab.Core
{
    public sealed class PartDefinition
    {
        public string Type, Name, Category;
        public List<ApiPort> Ports = new List<ApiPort>();
        public JObject Properties = new JObject();
        public double MaxPressure => (double?)Properties["maxPressure"] ?? 70;
    }

    public sealed class MaterialDefinition
    {
        public string Name, Colour;
        public double Metalness, Roughness;
    }

    public sealed class SizeDefinition
    {
        public string Key;
        public double Diameter, Scale;
    }

    public sealed class FluidDefinition
    {
        public string Name, Group, Phase, Colour;
        public double Opacity, VelocityLimit;
        public bool Flammable;
        public Dictionary<string, string> Unsuitable = new Dictionary<string, string>();
        public bool IsGas => Phase == "gas";
    }

    /// <summary>
    /// shared/catalog.json, the file the service and the web client read too. The
    /// headset ships a copy (StreamingAssets/PipeLab/catalog.json) and refreshes it
    /// from GET /catalog when it joins, so it never drifts from the service.
    /// </summary>
    public sealed class Catalog
    {
        public readonly List<PartDefinition> Parts = new List<PartDefinition>();
        public readonly List<FluidDefinition> Fluids = new List<FluidDefinition>();
        public readonly List<MaterialDefinition> Materials = new List<MaterialDefinition>();
        public readonly List<SizeDefinition> Sizes = new List<SizeDefinition>();
        public double PortDiameter;

        public static Catalog Parse(string json)
        {
            var root = JObject.Parse(json);
            var catalog = new Catalog { PortDiameter = (double?)root["portDiameter"] ?? 0.25 };
            foreach (var part in root["parts"] ?? new JArray())
            {
                catalog.Parts.Add(new PartDefinition
                {
                    Type = (string)part["type"],
                    Name = (string)part["name"],
                    Category = (string)part["category"],
                    Ports = (part["ports"] ?? new JArray()).Select(p => new ApiPort
                    {
                        Id = (string)p["id"],
                        Position = p["position"]?.ToObject<double[]>() ?? new double[] { 0, 0, 0 },
                    }).ToList(),
                    Properties = part["properties"] as JObject ?? new JObject(),
                });
            }
            foreach (var f in root["fluids"]?["list"] ?? new JArray())
            {
                catalog.Fluids.Add(new FluidDefinition
                {
                    Name = (string)f["name"],
                    Group = (string)f["group"],
                    Phase = (string)f["phase"],
                    Colour = (string)f["colour"],
                    Opacity = (double?)f["opacity"] ?? 1,
                    VelocityLimit = (double?)f["velocityLimit"] ?? 2.4,
                    Flammable = (bool?)f["flammable"] ?? false,
                    Unsuitable = (f["unsuitable"] as JObject)?.Properties()
                        .ToDictionary(p => p.Name, p => (string)p.Value) ?? new Dictionary<string, string>(),
                });
            }
            foreach (var m in root["materials"] ?? new JArray())
            {
                catalog.Materials.Add(new MaterialDefinition
                {
                    Name = (string)m["name"],
                    Colour = (string)m["color"],
                    Metalness = (double?)m["metalness"] ?? 0,
                    Roughness = (double?)m["roughness"] ?? 0.5,
                });
            }
            foreach (var z in root["sizes"] ?? new JArray())
            {
                catalog.Sizes.Add(new SizeDefinition
                {
                    Key = (string)z["key"],
                    Diameter = (double?)z["diameter"] ?? 0.025,
                    Scale = (double?)z["scale"] ?? 1,
                });
            }
            return catalog;
        }

        public MaterialDefinition Material(string name) =>
            Materials.FirstOrDefault(m => string.Equals(m.Name, name, StringComparison.OrdinalIgnoreCase)) ?? Materials.FirstOrDefault();

        /// <summary>The nearest size; older projects stored 0.25 (a scene unit), which reads as DN25.</summary>
        public SizeDefinition Size(double diameter)
        {
            double d = diameter > 0.1 || diameter <= 0 ? 0.025 : diameter;
            return Sizes.OrderBy(s => Math.Abs(s.Diameter - d)).FirstOrDefault();
        }

        public PartDefinition Part(string type) => Parts.FirstOrDefault(p => p.Type == type);

        /// <summary>A fluid by name; unknown names are fresh water, as in the service.</summary>
        public FluidDefinition Fluid(string name) =>
            Fluids.FirstOrDefault(f => string.Equals(f.Name, name, StringComparison.OrdinalIgnoreCase)) ?? Fluids.FirstOrDefault();
    }
}
