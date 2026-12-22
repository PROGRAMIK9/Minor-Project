using System;
using System.Collections.Generic;

namespace PipeLab.Core
{
    /// <summary>
    /// A link to a project, in any of the forms PipeLab hands out:
    /// <list type="bullet">
    /// <item>http://192.168.1.20:8000/join?project=&lt;id&gt;, what the web's "On device" QR code
    /// holds: a phone camera opens it (the service's page hands over to the app) and
    /// HoloLens 2 decodes it straight from the code. The service is the URL's own origin.</item>
    /// <item>pipelab://join?api=http%3A%2F%2F192.168.1.20%3A8000&amp;project=&lt;id&gt;, the deep link.</item>
    /// <item>https://editor/?project=&lt;id&gt;&amp;api=&lt;url&gt;, a web editor link.</item>
    /// </list>
    /// </summary>
    public sealed class JoinLink
    {
        public const string Scheme = "pipelab";

        public string Api;
        public string Project;
        public string Token;

        public static bool TryParse(string text, out JoinLink link)
        {
            link = null;
            if (string.IsNullOrWhiteSpace(text)) return false;
            if (!Uri.TryCreate(text.Trim(), UriKind.Absolute, out var uri)) return false;
            bool ours = uri.Scheme == Scheme && (uri.Host == "join" || uri.AbsolutePath.TrimStart('/') == "join");
            var query = ParseQuery(uri.Query);
            bool web = uri.Scheme == "http" || uri.Scheme == "https";
            if (web && !query.ContainsKey("api") && uri.AbsolutePath.TrimEnd('/').EndsWith("/join"))
            {
                // The service's own join page: its origin (and any path prefix) is the API.
                var path = uri.AbsolutePath.TrimEnd('/');
                query["api"] = uri.GetLeftPart(UriPartial.Authority) + path.Substring(0, path.Length - "/join".Length);
            }
            // A plain web link to the editor also works: https://host/?project=<id>&api=<url>
            if (!ours && !(uri.Scheme.StartsWith("http") && query.ContainsKey("project"))) return false;
            if (!query.TryGetValue("project", out var project) || string.IsNullOrEmpty(project)) return false;
            if (!query.TryGetValue("api", out var api) || !Uri.TryCreate(api, UriKind.Absolute, out var apiUri)
                || (apiUri.Scheme != "http" && apiUri.Scheme != "https")) return false;
            query.TryGetValue("token", out var token);
            link = new JoinLink { Api = api.TrimEnd('/'), Project = project, Token = token };
            return true;
        }

        /// <summary>A service address only this computer can use (localhost); a phone or headset can't.</summary>
        public bool PointsAtLocalhost
        {
            get
            {
                if (!Uri.TryCreate(Api, UriKind.Absolute, out var u)) return true;
                var h = u.Host.Trim('[', ']');
                return u.IsLoopback || h == "localhost" || h == "0.0.0.0" || h.StartsWith("127.") || h == "::1";
            }
        }

        public override string ToString()
        {
            var s = $"{Scheme}://join?api={Uri.EscapeDataString(Api)}&project={Uri.EscapeDataString(Project)}";
            return string.IsNullOrEmpty(Token) ? s : s + $"&token={Uri.EscapeDataString(Token)}";
        }

        private static Dictionary<string, string> ParseQuery(string query)
        {
            var result = new Dictionary<string, string>();
            foreach (var pair in query.TrimStart('?').Split(new[] { '&' }, StringSplitOptions.RemoveEmptyEntries))
            {
                var i = pair.IndexOf('=');
                var key = Uri.UnescapeDataString(i < 0 ? pair : pair.Substring(0, i));
                var value = i < 0 ? "" : Uri.UnescapeDataString(pair.Substring(i + 1).Replace('+', ' '));
                result[key] = value;
            }
            return result;
        }
    }
}
