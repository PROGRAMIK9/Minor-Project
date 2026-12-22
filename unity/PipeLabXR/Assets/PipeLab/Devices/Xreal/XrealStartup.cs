using PipeLab.Runtime;
using UnityEngine;

namespace PipeLab.Xreal
{
    /// <summary>
    /// XREAL One Pro: with XREAL Eye the glasses track 6DoF and see the printed
    /// marker (ImageMarkerRegistration). Without it they track rotation only, so
    /// after a short wait the twin is shown as a tabletop model floating ahead,
    /// which still reads correctly while you turn your head.
    /// </summary>
    public sealed class XrealStartup : MonoBehaviour
    {
        public Registration Registration;

        [Tooltip("Seconds to look for the printed marker before floating the twin ahead.")]
        public float MarkerWait = 6;

        [Tooltip("Scale of the floating model; 0.25 makes a typical network table-sized.")]
        public float FloatingScale = 0.25f;

        private float _since;

        private void Update()
        {
            if (Registration == null || Registration.Placed) return;
            _since += Time.deltaTime;
            var cam = Camera.main;
            if (_since < MarkerWait || cam == null) return;
            Registration.SetScale(FloatingScale);
            Registration.PlaceInFront(cam.transform, 1.1f, 0.35f, "floating ahead (no marker seen)");
        }
    }
}
