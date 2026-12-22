using System;
using System.Collections.Generic;
using PipeLab.Core;
using UnityEngine;

namespace PipeLab.Runtime
{
    /// <summary>A pressable button in the world. Device layers call Press() when a hand, ray or controller selects it.</summary>
    public sealed class WorldButton : MonoBehaviour
    {
        public Action OnPress;
        public TextMesh Caption;

        public void Press() => OnPress?.Invoke();
    }

    /// <summary>
    /// The headset menu: status, the diagnosis, and the actions every device shares.
    /// Built from primitives so it needs no prefab; HoloLens wraps each button in an
    /// MRTK interactable, XREAL presses it with the controller ray.
    /// </summary>
    public sealed class WorldPanel : MonoBehaviour
    {
        public TwinBootstrap Twin;
        public TwinActions Actions;
        public Registration Registration;

        private TextMesh _status, _detail;
        private WorldButton _run, _view, _fluid;
        public readonly List<WorldButton> Buttons = new List<WorldButton>();

        public static WorldPanel Create(Transform parent, TwinBootstrap twin, TwinActions actions, Registration registration = null)
        {
            var go = new GameObject("PipeLab menu");
            go.transform.SetParent(parent, false);
            var panel = go.AddComponent<WorldPanel>();
            panel.Twin = twin;
            panel.Actions = actions;
            panel.Registration = registration;
            return panel;
        }

        // Built at run time (not saved in the scene), after the fields are set.
        private void Start()
        {
            if (Buttons.Count == 0) Build();
        }

        private void Build()
        {
            var back = GameObject.CreatePrimitive(PrimitiveType.Cube);
            back.name = "Backing";
            Destroy(back.GetComponent<Collider>());
            back.transform.SetParent(transform, false);
            back.transform.localScale = new Vector3(0.36f, 0.3f, 0.005f);
            back.transform.localPosition = new Vector3(0, -0.045f, 0.004f);
            back.GetComponent<Renderer>().sharedMaterial = Materials.Default.Unlit(new Color(0.06f, 0.07f, 0.08f));

            _status = Text("Status", new Vector3(-0.17f, 0.09f, 0), 0.0045f, TextAnchor.UpperLeft);
            _detail = Text("Detail", new Vector3(-0.17f, 0.06f, 0), 0.0035f, TextAnchor.UpperLeft);
            _run = Button("Start", new Vector3(-0.12f, -0.06f, 0), () => Actions.ToggleRunning());
            _view = Button("View", new Vector3(0, -0.06f, 0), () => Actions.NextView());
            _fluid = Button("Fluid", new Vector3(0.12f, -0.06f, 0), () => Actions.NextFluid());
            Button("−5 psi", new Vector3(-0.06f, -0.11f, 0), () => Actions.ChangePressure(-5));
            Button("+5 psi", new Vector3(0.06f, -0.11f, 0), () => Actions.ChangePressure(5));
            if (Registration != null)
            {
                // The marker's arrow decides the heading; if a device reports its axes
                // differently, a quarter turn fixes it and is remembered on this device.
                Button("Turn 90°", new Vector3(-0.06f, -0.16f, 0), () => Registration.TurnQuarter());
                Button("Place here", new Vector3(0.06f, -0.16f, 0), () =>
                {
                    var head = Camera.main != null ? Camera.main.transform : null;
                    if (head != null) Registration.PlaceInFront(head);
                });
            }
        }

        private TextMesh Text(string name, Vector3 at, float size, TextAnchor anchor)
        {
            var go = new GameObject(name);
            go.transform.SetParent(transform, false);
            go.transform.localPosition = at;
            var t = go.AddComponent<TextMesh>();
            t.anchor = anchor;
            t.characterSize = size;
            t.fontSize = 64;
            t.color = Color.white;
            return t;
        }

        private WorldButton Button(string caption, Vector3 at, Action press)
        {
            var go = GameObject.CreatePrimitive(PrimitiveType.Cube);
            go.name = $"Button {caption}";
            go.transform.SetParent(transform, false);
            go.transform.localPosition = at;
            go.transform.localScale = new Vector3(0.1f, 0.035f, 0.012f);
            go.GetComponent<Renderer>().sharedMaterial = Materials.Default.Unlit(new Color(0.11f, 0.23f, 1f));
            var button = go.AddComponent<WorldButton>();
            button.OnPress = press;
            var label = new GameObject("Caption");
            label.transform.SetParent(transform, false);
            label.transform.localPosition = at + new Vector3(0, 0, -0.008f);
            var t = label.AddComponent<TextMesh>();
            t.text = caption;
            t.anchor = TextAnchor.MiddleCenter;
            t.characterSize = 0.004f;
            t.fontSize = 64;
            t.color = Color.white;
            button.Caption = t;
            Buttons.Add(button);
            return button;
        }

        private void Update()
        {
            if (Twin == null || _status == null) return;
            var client = Twin.Client;
            var view = Twin.View;
            _status.text = Wrap(Twin.Status, 46);
            if (client == null)
            {
                _detail.text = "";
                return;
            }
            var fluid = client.Mirror.FluidName;
            var peers = client.Peers.Count;
            var diagnosis = view != null && view.Running ? client.Mirror.LastResult?.Diagnostic?.Message ?? "" : "Press Start to solve.";
            _detail.text = $"{fluid} at {client.Mirror.SourcePressure:0} psi · {client.Mirror.Components.Count} parts · "
                           + $"{peers} other{(peers == 1 ? "" : "s")} online\n{Wrap(diagnosis, 58)}";
            _run.Caption.text = view != null && view.Running ? "Stop" : "Start";
            _view.Caption.text = view != null ? view.View.ToString() : "View";
            _fluid.Caption.text = fluid.Length > 11 ? fluid.Substring(0, 11) : fluid;
        }

        private static string Wrap(string text, int width)
        {
            if (string.IsNullOrEmpty(text)) return "";
            var words = text.Split(' ');
            var lines = new List<string>();
            var line = "";
            foreach (var w in words)
            {
                if (line.Length + w.Length + 1 > width && line.Length > 0)
                {
                    lines.Add(line);
                    line = w;
                }
                else line = line.Length == 0 ? w : line + " " + w;
            }
            if (line.Length > 0) lines.Add(line);
            return string.Join("\n", lines);
        }
    }
}
