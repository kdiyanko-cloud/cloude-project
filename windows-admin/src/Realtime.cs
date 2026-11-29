using System;
using System.Net.WebSockets;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace YoyoAdmin
{
    /// <summary>WebSocket nativ (ClientWebSocket) cu reconectare exponențială 1–30 s. Evenimentele sosesc pe firul interfeței.</summary>
    public class Realtime
    {
        readonly Api _api; readonly Settings _s; readonly SynchronizationContext _ui;
        CancellationTokenSource _cts; ClientWebSocket _ws;
        public event Action<string, JObj> Event;
        public event Action<bool> Connection;
        public Realtime(Api api, Settings s) { _api = api; _s = s; _ui = SynchronizationContext.Current; }

        public void Start() { Stop(); _cts = new CancellationTokenSource(); var ct = _cts.Token; Task.Run(() => Loop(ct)); }
        public void Stop() { if (_cts != null) _cts.Cancel(); try { if (_ws != null) _ws.Abort(); } catch { } }
        void Post(Action a) { if (_ui != null) _ui.Post(delegate { a(); }, null); else a(); }

        async Task Loop(CancellationToken ct)
        {
            int delay = 1000; var rnd = new Random();
            while (!ct.IsCancellationRequested)
            {
                try
                {
                    _ws = new ClientWebSocket();
                    var ws = _api.Base.Replace("https://", "wss://").Replace("http://", "ws://");
                    await _ws.ConnectAsync(new Uri(ws + "/ws?token=" + _api.AccessToken + "&app=ADMIN&v=" + AppInfo.VersionCode + "&device=" + _s.DeviceId), ct);
                    delay = 1000; Post(() => { if (Connection != null) Connection(true); });
                    await Receive(_ws, ct);
                }
                catch (Exception) { }
                Post(() => { if (Connection != null) Connection(false); });
                if (ct.IsCancellationRequested) break;
                try { _api.TryResume(); } catch { } // tokenul de acces poate fi expirat (cod 4401)
                try { await Task.Delay(delay + rnd.Next(0, 400), ct); } catch { break; }
                delay = Math.Min(delay * 2, 30000);
            }
        }

        async Task Receive(ClientWebSocket ws, CancellationToken ct)
        {
            var buf = new byte[16384];
            while (ws.State == WebSocketState.Open && !ct.IsCancellationRequested)
            {
                var sb = new StringBuilder(); WebSocketReceiveResult r;
                do
                {
                    r = await ws.ReceiveAsync(new ArraySegment<byte>(buf), ct);
                    if (r.MessageType == WebSocketMessageType.Close) return;
                    sb.Append(Encoding.UTF8.GetString(buf, 0, r.Count));
                } while (!r.EndOfMessage);
                var m = Json.Obj(sb.ToString()); var type = m.S("type"); var data = m.O("data");
                if (type == "ping") { await Send(ws, "pong", ct); continue; }
                Post(() => { if (Event != null) Event(type, data); });
            }
        }

        async Task Send(ClientWebSocket ws, string type, CancellationToken ct)
        {
            if (ws.State != WebSocketState.Open) return;
            var msg = "{\"type\":\"" + type + "\",\"id\":\"a_" + Environment.TickCount + "\",\"ts\":\"" + DateTime.UtcNow.ToString("o") + "\",\"data\":{}}";
            await ws.SendAsync(new ArraySegment<byte>(Encoding.UTF8.GetBytes(msg)), WebSocketMessageType.Text, true, ct);
        }
    }
}
