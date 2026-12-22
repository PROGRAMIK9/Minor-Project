using System.Collections.Generic;
using System.IO;
using System.Linq;
using PipeLab.Runtime;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace PipeLab.EditorTools
{
    /// <summary>
    /// PipeLab › Create scenes: one scene per device, wired the same way, so no
    /// scene is hand-edited YAML. Re-running replaces them.
    /// </summary>
    public static class SceneBuilder
    {
        private const string Folder = "Assets/PipeLab/Scenes";

        [MenuItem("PipeLab/Create scenes", priority = 3)]
        public static void CreateAll()
        {
            SharedFiles.Sync();
            Directory.CreateDirectory(Folder);
            var scenes = new List<string>
            {
                Build("Phone", Phone),
                Build("HoloLens", HoloLens),
                Build("Xreal", Xreal),
                Build("Preview", Preview),
            };
            EditorBuildSettings.scenes = scenes.Select(p => new EditorBuildSettingsScene(p, true)).ToArray();
            Debug.Log("PipeLab: scenes created in " + Folder + ". Build settings list Phone first; pick the one for your device.");
        }

        private static string Build(string name, System.Action<Rig> fill)
        {
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            var light = new GameObject("Light").AddComponent<Light>();
            light.type = LightType.Directional;
            light.intensity = 1.1f;
            light.transform.rotation = Quaternion.Euler(50, -30, 0);
            var rig = Rig.Create(name);
            fill(rig);
            var path = $"{Folder}/{name}.unity";
            EditorSceneManager.SaveScene(scene, path);
            return path;
        }

        /// <summary>The device-independent part of every scene.</summary>
        private sealed class Rig
        {
            public GameObject Root;
            public TwinBootstrap Bootstrap;
            public TwinActions Actions;
            public Registration Registration;
            public TwinView View;

            public static Rig Create(string device)
            {
                var root = new GameObject("PipeLab");
                var twin = new GameObject("Twin");
                var rig = new Rig
                {
                    Root = root,
                    Bootstrap = root.AddComponent<TwinBootstrap>(),
                    Actions = root.AddComponent<TwinActions>(),
                    Registration = root.AddComponent<Registration>(),
                    View = twin.AddComponent<TwinView>(),
                };
                rig.Bootstrap.View = rig.View;
                rig.Bootstrap.Device = device switch
                {
                    "HoloLens" => "HoloLens 2",
                    "Xreal" => "XREAL One Pro",
                    "Preview" => "Unity editor",
                    _ => "Phone",
                };
                rig.Bootstrap.DisplayName = rig.Bootstrap.Device;
                rig.Actions.Twin = rig.Bootstrap;
                rig.Registration.Twin = twin.transform;
                return rig;
            }

            public WorldPanel Menu()
            {
                var go = new GameObject("PipeLab menu");
                var panel = go.AddComponent<WorldPanel>();
                panel.Twin = Bootstrap;
                panel.Actions = Actions;
                panel.Registration = Registration;
                Reflect.Add(go, "PipeLab.XR.FollowView");
                return panel;
            }
        }

        private static GameObject Origin(params string[] menuItems)
        {
            foreach (var item in menuItems)
            {
                if (!EditorApplication.ExecuteMenuItem(item)) continue;
                var type = Reflect.Find("Unity.XR.CoreUtils.XROrigin");
                var origin = type == null ? null : Object.FindObjectOfType(type) as Component;
                if (origin != null) return origin.gameObject;
            }
            Debug.LogWarning($"PipeLab: could not create an XR Origin ({string.Join(", ", menuItems)}); add one and move the managers onto it.");
            var fallback = new GameObject("XR Origin (add one)");
            var cam = new GameObject("Main Camera") { tag = "MainCamera" };
            cam.AddComponent<Camera>();
            cam.transform.SetParent(fallback.transform, false);
            return fallback;
        }

        private static void Session()
        {
            if (!EditorApplication.ExecuteMenuItem("GameObject/XR/AR Session"))
                Reflect.Add(new GameObject("AR Session"), "UnityEngine.XR.ARFoundation.ARSession");
        }

        private static void ImageTracking(GameObject origin, Rig rig)
        {
            var images = Reflect.Add(origin, "UnityEngine.XR.ARFoundation.ARTrackedImageManager");
            var libraryType = Reflect.Find("UnityEngine.XR.ARSubsystems.XRReferenceImageLibrary");
            if (images != null && libraryType != null)
            {
                Reflect.Set(images, "referenceLibrary", AssetDatabase.LoadAssetAtPath(SharedFiles.LibraryAsset, libraryType));
                Reflect.Set(images, "requestedMaxNumberOfMovingImages", 1);
            }
            var marker = Reflect.Add(origin, "PipeLab.AR.ImageMarkerRegistration");
            Reflect.Set(marker, "Registration", rig.Registration);
        }

        // ------------------------------------------------------------- devices

        private static void Phone(Rig rig)
        {
            Session();
            var origin = Origin("GameObject/XR/XR Origin (Mobile AR)", "GameObject/XR/XR Origin (AR)");
            Reflect.Add(origin, "UnityEngine.XR.ARFoundation.ARPlaneManager");
            var raycasts = Reflect.Add(origin, "UnityEngine.XR.ARFoundation.ARRaycastManager");
            ImageTracking(origin, rig);
            rig.Registration.Scale = 0.1f; // tabletop; pinch to change
            var hud = rig.Root.AddComponent<ScreenHud>();
            hud.Twin = rig.Bootstrap;
            hud.Actions = rig.Actions;
            var input = Reflect.Add(rig.Root, "PipeLab.Phone.PhoneInput");
            Reflect.Set(input, "Twin", rig.Bootstrap);
            Reflect.Set(input, "Actions", rig.Actions);
            Reflect.Set(input, "Registration", rig.Registration);
            Reflect.Set(input, "Hud", hud);
            Reflect.Set(input, "Raycasts", raycasts);
        }

        private static void HoloLens(Rig rig)
        {
            Session();
            GameObject origin = null;
            var guid = AssetDatabase.FindAssets("MRTK XR Rig t:Prefab").FirstOrDefault();
            if (guid != null)
            {
                var prefab = AssetDatabase.LoadAssetAtPath<GameObject>(AssetDatabase.GUIDToAssetPath(guid));
                var instance = (GameObject)PrefabUtility.InstantiatePrefab(prefab);
                var type = Reflect.Find("Unity.XR.CoreUtils.XROrigin");
                origin = type == null ? instance : (instance.GetComponentInChildren(type) as Component)?.gameObject ?? instance;
            }
            else
            {
                Debug.LogWarning("PipeLab: MRTK3 (MRTK XR Rig) not found; using a plain XR Origin. Install MRTK3 for hand rays (README).");
                origin = Origin("GameObject/XR/XR Origin (VR)", "GameObject/XR/XR Origin (XR Rig)");
            }
            var markers = Reflect.Add(origin, "Microsoft.MixedReality.OpenXR.ARMarkerManager");
            if (markers != null)
            {
                var qr = Reflect.Add(origin, "PipeLab.HoloLens.HoloLensMarkers");
                Reflect.Set(qr, "Twin", rig.Bootstrap);
                Reflect.Set(qr, "Registration", rig.Registration);
            }
            XrCommon(rig);
        }

        private static void Xreal(Rig rig)
        {
            Session();
            // XREAL SDK 3 drives a standard XR Origin through XR Plug-in Management.
            var origin = Origin("GameObject/XR/XR Origin (VR)", "GameObject/XR/XR Origin (XR Rig)", "GameObject/XR/XR Origin (Mobile AR)");
            ImageTracking(origin, rig);
            var startup = Reflect.Add(rig.Root, "PipeLab.Xreal.XrealStartup");
            Reflect.Set(startup, "Registration", rig.Registration);
            XrCommon(rig);
        }

        private static void XrCommon(Rig rig)
        {
            var panel = rig.Menu();
            var xr = Reflect.Add(rig.Root, "PipeLab.XR.XrPartInteraction");
            Reflect.Set(xr, "Twin", rig.Bootstrap);
            Reflect.Set(xr, "Actions", rig.Actions);
            Reflect.Set(xr, "Panel", panel);
        }

        /// <summary>Play mode on the desktop: watch and drive the shared project without a device.</summary>
        private static void Preview(Rig rig)
        {
            var cam = new GameObject("Main Camera") { tag = "MainCamera" }.AddComponent<Camera>();
            // The web's default view looks from +Z; project +Z is Unity −Z.
            cam.transform.position = new Vector3(0, 4.2f, -7.5f);
            cam.transform.LookAt(new Vector3(0, 0.4f, 0));
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = new Color(0.09f, 0.1f, 0.11f);
            var hud = rig.Root.AddComponent<ScreenHud>();
            hud.Twin = rig.Bootstrap;
            hud.Actions = rig.Actions;
            var input = Reflect.Add(rig.Root, "PipeLab.Phone.PhoneInput"); // mouse picking works without AR
            Reflect.Set(input, "Twin", rig.Bootstrap);
            Reflect.Set(input, "Actions", rig.Actions);
            Reflect.Set(input, "Hud", hud);
            rig.Bootstrap.ApiUrl = "http://localhost:8000";
        }
    }
}
