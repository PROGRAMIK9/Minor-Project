using PipeLab.Runtime;
using UnityEngine;
using UnityEngine.XR.ARFoundation;
using UnityEngine.XR.ARSubsystems;

namespace PipeLab.AR
{
    /// <summary>
    /// Registers the twin on the printed PipeLab marker with AR Foundation image
    /// tracking (ARCore on Android, ARKit on iOS, XREAL Eye on XREAL One Pro).
    /// The reference image library holds one image, "PipeLab marker", 0.15 m wide,
    /// created by PipeLab › Sync shared files.
    /// </summary>
    [RequireComponent(typeof(ARTrackedImageManager))]
    public sealed class ImageMarkerRegistration : MonoBehaviour
    {
        public const string MarkerName = "PipeLab marker";

        public Registration Registration;

        [Tooltip("Keep following the marker after the first sighting (off: place once, then world-lock).")]
        public bool Follow = true;

        private ARTrackedImageManager _images;

        private void Awake() => _images = GetComponent<ARTrackedImageManager>();
        private void OnEnable() => _images.trackedImagesChanged += OnChanged;
        private void OnDisable() => _images.trackedImagesChanged -= OnChanged;

        private void OnChanged(ARTrackedImagesChangedEventArgs args)
        {
            foreach (var image in args.added) Use(image);
            foreach (var image in args.updated) Use(image);
        }

        private void Use(ARTrackedImage image)
        {
            if (Registration == null || image.referenceImage.name != MarkerName) return;
            // Limited means the pose is a guess from the last sighting: do not move the twin on it.
            if (image.trackingState != TrackingState.Tracking) return;
            if (Registration.Placed && !Follow) return;
            // AR Foundation: the image's up is its normal and its forward is the image's top edge.
            Registration.Place(image.transform.position, image.transform.forward, "printed marker");
        }
    }
}
