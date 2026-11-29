using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Threading;

namespace YoyoAdmin
{
    public class ApiException : Exception
    {
        public int Status; public string Code;
        public ApiException(int status, string code, string msg) : base(msg) { Status = status; Code = code; }
    }

    /// <summary>Client HTTP nativ (HttpWebRequest). Apelurile sunt sincrone; interfața le rulează în fundal. La 401 reîmprospătează o singură dată.</summary>
    public class Api
    {
        readonly Settings _s; readonly object _lock = new object();
        public string AccessToken, UserName;
        public event Action SessionExpired;
        public string Base { get { return _s.ServerUrl.TrimEnd(new[] { '/' }); } }

        public Api(Settings s)
        {
            _s = s;
            try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)768 | (SecurityProtocolType)192; } catch { }
        }

        public void Login(string phone, string password)
        {
            var r = Raw("POST", "/api/v1/auth/login", Json.Write(new Dictionary<string, object> { { "phone", phone }, { "password", password }, { "role", "ADMIN" } }), false);
            Apply(Json.Obj(r)); _s.Phone = phone; _s.Save();
        }

        public bool TryResume()
        {
            var rt = _s.RefreshToken; if (rt == null) return false;
            try { return Refresh(rt); } catch { return false; }
        }

        public void Logout() { AccessToken = null; _s.RefreshToken = null; _s.Save(); }

        void Apply(JObj a)
        {
            AccessToken = a.S("accessToken"); UserName = a.O("user").S("name");
            _s.RefreshToken = a.S("refreshToken"); _s.Save();
        }

        bool Refresh(string rt)
        {
            try
            {
                var a = Json.Obj(Raw("POST", "/api/v1/auth/refresh", Json.Write(new Dictionary<string, object> { { "refreshToken", rt } }), false));
                if (a.O("user").S("role") != "ADMIN") return false;
                Apply(a); return true;
            }
            catch (ApiException) { return false; }
        }

        HttpWebRequest Make(string method, string path, bool auth)
        {
            var req = (HttpWebRequest)WebRequest.Create(Base + path);
            req.Method = method; req.Timeout = 30000; req.ReadWriteTimeout = 300000; req.UserAgent = "YoyoAdmin/" + AppInfo.VersionName;
            req.Headers["X-App"] = "ADMIN"; req.Headers["X-App-Version"] = AppInfo.VersionCode.ToString(); req.Headers["X-Device-Id"] = _s.DeviceId;
            if (auth && AccessToken != null) req.Headers["Authorization"] = "Bearer " + AccessToken;
            return req;
        }

        static string Read(HttpWebResponse r) { using (var sr = new StreamReader(r.GetResponseStream(), Encoding.UTF8)) return sr.ReadToEnd(); }

        static ApiException ToEx(WebException e)
        {
            var r = e.Response as HttpWebResponse;
            if (r == null) return new ApiException(0, "NETWORK", "Nu mă pot conecta la server (" + e.Message + ").");
            string text; using (r) text = Read(r);
            string code = "", msg = "Eroare " + (int)r.StatusCode;
            var o = Json.Obj(text);
            // NestJS: {code,message} direct sau {message:{code,message}} sau {message:[...]}
            if (o.Has("message") && o.D["message"] is Dictionary<string, object>) o = o.O("message");
            if (o.Has("code")) code = o.S("code");
            if (o.Has("message") && o.D["message"] is string) msg = o.S("message");
            else if (o.Has("message")) { var l = o.D["message"] as System.Collections.IEnumerable; if (l != null) { var sb = new List<string>(); foreach (var x in l) sb.Add(Convert.ToString(x)); msg = string.Join("; ", sb.ToArray()); } }
            if ((int)r.StatusCode >= 500 && msg.StartsWith("Eroare")) msg = "Serverul a întâmpinat o eroare.";
            return new ApiException((int)r.StatusCode, code, msg);
        }

        string Raw(string method, string path, string body, bool auth)
        {
            var req = Make(method, path, auth);
            try
            {
                if (body != null)
                {
                    var b = Encoding.UTF8.GetBytes(body); req.ContentType = "application/json"; req.ContentLength = b.Length;
                    using (var st = req.GetRequestStream()) st.Write(b, 0, b.Length);
                }
                using (var r = (HttpWebResponse)req.GetResponse()) return Read(r);
            }
            catch (WebException e) { throw ToEx(e); }
        }

        string Authed(string method, string path, string body)
        {
            var sent = AccessToken;
            try { return Raw(method, path, body, true); }
            catch (ApiException e)
            {
                if (e.Status != 401) throw;
                lock (_lock)
                {
                    if (AccessToken == sent) // altă cerere nu a reîmprospătat deja
                    {
                        var rt = _s.RefreshToken;
                        if (rt == null || !Refresh(rt)) { if (SessionExpired != null) SessionExpired(); throw new ApiException(401, "SESSION_EXPIRED", "Sesiunea a expirat. Autentifică-te din nou."); }
                    }
                }
                return Raw(method, path, body, true);
            }
        }

        public JObj GetO(string p) { return Json.Obj(Authed("GET", p, null)); }
        public List<JObj> GetA(string p) { return Json.Arr(Authed("GET", p, null)); }
        public JObj Post(string p, object body) { return Json.Obj(Authed("POST", p, Json.Write(body ?? new Dictionary<string, object>()))); }
        public JObj Put(string p, object body) { return Json.Obj(Authed("PUT", p, Json.Write(body))); }
        public JObj Patch(string p, object body) { return Json.Obj(Authed("PATCH", p, Json.Write(body))); }

        /// <summary>
        /// Încarcă un APK/EXE. Fișierul pleacă CA CORP BRUT al cererii (nu multipart), în flux, cu datele în adresă și SHA-256 în antetul X-Sha256;
        /// serverul (Cloudflare Workers + R2) îl primește direct în R2, care verifică suma.
        /// </summary>
        public void UploadRelease(string app, int versionCode, string versionName, string notes, int minSupported, int rollout, string file)
        {
            var sha = Sha256(file); var fi = new FileInfo(file);
            if (notes != null && notes.Length > 1500) notes = notes.Substring(0, 1500);
            var q = "?app=" + Uri.EscapeDataString(app) + "&versionCode=" + versionCode + "&versionName=" + Uri.EscapeDataString(versionName)
                + "&releaseNotes=" + Uri.EscapeDataString(notes ?? "") + "&minSupportedVersionCode=" + minSupported + "&rolloutPercent=" + rollout
                + "&fileName=" + Uri.EscapeDataString(Path.GetFileName(file));
            for (int attempt = 0; attempt < 2; attempt++)
            {
                var sent = AccessToken;
                var req = Make("POST", "/api/v1/admin/releases" + q, true);
                req.ContentType = "application/octet-stream"; req.Headers["X-Sha256"] = sha; req.AllowWriteStreamBuffering = false; req.ContentLength = fi.Length; req.Timeout = 600000;
                try
                {
                    using (var st = req.GetRequestStream())
                    using (var fs = File.OpenRead(file)) { var buf = new byte[81920]; int n; while ((n = fs.Read(buf, 0, buf.Length)) > 0) st.Write(buf, 0, n); }
                    using (var r = (HttpWebResponse)req.GetResponse()) { Read(r); return; }
                }
                catch (WebException e)
                {
                    var ex = ToEx(e);
                    if (ex.Status == 401 && attempt == 0) { lock (_lock) { if (AccessToken == sent) { var rt = _s.RefreshToken; if (rt == null || !Refresh(rt)) throw new ApiException(401, "SESSION_EXPIRED", "Sesiunea a expirat."); } } continue; }
                    throw ex;
                }
            }
        }

        /// <summary>
        /// Publică o versiune al cărei fișier stă în alt loc (de ex. GitHub Releases). Nu cere R2 și nu cere card.
        /// Descarcă fișierul o dată, pe acest calculator, ca să-i calculeze SHA-256 și mărimea; serverul păstrează doar linkul.
        /// </summary>
        public void PublishExternal(string app, int versionCode, string versionName, string notes, int minSupported, int rollout, string url)
        {
            string sha; long size = 0;
            var get = (HttpWebRequest)WebRequest.Create(url); get.Timeout = 60000; get.ReadWriteTimeout = 120000; get.UserAgent = "YoyoAdmin/" + AppInfo.VersionName;
            try
            {
                using (var r = (HttpWebResponse)get.GetResponse())
                using (var src = r.GetResponseStream())
                {
                    var h = SHA256.Create(); var buf = new byte[81920]; int n;
                    while ((n = src.Read(buf, 0, buf.Length)) > 0) { h.TransformBlock(buf, 0, n, null, 0); size += n; }
                    h.TransformFinalBlock(new byte[0], 0, 0);
                    var sb = new StringBuilder(); foreach (var b in h.Hash) sb.Append(b.ToString("x2")); sha = sb.ToString();
                }
            }
            catch (WebException e) { throw new ApiException(0, "DOWNLOAD", "Nu pot descărca linkul ca să-l verific (" + e.Message + ")."); }
            string name = url; int slash = url.LastIndexOf('/'); if (slash >= 0 && slash < url.Length - 1) name = url.Substring(slash + 1); int qm = name.IndexOf('?'); if (qm > 0) name = name.Substring(0, qm);
            Post("/api/v1/admin/releases/external", new Dictionary<string, object> {
                { "app", app }, { "versionCode", versionCode }, { "versionName", versionName }, { "releaseNotes", notes ?? "" }, { "minSupportedVersionCode", minSupported },
                { "rolloutPercent", rollout }, { "downloadUrl", url }, { "sha256", sha }, { "sizeBytes", size }, { "fileName", name } });
        }

        public JObj CheckUpdate() { return Json.Obj(Raw("GET", "/api/v1/apps/admin/update?versionCode=" + AppInfo.VersionCode + "&deviceId=" + _s.DeviceId, null, false)); }

        /// <summary>Descarcă fișierul (cu autentificare dacă serverul o cere) și raportează procentul.</summary>
        public void Download(string url, string to, Action<int> progress)
        {
            if (url.StartsWith("/")) url = Base + url;
            var req = (HttpWebRequest)WebRequest.Create(url); req.Timeout = 30000; req.ReadWriteTimeout = 120000;
            // Tokenul se trimite doar către serverul nostru, niciodată către un link extern (GitHub etc.).
            if (AccessToken != null && url.StartsWith(Base, StringComparison.OrdinalIgnoreCase)) req.Headers["Authorization"] = "Bearer " + AccessToken;
            try
            {
                using (var r = (HttpWebResponse)req.GetResponse())
                using (var src = r.GetResponseStream())
                using (var dst = File.Create(to))
                {
                    var buf = new byte[81920]; long read = 0, total = r.ContentLength; int n, last = -1;
                    while ((n = src.Read(buf, 0, buf.Length)) > 0) { dst.Write(buf, 0, n); read += n; if (total > 0) { int p = (int)(read * 100 / total); if (p != last) { last = p; if (progress != null) progress(p); } } }
                }
            }
            catch (WebException e) { throw ToEx(e); }
        }

        public static string Sha256(string file)
        {
            using (var fs = File.OpenRead(file)) { var h = SHA256.Create().ComputeHash(fs); var sb = new StringBuilder(); foreach (var b in h) sb.Append(b.ToString("x2")); return sb.ToString(); }
        }
    }
}
