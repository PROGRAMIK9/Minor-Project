using System.IO;
using System.Linq;
using System.Xml;
using UnityEditor;
#if UNITY_ANDROID
using UnityEditor.Android;
#endif
using UnityEngine;
using UnityEngine.Rendering;

namespace PipeLab.EditorTools
{
    /// <summary>
    /// Player settings every device build needs: plain-HTTP to the service on the
    /// LAN, the pipelab:// link that the web's QR code opens, camera access, and
    /// each platform's AR requirements.
    /// </summary>
    public static class PlayerSetup
    {
        public const string Scheme = "pipelab";

        [MenuItem("PipeLab/Configure player settings", priority = 2)]
        public static void Configure()
        {
            PlayerSettings.productName = "PipeLab XR";
            PlayerSettings.SetApplicationIdentifier(BuildTargetGroup.Android, "org.pipelab.xr");
            PlayerSettings.SetApplicationIdentifier(BuildTargetGroup.iOS, "org.pipelab.xr");
            PlayerSettings.SetApplicationIdentifier(BuildTargetGroup.WSA, "org.pipelab.xr");

            // The service runs on a laptop on the same Wi-Fi, usually over plain HTTP.
            PlayerSettings.insecureHttpOption = InsecureHttpOption.AlwaysAllowed;

            // Android (ARCore): API 24+, 64-bit IL2CPP, OpenGL ES 3 (ARCore's Vulkan support is partial).
            PlayerSettings.Android.minSdkVersion = AndroidSdkVersions.AndroidApiLevel24;
            PlayerSettings.SetScriptingBackend(BuildTargetGroup.Android, ScriptingImplementation.IL2CPP);
            PlayerSettings.Android.targetArchitectures = AndroidArchitecture.ARM64;
            PlayerSettings.SetUseDefaultGraphicsAPIs(BuildTarget.Android, false);
            PlayerSettings.SetGraphicsAPIs(BuildTarget.Android, new[] { GraphicsDeviceType.OpenGLES3 });

            // iOS (ARKit): the URL scheme makes the camera app offer "Open in PipeLab XR".
            PlayerSettings.iOS.iOSUrlSchemes = new[] { Scheme };
            PlayerSettings.iOS.cameraUsageDescription = "PipeLab XR uses the camera to place the pipe network in your room.";
            PlayerSettings.iOS.targetOSVersionString = "13.0";

            // HoloLens 2 (UWP): the camera reads the QR code; the network is a LAN service.
            PlayerSettings.WSA.SetCapability(PlayerSettings.WSACapability.WebCam, true);
            PlayerSettings.WSA.SetCapability(PlayerSettings.WSACapability.InternetClient, true);
            PlayerSettings.WSA.SetCapability(PlayerSettings.WSACapability.InternetClientServer, true);
            PlayerSettings.WSA.SetCapability(PlayerSettings.WSACapability.PrivateNetworkClientServer, true);
            PlayerSettings.WSA.SetCapability(PlayerSettings.WSACapability.SpatialPerception, true);
            PlayerSettings.WSA.protocolName = Scheme;

            // Both input back-ends: MRTK3 and XRI use the Input System; IMGUI menus work either way.
            var settings = Unsupported.GetSerializedAssetInterfaceSingleton("PlayerSettings");
            var so = new SerializedObject(settings);
            var input = so.FindProperty("activeInputHandler");
            if (input != null)
            {
                input.intValue = 2;
                so.ApplyModifiedProperties();
            }
            AssetDatabase.SaveAssets();
            Debug.Log("PipeLab: player settings configured. Enable the XR plug-ins per platform in Project Settings › XR Plug-in Management (README).");
        }
    }

#if UNITY_ANDROID
    // UnityEditor.Android exists only with Android Build Support, and the hook only
    // matters while building for Android, when UNITY_ANDROID is defined.
    /// <summary>Adds the pipelab://join intent filter to the generated Android manifest.</summary>
    public sealed class AndroidDeepLink : IPostGenerateGradleAndroidProject
    {
        public int callbackOrder => 10;

        public void OnPostGenerateGradleAndroidProject(string path)
        {
            const string android = "http://schemas.android.com/apk/res/android";
            var file = Path.Combine(path, "src", "main", "AndroidManifest.xml");
            if (!File.Exists(file)) return;
            var doc = new XmlDocument();
            doc.Load(file);
            var ns = new XmlNamespaceManager(doc.NameTable);
            ns.AddNamespace("android", android);
            var launcher = doc.SelectNodes("//activity", ns)?.Cast<XmlElement>().FirstOrDefault(a =>
                a.SelectSingleNode("intent-filter/category[@android:name='android.intent.category.LAUNCHER']", ns) != null);
            if (launcher == null || launcher.SelectSingleNode($"intent-filter/data[@android:scheme='{PlayerSetup.Scheme}']", ns) != null) return;
            var filter = doc.CreateElement("intent-filter");
            XmlElement Child(string name, string attribute, string value)
            {
                var e = doc.CreateElement(name);
                e.SetAttribute(attribute, android, value);
                filter.AppendChild(e);
                return e;
            }
            Child("action", "name", "android.intent.action.VIEW");
            Child("category", "name", "android.intent.category.DEFAULT");
            Child("category", "name", "android.intent.category.BROWSABLE");
            Child("data", "scheme", PlayerSetup.Scheme).SetAttribute("host", android, "join");
            launcher.AppendChild(filter);
            doc.Save(file);
        }
    }
#endif
}
