using System;
using System.Collections.Generic;

namespace PipeLab.Core
{
    /// <summary>
    /// What the web's "Open on device" QR code holds:
    /// pipelab://join?api=http%3A%2F%2F192.168.1.20%3A8000&amp;project=&lt;id&gt;[&amp;token=...]
    /// A phone's camera app opens it as a deep link; HoloLens 2 reads the same
    /// QR code as its registration marker and decodes the text itself.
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
            // A plain web link to the editor also works: https://host/?project=<id>&api=<url>
            if (!ours && !(uri.Scheme.StartsWith("http") && query.ContainsKey("project"))) return false;
            if (!query.TryGetValue("project", out var project) || string.IsNullOrEmpty(project)) return false;
            if (!query.TryGetValue("api", out var api) || !Uri.TryCreate(api, UriKind.Absolute, out var apiUri)
                || (apiUri.Scheme != "http" && apiUri.Scheme != "https")) return false;
            query.TryGetValue("token", out var token);
            link = new JoinLink { Api = api.TrimEnd('/'), Project = project, Token = token };
            return true;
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
