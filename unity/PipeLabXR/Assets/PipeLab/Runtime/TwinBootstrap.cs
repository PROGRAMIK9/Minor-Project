using System;
using System.Threading.Tasks;
using PipeLab.Core;
using UnityEngine;
using UnityEngine.Networking;

namespace PipeLab.Runtime
{
    /// <summary>
    /// Joins a PipeLab project and keeps the twin on screen in step with it.
    /// The project comes from, in order: the deep link that opened the app (the
    /// web's "Open on device" QR, scanned with the phone's camera), a link the
    /// device layer decodes itself (HoloLens reads the same QR), the last project
    /// joined on this device, or the fields set in the Inspector.
    /// </summary>
    public sealed class TwinBootstrap : MonoBehaviour
    {
        [Header("Service")]
        [Tooltip("The PipeLab API as this device reaches it, e.g. http://192.168.1.20:8000 (not localhost).")]
        public string ApiUrl = "http://192.168.1.20:8000";
        public string ProjectId = "";
        public string Token = "";

        [Header("Who this device is to everyone else")]
        public string DisplayName = "Headset";
        public string Colour = "#1D3BFF";
        [Tooltip("Shown to peers next to your name.")]
        public string Device = "Phone";

        [Header("Scene")]
        public TwinView View;

        public TwinClient Client { get; private set; }
        public string Status { get; private set; } = "Not connected";
        public Conflict LastConflict { get; private set; }

        public event Action<TwinClient> Joined;

        private const string LastJoinKey = "pipelab.lastJoin";
        private const string IdentityKey = "pipelab.clientId";
        private NativeSocketFactory _sockets;
        private JoinLink _current;
        private bool _paused;

        private void Start()
        {
            if (View == null) View = new GameObject("Twin").AddComponent<TwinView>();
            Application.deepLinkActivated += OnDeepLink;
            if (!string.IsNullOrEmpty(Application.absoluteURL) && JoinLink.TryParse(Application.absoluteURL, out var opened))
                Join(opened);
            else if (JoinLink.TryParse(PlayerPrefs.GetString(LastJoinKey, ""), out var last))
                Join(last);
            else if (!string.IsNullOrEmpty(ProjectId))
                Join(new JoinLink { Api = ApiUrl, Project = ProjectId, Token = Token });
            else
                Status = "Scan the \"Open on device\" code shown in PipeLab on the web.";
        }

        private void OnDeepLink(string url)
        {
            if (JoinLink.TryParse(url, out var link)) Join(link);
        }

        /// <summary>Join (or switch to) the project a link names.</summary>
        public async void Join(JoinLink link)
        {
            if (link.PointsAtLocalhost && !Application.isEditor)
            {
                // The web was opened on localhost, so the code names an address only that computer can use.
                Status = $"This link points at {link.Api}, which only the computer running PipeLab can reach. "
                         + "In the web editor, open On device: it shows the computer's Wi-Fi address.";
                return;
            }
            if (Client != null && _current != null && _current.Api == link.Api && _current.Project == link.Project) return;
            Client?.Dispose();
            _current = link;
            Status = $"Joining {link.Api}";
            var identity = new ClientIdentity
            {
                Id = StableId(),
                Name = DisplayName,
                Color = Colour,
                Device = Device,
            };
            _sockets = new NativeSocketFactory();
            var client = new TwinClient(link.Api, new UnityHttp(), _sockets, identity) { Token = link.Token };
            client.LiveChanged += live => Status = live ? $"Live · {client.Mirror.Name}" : "Reconnecting · changes made meanwhile will be replayed";
            client.ConflictRaised += conflict =>
            {
                LastConflict = conflict;
                Status = $"{conflict.Current?.Name ?? "That part"} was changed by {conflict.By}; theirs is kept.";
            };
            client.Error += message => Status = message;
            Client = client;
            View.Bind(client);
            try
            {
                var bundled = await BundledCatalog();
                if (Client != client) return; // another join started meanwhile
                await client.JoinAsync(link.Project, bundled);
                if (Client != client) return;
                PlayerPrefs.SetString(LastJoinKey, link.ToString());
                PlayerPrefs.Save();
                Status = $"Joined · {client.Mirror.Name}";
                Joined?.Invoke(client);
            }
            catch (Exception ex)
            {
                if (Client == client) Status = ex.Message;
            }
        }

        private void Update()
        {
            _sockets?.Dispatch();
            Client?.Tick();
        }

        private void OnApplicationPause(bool paused)
        {
            // Headsets and phones suspend often; say goodbye so peers do not see a ghost,
            // and join again (replaying what was missed) on the way back. Some platforms
            // also report an un-pause at startup, which must not start a second join.
            if (paused && !_paused && Client != null)
            {
                _paused = true;
                Client.Dispose();
            }
            else if (!paused && _paused)
            {
                _paused = false;
                var link = _current;
                Client = null;
                if (link != null) Join(link);
            }
        }

        private void OnDestroy()
        {
            Application.deepLinkActivated -= OnDeepLink;
            Client?.Dispose();
        }

        private static string StableId()
        {
            var id = PlayerPrefs.GetString(IdentityKey, "");
            if (string.IsNullOrEmpty(id))
            {
                id = Guid.NewGuid().ToString("N");
                PlayerPrefs.SetString(IdentityKey, id);
            }
            return id;
        }

        /// <summary>StreamingAssets/PipeLab/catalog.json, the copy shipped with the build (jar: on Android).</summary>
        private static async Task<Catalog> BundledCatalog()
        {
            var path = Application.streamingAssetsPath + "/PipeLab/catalog.json";
            if (!path.Contains("://")) path = "file://" + path;
            using (var request = UnityWebRequest.Get(path))
            {
                var operation = request.SendWebRequest();
                while (!operation.isDone) await Task.Yield();
                return request.result == UnityWebRequest.Result.Success ? Catalog.Parse(request.downloadHandler.text) : null;
            }
        }
    }
}
