using System.IO;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;

namespace PipeLab.EditorTools
{
    /// <summary>
    /// The headset reads the same files as the service and the web: shared/catalog.json
    /// and the printed marker. This copies them in (and runs before every build, so a
    /// build never ships a stale catalogue), then makes the AR reference image library.
    /// </summary>
    public sealed class SharedFiles : IPreprocessBuildWithReport
    {
        public const string MarkerAsset = "Assets/PipeLab/Markers/pipelab-marker.png";
        public const string LibraryAsset = "Assets/PipeLab/Markers/PipeLab Markers.asset";
        public const float MarkerWidthMetres = 0.15f;
        public const string MarkerName = "PipeLab marker";

        public int callbackOrder => 0;

        /// <summary>The repository root: this project lives at unity/PipeLabXR.</summary>
        public static string Repo => Path.GetFullPath(Path.Combine(Application.dataPath, "..", "..", ".."));

        [MenuItem("PipeLab/Sync shared files", priority = 1)]
        public static void Sync()
        {
            Copy(Path.Combine(Repo, "shared", "catalog.json"), "Assets/StreamingAssets/PipeLab/catalog.json");
            Copy(Path.Combine(Repo, "shared", "marker", "pipelab-marker.png"), MarkerAsset);
            AssetDatabase.Refresh();
            if (AssetImporter.GetAtPath(MarkerAsset) is TextureImporter importer)
            {
                importer.textureType = TextureImporterType.Default;
                importer.mipmapEnabled = false;
                importer.isReadable = true; // ARCore's library builder reads the pixels
                importer.textureCompression = TextureImporterCompression.Uncompressed;
                importer.SaveAndReimport();
            }
            MakeReferenceLibrary();
            MakeBaseMaterials();
            Debug.Log($"PipeLab: shared files copied from {Repo}");
        }

        public void OnPreprocessBuild(BuildReport report)
        {
            if (File.Exists(Path.Combine(Repo, "shared", "catalog.json"))) Sync();
        }

        /// <summary>
        /// Resources/PipeLab/{Lit, LitClear, Unlit, Particles}.mat for the active render
        /// pipeline. Being in Resources, they are always built in, which keeps their
        /// shaders and the emissive and transparent variants the twin switches to.
        /// </summary>
        public static void MakeBaseMaterials()
        {
            const string folder = "Assets/PipeLab/Resources/PipeLab";
            Directory.CreateDirectory(folder);
            bool urp = UnityEngine.Rendering.GraphicsSettings.currentRenderPipeline != null;
            void Make(string name, string shader, System.Action<Material> setup)
            {
                var found = Shader.Find(shader);
                if (found == null)
                {
                    Debug.LogWarning($"PipeLab: shader {shader} not found; {name}.mat not made.");
                    return;
                }
                var path = $"{folder}/{name}.mat";
                var m = AssetDatabase.LoadAssetAtPath<Material>(path);
                if (m == null)
                {
                    m = new Material(found);
                    AssetDatabase.CreateAsset(m, path);
                }
                m.shader = found;
                setup?.Invoke(m);
                EditorUtility.SetDirty(m);
            }
            var lit = urp ? "Universal Render Pipeline/Lit" : "Standard";
            void Emissive(Material m)
            {
                m.EnableKeyword("_EMISSION");
                if (m.HasProperty("_EmissionColor")) m.SetColor("_EmissionColor", Color.black);
                m.globalIlluminationFlags = MaterialGlobalIlluminationFlags.None;
            }
            Make("Lit", lit, Emissive);
            Make("LitClear", lit, m => { Emissive(m); PipeLab.Runtime.Materials.MakeClear(m); });
            Make("Unlit", urp ? "Universal Render Pipeline/Unlit" : "Unlit/Color", null);
            Make("Particles", urp ? "Universal Render Pipeline/Particles/Unlit" : "Particles/Standard Unlit", null);
            AssetDatabase.SaveAssets();
        }

        private static void Copy(string from, string to)
        {
            if (!File.Exists(from))
            {
                Debug.LogWarning($"PipeLab: {from} is missing; keeping the copy already in the project.");
                return;
            }
            Directory.CreateDirectory(Path.GetDirectoryName(to));
            File.Copy(from, to, true);
        }

        /// <summary>An XRReferenceImageLibrary with the one marker, 0.15 m wide (AR Foundation, by reflection).</summary>
        private static void MakeReferenceLibrary()
        {
            var libraryType = Reflect.Find("UnityEngine.XR.ARSubsystems.XRReferenceImageLibrary");
            const string ext = "UnityEditor.XR.ARSubsystems.XRReferenceImageLibraryExtensions";
            if (libraryType == null || Reflect.Find(ext) == null) return; // no AR Foundation: phones and XREAL not set up yet
            var library = AssetDatabase.LoadAssetAtPath(LibraryAsset, libraryType);
            if (library == null)
            {
                library = ScriptableObject.CreateInstance(libraryType);
                AssetDatabase.CreateAsset(library, LibraryAsset);
            }
            var count = (int)libraryType.GetProperty("count").GetValue(library);
            if (count == 0) Reflect.CallStatic(ext, "Add", library);
            var texture = AssetDatabase.LoadAssetAtPath<Texture2D>(MarkerAsset);
            Reflect.CallStatic(ext, "SetName", library, 0, MarkerName);
            Reflect.CallStatic(ext, "SetTexture", library, 0, texture, true);
            Reflect.CallStatic(ext, "SetSpecifySize", library, 0, true);
            Reflect.CallStatic(ext, "SetSize", library, 0, new Vector2(MarkerWidthMetres, MarkerWidthMetres));
            EditorUtility.SetDirty(library);
            AssetDatabase.SaveAssets();
        }
    }
}
