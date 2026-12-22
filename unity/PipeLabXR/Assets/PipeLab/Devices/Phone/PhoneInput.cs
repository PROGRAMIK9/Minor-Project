using System.Collections.Generic;
using PipeLab.Runtime;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.EnhancedTouch;
using UnityEngine.XR.ARFoundation;
using UnityEngine.XR.ARSubsystems;
using Touch = UnityEngine.InputSystem.EnhancedTouch.Touch;

namespace PipeLab.Phone
{
    /// <summary>
    /// Phone AR input. Tap a part to select it (a valve or tap also opens or shuts);
    /// tap a floor or table to stand the model there when no marker is in view;
    /// pinch to scale it. Works with the mouse in the editor.
    /// </summary>
    public sealed class PhoneInput : MonoBehaviour
    {
        public TwinBootstrap Twin;
        public TwinActions Actions;
        public Registration Registration;
        public ScreenHud Hud;
        public ARRaycastManager Raycasts;

        private const float TapSeconds = 0.35f, TapPixels = 24;
        private static readonly List<ARRaycastHit> Hits = new List<ARRaycastHit>();
        private float _pinchStartDistance, _pinchStartScale;

        private void OnEnable() => EnhancedTouchSupport.Enable();
        private void OnDisable() => EnhancedTouchSupport.Disable();

        private void Update()
        {
            var touches = Touch.activeTouches;
            if (touches.Count >= 2)
            {
                Pinch(touches[0], touches[1]);
                return;
            }
            _pinchStartDistance = 0;
            if (touches.Count == 1)
            {
                var t = touches[0];
                if (t.phase == UnityEngine.InputSystem.TouchPhase.Ended
                    && t.time - t.startTime < TapSeconds
                    && (t.screenPosition - t.startScreenPosition).magnitude < TapPixels)
                    Tap(t.screenPosition);
                return;
            }
            var mouse = Mouse.current;
            if (mouse != null && mouse.leftButton.wasReleasedThisFrame) Tap(mouse.position.ReadValue());
            if (mouse != null && Mathf.Abs(mouse.scroll.ReadValue().y) > 0.01f && Registration != null)
                Registration.SetScale(Registration.Scale * (mouse.scroll.ReadValue().y > 0 ? 1.1f : 1 / 1.1f));
        }

        private void Tap(Vector2 screen)
        {
            if (Hud != null && Hud.Covers(screen)) return;
            var cam = Camera.main;
            if (cam == null || Twin == null) return;
            var part = Twin.View.Hit(cam.ScreenPointToRay(screen));
            if (part != null)
            {
                Actions.Activate(part);
                return;
            }
            // Nothing hit: stand the model on a detected surface, its back facing away from you.
            if (Raycasts != null && Raycasts.Raycast(screen, Hits, TrackableType.PlaneWithinPolygon) && Registration != null
                && Registration.Source != "printed marker")
            {
                Registration.Place(Hits[0].pose.position, cam.transform.forward, "tapped surface");
                return;
            }
            var selected = Twin.Client?.Selected;
            if (selected != null) Actions.Select(selected); // tapping empty space clears the selection
        }

        private void Pinch(Touch a, Touch b)
        {
            if (Registration == null) return;
            var distance = (a.screenPosition - b.screenPosition).magnitude;
            if (_pinchStartDistance <= 0)
            {
                _pinchStartDistance = Mathf.Max(1, distance);
                _pinchStartScale = Registration.Scale;
                return;
            }
            Registration.SetScale(_pinchStartScale * distance / _pinchStartDistance);
        }
    }
}
