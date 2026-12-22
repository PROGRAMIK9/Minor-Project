using System.Collections.Generic;
using PipeLab.Core;
using PipeLab.Runtime;
using UnityEngine;
using UnityEngine.XR.Interaction.Toolkit;

namespace PipeLab.XR
{
    /// <summary>
    /// Makes the twin and the menu work with any XR Interaction Toolkit interactor:
    /// MRTK3 hand rays and pinch on HoloLens 2, the controller ray on XREAL.
    /// A short select on a part is a tap (select it; a valve or tap toggles);
    /// selecting and moving it drags it, and letting go saves the new place through
    /// the service, revision-checked, so every other client sees it move.
    /// </summary>
    public sealed class XrPartInteraction : MonoBehaviour
    {
        public TwinBootstrap Twin;
        public TwinActions Actions;
        public WorldPanel Panel;

        [Tooltip("A select shorter and smaller than this is a tap, not a move.")]
        public float TapSeconds = 0.45f, TapDistance = 0.03f;

        private readonly HashSet<PartView> _wired = new HashSet<PartView>();
        private readonly HashSet<WorldButton> _buttons = new HashSet<WorldButton>();

        private void Update()
        {
            if (Twin == null || Twin.View == null) return;
            foreach (var part in Twin.View.Parts.Values)
                if (part != null && _wired.Add(part)) Wire(part);
            _wired.RemoveWhere(p => p == null);
            if (Panel != null)
                foreach (var button in Panel.Buttons)
                    if (button != null && _buttons.Add(button)) Wire(button);
        }

        private void Wire(PartView part)
        {
            var body = part.gameObject.AddComponent<Rigidbody>();
            body.isKinematic = true;
            body.useGravity = false;
            var grab = part.gameObject.AddComponent<XRGrabInteractable>();
            grab.movementType = XRBaseInteractable.MovementType.Instantaneous;
            grab.trackRotation = false;   // parts move; they turn in the web editor
            grab.throwOnDetach = false;
            grab.useDynamicAttach = true; // hold it where the ray hit, not by its centre
            grab.retainTransformParent = true;

            Vector3 startLocal = default;
            float startTime = 0;
            grab.selectEntered.AddListener(_ =>
            {
                part.Held = true;
                startLocal = part.transform.localPosition;
                startTime = Time.time;
            });
            grab.selectExited.AddListener(args =>
            {
                part.Held = false;
                var local = part.transform.localPosition;
                // The twin may be scaled (tabletop); localPosition is already in project units.
                var moved = (local - startLocal).magnitude;
                if (args.isCanceled || (Time.time - startTime < TapSeconds && moved < TapDistance))
                {
                    part.transform.localPosition = startLocal;
                    if (!args.isCanceled) Actions.Activate(part);
                    return;
                }
                Actions.Move(part.Id, TwinMath.FromUnity(local.x, local.y, local.z));
            });
        }

        private void Wire(WorldButton button)
        {
            var simple = button.gameObject.AddComponent<XRSimpleInteractable>();
            simple.selectEntered.AddListener(_ => button.Press());
        }
    }
}
