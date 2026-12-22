using UnityEngine;

namespace PipeLab.XR
{
    /// <summary>
    /// Keeps the menu in reach without stuck to the face: it waits where it is
    /// until it drifts out of view, then glides back in front, a little low.
    /// </summary>
    public sealed class FollowView : MonoBehaviour
    {
        public float Distance = 0.55f, Drop = 0.18f, MaxAngle = 32, Speed = 4;

        private Vector3 _target;
        private bool _started;

        private void LateUpdate()
        {
            var cam = Camera.main;
            if (cam == null) return;
            var head = cam.transform;
            var forward = Vector3.ProjectOnPlane(head.forward, Vector3.up).normalized;
            if (forward.sqrMagnitude < 1e-4f) forward = head.forward;
            var wanted = head.position + forward * Distance + Vector3.down * Drop;
            var toPanel = transform.position - head.position;
            if (!_started || Vector3.Angle(toPanel, head.forward) > MaxAngle || toPanel.magnitude > Distance * 2)
            {
                _target = wanted;
                if (!_started) transform.position = wanted;
                _started = true;
            }
            transform.position = Vector3.Lerp(transform.position, _target, 1 - Mathf.Exp(-Speed * Time.deltaTime));
            // TextMesh reads correctly when its +Z points away from the viewer.
            transform.rotation = Quaternion.LookRotation(transform.position - head.position, Vector3.up);
        }
    }
}
