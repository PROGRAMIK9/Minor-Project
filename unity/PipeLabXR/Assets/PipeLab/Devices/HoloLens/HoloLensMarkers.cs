using Microsoft.MixedReality.OpenXR;
using PipeLab.Core;
using PipeLab.Runtime;
using UnityEngine;
using UnityEngine.XR.ARSubsystems;

namespace PipeLab.HoloLens
{
    /// <summary>
    /// HoloLens 2 reads the "Open on device" QR code from the web: its text joins
    /// the project and its pose anchors the twin, so looking at the printed card
    /// is the whole set-up. Needs the Mixed Reality OpenXR Plugin (ARMarkerManager)
    /// and the WebCam capability (PipeLab › Configure player settings sets it).
    /// </summary>
    [RequireComponent(typeof(ARMarkerManager))]
    public sealed class HoloLensMarkers : MonoBehaviour
    {
        public TwinBootstrap Twin;
        public Registration Registration;

        [Tooltip("Keep following the code after the first sighting (off: place once, then world-lock).")]
        public bool Follow = true;

        private ARMarkerManager _markers;

        private void Awake()
        {
            _markers = GetComponent<ARMarkerManager>();
            // Pose at the code's geometric centre, the point the sheet marks as the origin.
            _markers.defaultTransformMode = TransformMode.Center;
        }

        private void OnEnable() => _markers.markersChanged += OnChanged;
        private void OnDisable() => _markers.markersChanged -= OnChanged;

        private void OnChanged(ARMarkersChangedEventArgs args)
        {
            foreach (var marker in args.added) Use(marker);
            foreach (var marker in args.updated) Use(marker);
        }

        private void Use(ARMarker marker)
        {
            var text = marker.GetDecodedString();
            // Codes that are not PipeLab links (a poster across the room) are ignored.
            if (!JoinLink.TryParse(text, out var link)) return;
            if (Twin != null) Twin.Join(link); // no-op when already in this project
            if (Registration == null || marker.trackingState != TrackingState.Tracking) return;
            if (Registration.Placed && !Follow && Registration.Source == "QR code") return;
            // The plugin does not document the code's local axes: take its most vertical
            // axis as the normal. "Turn 90°" on the menu corrects the heading if needed.
            Registration.PlaceFromMarker(marker.transform, "QR code");
        }
    }
}
