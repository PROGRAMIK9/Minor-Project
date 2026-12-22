using UnityEngine;

namespace PipeLab.Runtime
{
    /// <summary>
    /// Puts the project's origin on a physical marker. The convention, printed on
    /// the marker sheet: lay the marker flat where the web's grid centre should be,
    /// with its arrow pointing to the back of the scene (the web's −Z, away from the
    /// default camera). The twin keeps level whatever the marker's tilt, follows the
    /// marker smoothly while it is seen, and stays put (world-locked) when it is not.
    /// </summary>
    public sealed class Registration : MonoBehaviour
    {
        [Tooltip("The twin root (TwinView) to move onto the marker.")]
        public Transform Twin;

        [Tooltip("1 = life size (one scene unit is one metre). Phones default to a tabletop scale.")]
        public float Scale = 1;

        [Tooltip("How quickly the twin settles on a newly seen marker pose (per second).")]
        public float Settle = 6;

        public bool Placed { get; private set; }
        public string Source { get; private set; } = "";

        private const string YawKey = "pipelab.yawOffset";
        private Vector3 _targetPosition;
        private Quaternion _targetRotation = Quaternion.identity;
        private float _yawOffset;

        private void Awake()
        {
            _yawOffset = PlayerPrefs.GetFloat(YawKey, 0);
        }

        /// <summary>
        /// A marker pose in world space. <paramref name="top"/> is the marker's
        /// arrow direction; for a marker lying flat it is horizontal already.
        /// </summary>
        public void Place(Vector3 position, Vector3 top, string source)
        {
            var forward = Vector3.ProjectOnPlane(top, Vector3.up);
            if (forward.sqrMagnitude < 1e-4f) return; // standing on its arrow: no usable heading
            // The arrow points to project −Z, which is Unity +Z in the twin's frame.
            _targetRotation = Quaternion.LookRotation(forward.normalized, Vector3.up) * Quaternion.Euler(0, _yawOffset, 0);
            _targetPosition = position;
            Source = source;
            if (!Placed)
            {
                Placed = true;
                Apply(1);
            }
        }

        /// <summary>A marker transform whose flat normal is unknown: take the most vertical axis as the normal.</summary>
        public void PlaceFromMarker(Transform marker, string source, bool arrowIsForward = true)
        {
            var axes = new[] { marker.up, marker.forward, marker.right };
            var normal = 0;
            for (var i = 1; i < axes.Length; i++)
                if (Mathf.Abs(Vector3.Dot(axes[i], Vector3.up)) > Mathf.Abs(Vector3.Dot(axes[normal], Vector3.up))) normal = i;
            // AR Foundation images: up is the normal, forward the image's top. If the device
            // reports another frame, the most vertical axis is still the normal.
            Vector3 top = normal == 0 ? (arrowIsForward ? marker.forward : marker.right)
                : normal == 1 ? marker.up
                : marker.forward;
            Place(marker.position, top, source);
        }

        /// <summary>Place without a marker: <paramref name="distance"/> metres ahead and <paramref name="drop"/> metres below the eyes.</summary>
        public void PlaceInFront(Transform viewer, float distance = 1.6f, float drop = 1.2f, string source = "in front of you")
        {
            var forward = Vector3.ProjectOnPlane(viewer.forward, Vector3.up);
            if (forward.sqrMagnitude < 1e-4f) forward = Vector3.forward;
            forward.Normalize();
            _targetPosition = viewer.position + forward * distance + Vector3.down * drop;
            // Face the viewer with the scene's front, as the web's default camera does.
            _targetRotation = Quaternion.LookRotation(forward, Vector3.up) * Quaternion.Euler(0, _yawOffset, 0);
            Source = source;
            Placed = true;
            Apply(1);
        }

        /// <summary>Correct a marker whose axes the device reports differently: a quarter turn, remembered.</summary>
        public void TurnQuarter()
        {
            _yawOffset = (_yawOffset + 90) % 360;
            PlayerPrefs.SetFloat(YawKey, _yawOffset);
            PlayerPrefs.Save();
            _targetRotation *= Quaternion.Euler(0, 90, 0);
        }

        public void SetScale(float scale)
        {
            Scale = Mathf.Clamp(scale, 0.02f, 2f);
        }

        private void LateUpdate()
        {
            if (Twin == null || !Placed) return;
            Apply(1 - Mathf.Exp(-Settle * Time.deltaTime));
        }

        private void Apply(float t)
        {
            Twin.position = Vector3.Lerp(Twin.position, _targetPosition, t);
            Twin.rotation = Quaternion.Slerp(Twin.rotation, _targetRotation, t);
            Twin.localScale = Vector3.Lerp(Twin.localScale, Vector3.one * Scale, t);
        }
    }
}
