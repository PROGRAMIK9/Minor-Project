using System.Collections.Generic;
using PipeLab.Core;
using UnityEngine;
using UnityEngine.Rendering;

namespace PipeLab.Runtime
{
    /// <summary>
    /// Shared materials: one per catalogue material (colour, metalness, roughness as
    /// the web uses them), plus the fluid, handles and dials.
    ///
    /// Everything is a copy of a base material in Resources/PipeLab (Lit, LitClear,
    /// Unlit, Particles), which PipeLab › Sync shared files makes for the active
    /// render pipeline. Resources are always built in, so their shaders and the
    /// transparent and emissive variants survive shader stripping on devices;
    /// a bare Shader.Find would work in the editor and come out pink on a phone.
    /// </summary>
    public sealed class Materials
    {
        private static readonly int BaseColorId = Shader.PropertyToID("_BaseColor");
        private static readonly int ColorId = Shader.PropertyToID("_Color");
        private static readonly int MetallicId = Shader.PropertyToID("_Metallic");
        private static readonly int SmoothnessId = Shader.PropertyToID("_Smoothness");
        private static readonly int GlossinessId = Shader.PropertyToID("_Glossiness");
        private static readonly int EmissionColorId = Shader.PropertyToID("_EmissionColor");

        private readonly Material _lit, _clear, _unlit;
        private readonly Dictionary<string, Material> _byMaterial = new Dictionary<string, Material>();
        private static Material _clearBase;
        private static Materials _default;

        /// <summary>One set for the whole app; built on first use, on the main thread.</summary>
        public static Materials Default => _default ??= new Materials();

        public readonly Material Fluid, Handle, Dark, Dial, Needle, Particle, Ring;

        public Materials()
        {
            bool urp = GraphicsSettings.currentRenderPipeline != null;
            _lit = Base("Lit", urp ? "Universal Render Pipeline/Lit" : "Standard");
            _clear = Base("LitClear", urp ? "Universal Render Pipeline/Lit" : "Standard");
            _clearBase = _clear;
            _unlit = Base("Unlit", urp ? "Universal Render Pipeline/Unlit" : "Unlit/Color");
            Fluid = Clear(new Color(0.35f, 0.7f, 0.9f, 0.8f));
            Fluid.mainTexture = FlowTexture();
            Handle = Lit(new Color(0.85f, 0.2f, 0.16f), 0.1f, 0.5f);
            Dark = Lit(new Color(0.12f, 0.15f, 0.17f), 0.1f, 0.6f);
            Dial = Lit(new Color(0.97f, 0.96f, 0.93f), 0f, 0.5f);
            Needle = Lit(new Color(0.83f, 0.2f, 0.17f), 0f, 0.5f);
            Particle = new Material(Base("Particles", urp ? "Universal Render Pipeline/Particles/Unlit" : "Particles/Standard Unlit")) { name = "Leak particles" };
            Ring = Unlit(new Color(0.9f, 0.28f, 0.3f));
            Ring.name = "Hazard ring";
        }

        public Material Unlit(Color colour)
        {
            var m = new Material(_unlit);
            SetColor(m, colour);
            return m;
        }

        public Material ForMaterial(string name, Catalog catalog)
        {
            var key = name ?? "PVC";
            if (_byMaterial.TryGetValue(key, out var found)) return found;
            var def = catalog?.Material(key);
            var colour = ToColor(Rgb.Hex(def?.Colour ?? "#dfe6e3"));
            var material = key == "Glass"
                ? Clear(new Color(colour.r, colour.g, colour.b, 0.35f))
                : Lit(colour, (float)(def?.Metalness ?? 0), 1 - (float)(def?.Roughness ?? 0.5));
            material.name = key;
            _byMaterial[key] = material;
            return material;
        }

        /// <summary>A per-part copy for results colouring, so one part's tint never leaks onto another.</summary>
        public static Material Tinted(Material shared, Color colour, Color? emission = null)
        {
            var m = new Material(shared);
            SetColor(m, colour);
            if (emission.HasValue) m.EnableKeyword("_EMISSION");
            if (m.HasProperty(EmissionColorId)) m.SetColor(EmissionColorId, emission ?? Color.black);
            return m;
        }

        /// <summary>A see-through copy of a material (the fluid view's faint shell).</summary>
        public static Material Faint(Material shared, Color colour, Color? emission)
        {
            var m = new Material(_clearBase != null ? _clearBase : shared);
            SetColor(m, colour);
            if (shared.HasProperty(MetallicId) && m.HasProperty(MetallicId)) m.SetFloat(MetallicId, shared.GetFloat(MetallicId));
            if (emission.HasValue) m.EnableKeyword("_EMISSION");
            if (m.HasProperty(EmissionColorId)) m.SetColor(EmissionColorId, emission ?? Color.black);
            return m;
        }

        public static Color GetColor(Material m) =>
            m.HasProperty(BaseColorId) ? m.GetColor(BaseColorId) : m.HasProperty(ColorId) ? m.GetColor(ColorId) : Color.white;

        public static void SetColor(Material m, Color colour)
        {
            if (m.HasProperty(BaseColorId)) m.SetColor(BaseColorId, colour);
            if (m.HasProperty(ColorId)) m.SetColor(ColorId, colour);
        }

        public static Color ToColor(Rgb rgb, float alpha = 1) => new Color(rgb.R, rgb.G, rgb.B, alpha);

        private Material Lit(Color colour, float metallic, float smoothness)
        {
            var m = new Material(_lit);
            SetColor(m, colour);
            if (m.HasProperty(MetallicId)) m.SetFloat(MetallicId, metallic);
            if (m.HasProperty(SmoothnessId)) m.SetFloat(SmoothnessId, smoothness);
            if (m.HasProperty(GlossinessId)) m.SetFloat(GlossinessId, smoothness);
            return m;
        }

        private Material Clear(Color colour)
        {
            var m = new Material(_clear);
            SetColor(m, colour);
            return m;
        }

        /// <summary>The base from Resources; without it (sync not run yet), the shader itself.</summary>
        private static Material Base(string name, string shader)
        {
            var m = Resources.Load<Material>("PipeLab/" + name);
            if (m != null) return m;
            Debug.LogWarning($"PipeLab: Resources/PipeLab/{name}.mat missing; run PipeLab › Sync shared files before building.");
            var fallback = new Material(Shader.Find(shader));
            if (name == "LitClear") MakeClear(fallback);
            return fallback;
        }

        /// <summary>Alpha-blended surface, for URP Lit and the built-in Standard shader alike. The editor uses it to make LitClear.</summary>
        public static void MakeClear(Material m)
        {
            m.SetFloat("_Surface", 1);          // URP: transparent
            m.SetFloat("_Blend", 0);            // URP: alpha
            m.SetFloat("_Mode", 2);             // Standard: fade
            m.SetOverrideTag("RenderType", "Transparent");
            m.SetInt("_SrcBlend", (int)BlendMode.SrcAlpha);
            m.SetInt("_DstBlend", (int)BlendMode.OneMinusSrcAlpha);
            m.SetInt("_ZWrite", 0);
            m.EnableKeyword("_SURFACE_TYPE_TRANSPARENT");
            m.EnableKeyword("_ALPHABLEND_ON");
            m.renderQueue = (int)RenderQueue.Transparent;
        }

        /// <summary>Soft streaks along V; scrolling its offset shows the fluid moving.</summary>
        private static Texture2D FlowTexture()
        {
            const int w = 4, h = 64;
            var t = new Texture2D(w, h, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Repeat, name = "Flow streaks" };
            for (var y = 0; y < h; y++)
            {
                var v = 0.75f + 0.25f * Mathf.Sin(y / (float)h * Mathf.PI * 6) * Mathf.Sin(y / (float)h * Mathf.PI * 2 + 1);
                for (var x = 0; x < w; x++) t.SetPixel(x, y, new Color(v, v, v, 1));
            }
            t.Apply();
            return t;
        }
    }
}
