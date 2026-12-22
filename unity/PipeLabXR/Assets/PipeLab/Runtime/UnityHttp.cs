using System.Collections.Generic;
using System.Text;
using System.Threading.Tasks;
using PipeLab.Core;
using UnityEngine.Networking;

namespace PipeLab.Runtime
{
    /// <summary>IHttp over UnityWebRequest. Completes on Unity's main thread.</summary>
    public sealed class UnityHttp : IHttp
    {
        public int TimeoutSeconds = 15;

        public Task<HttpResponse> SendAsync(string method, string url, IDictionary<string, string> headers, string body)
        {
            var done = new TaskCompletionSource<HttpResponse>();
            var request = new UnityWebRequest(url, method)
            {
                downloadHandler = new DownloadHandlerBuffer(),
                timeout = TimeoutSeconds,
            };
            if (body != null) request.uploadHandler = new UploadHandlerRaw(Encoding.UTF8.GetBytes(body));
            foreach (var h in headers) request.SetRequestHeader(h.Key, h.Value);
            var operation = request.SendWebRequest();
            operation.completed += _ =>
            {
                if (request.result == UnityWebRequest.Result.ConnectionError)
                {
                    done.SetException(new ApiException(0, $"Can't reach the PipeLab service at {url}: {request.error}"));
                }
                else
                {
                    done.SetResult(new HttpResponse { Status = (int)request.responseCode, Body = request.downloadHandler.text });
                }
                request.Dispose();
            };
            return done.Task;
        }
    }
}
