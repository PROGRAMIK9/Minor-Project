using PipeLab.Core;
using UnityEngine;

namespace PipeLab.Runtime
{
    /// <summary>
    /// The phone and editor overlay: status, the selected part, the diagnosis,
    /// and the shared actions as thumb-sized buttons along the bottom.
    /// </summary>
    public sealed class ScreenHud : MonoBehaviour
    {
        public TwinBootstrap Twin;
        public TwinActions Actions;

        private GUIStyle _text, _button, _box;
        private string _manualLink = "";
        private Rect _top, _bottom;

        /// <summary>Whether a screen point (Input System: origin bottom-left) is on the overlay, so a tap there is not a tap on the twin.</summary>
        public bool Covers(Vector2 screenPoint)
        {
            var gui = new Vector2(screenPoint.x, Screen.height - screenPoint.y);
            return _top.Contains(gui) || _bottom.Contains(gui);
        }

        private void Styles()
        {
            if (_text != null) return;
            var scale = Mathf.Max(1, Screen.dpi / 160f);
            _text = new GUIStyle(GUI.skin.label) { fontSize = (int)(14 * scale), wordWrap = true, normal = { textColor = Color.white } };
            _button = new GUIStyle(GUI.skin.button) { fontSize = (int)(15 * scale), fontStyle = FontStyle.Bold };
            _box = new GUIStyle(GUI.skin.box) { normal = { background = Texture2D.whiteTexture } };
        }

        private void OnGUI()
        {
            if (Twin == null) return;
            Styles();
            var safe = Screen.safeArea;
            float pad = 12, w = safe.width - pad * 2;
            var old = GUI.color;
            GUI.color = new Color(0.06f, 0.07f, 0.08f, 0.82f);
            _top = new Rect(safe.x + pad, Screen.height - safe.yMax + pad, w, _text.fontSize * 5.2f);
            _bottom = Rect.zero;
            GUI.Box(_top, GUIContent.none, _box);
            GUI.color = old;

            var client = Twin.Client;
            var top = Screen.height - safe.yMax + pad * 1.6f;
            GUI.Label(new Rect(safe.x + pad * 2, top, w - pad * 2, _text.fontSize * 1.6f), Twin.Status, _text);
            if (client != null)
            {
                var selected = client.Mirror.Component(client.Selected);
                var result = selected == null ? null : client.Mirror.LastResult?.Components.Find(c => c.Id == selected.Id);
                var line = $"{client.Mirror.FluidName} at {client.Mirror.SourcePressure:0} psi · {client.Peers.Count} others online";
                if (selected != null)
                    line += $"\n{selected.Name}" + (result != null && Twin.View.Running ? $": {result.Pressure:0.0} psi, {result.Flow:0.0} L/min, {result.Status}" : "");
                else if (Twin.View.Running && client.Mirror.LastResult?.Diagnostic != null)
                    line += $"\n{client.Mirror.LastResult.Diagnostic.Message}";
                GUI.Label(new Rect(safe.x + pad * 2, top + _text.fontSize * 1.5f, w - pad * 2, _text.fontSize * 3.6f), line, _text);
            }
            else
            {
                // No project yet: let someone paste the link if their camera app cannot open it.
                var y = top + _text.fontSize * 1.8f;
                _manualLink = GUI.TextField(new Rect(safe.x + pad * 2, y, w * 0.7f, _text.fontSize * 2), _manualLink);
                if (GUI.Button(new Rect(safe.x + pad * 3 + w * 0.7f, y, w * 0.25f, _text.fontSize * 2), "Join", _button)
                    && JoinLink.TryParse(_manualLink, out var link)) Twin.Join(link);
                return;
            }

            var h = _button.fontSize * 3f;
            var bottom = Screen.height - (Screen.height - safe.yMax) - h - pad;
            string[] labels = { Twin.View.Running ? "Stop" : "Start", Twin.View.View.ToString(), "−5 psi", "+5 psi", "Fluid" };
            var bw = (w - pad * (labels.Length - 1)) / labels.Length;
            _bottom = new Rect(safe.x + pad, bottom, w, h);
            for (var i = 0; i < labels.Length; i++)
            {
                if (!GUI.Button(new Rect(safe.x + pad + i * (bw + pad), bottom, bw, h), labels[i], _button)) continue;
                switch (i)
                {
                    case 0: Actions.ToggleRunning(); break;
                    case 1: Actions.NextView(); break;
                    case 2: Actions.ChangePressure(-5); break;
                    case 3: Actions.ChangePressure(5); break;
                    case 4: Actions.NextFluid(); break;
                }
            }
        }
    }
}
