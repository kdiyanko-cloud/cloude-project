using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Windows.Forms;

namespace YoyoAdmin
{
    public class OrdersPage : Page
    {
        readonly DataGridView _g; readonly ComboBox _filter; readonly Label[] _kpi = new Label[4]; readonly Timer _debounce = new Timer { Interval = 600 };
        List<JObj> _all = new List<JObj>();
        public override string Title { get { return "Comenzi"; } }

        public OrdersPage(Ctx c) : base(c)
        {
            _filter = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 150, Font = Theme.F(10, false) };
            _filter.Items.AddRange(new object[] { "Active", "Toate", "Livrate", "Anulate / respinse" }); _filter.SelectedIndex = 0; _filter.SelectedIndexChanged += delegate { Render(); };
            var cancel = Theme.Btn("Anulează comanda", false, delegate { Cancel(); }); var unassign = Theme.Btn("Scoate curierul", false, delegate { Unassign(); });
            var refresh = Theme.Btn("Reîncarcă", true, delegate { Reload(); });
            var top = Header("Comenzi", _filter, cancel, unassign, refresh);
            var kp = new TableLayoutPanel { Dock = DockStyle.Top, Height = 84, ColumnCount = 4, Padding = new Padding(0, 6, 0, 10) };
            for (int i = 0; i < 4; i++) kp.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 25));
            string[] names = { "Comenzi active", "Încasări azi", "Timp mediu livrare", "Curieri online / în cursă" };
            for (int i = 0; i < 4; i++)
            {
                var card = new Panel { Dock = DockStyle.Fill, BackColor = Color.White, Margin = new Padding(0, 0, i == 3 ? 0 : 12, 0), Padding = new Padding(14, 10, 10, 6) };
                var n = Theme.Lbl(names[i], 8.5f, true, Theme.Muted); n.Location = new Point(14, 10);
                _kpi[i] = Theme.Lbl("–", 20, true, i == 1 ? Theme.Primary : Theme.Dark); _kpi[i].Location = new Point(14, 30);
                card.Controls.Add(n); card.Controls.Add(_kpi[i]); Theme.Round(card, 14); kp.Controls.Add(card, i, 0);
            }
            _g = Grid(new Col("Cod", r => "#" + r.S("shortCode"), 0.5f), new Col("Stare", r => Theme.StatusLabel(r.S("status")), 1.1f), new Col("Restaurant", r => r.S("restaurantName"), 1.4f),
                new Col("Client", r => r.S("customerName"), 1.2f), new Col("Curier", r => r.Has("courierName") ? r.S("courierName") : (r.S("status") == "PREPARING" || r.S("status") == "READY_FOR_PICKUP" ? "se caută…" : "—"), 1.2f),
                new Col("Total", r => Money.Lei(r.L("totalMinor")), 0.8f), new Col("Vârstă", r => Age(r.Date("createdAt")), 0.6f), new Col("Adresă livrare", r => r.S("dropoffAddress"), 2f));
            _g.CellFormatting += (s, e) =>
            {
                if (e.ColumnIndex == 1 && e.RowIndex >= 0) { var o = _g.Rows[e.RowIndex].Tag as JObj; if (o != null) { e.CellStyle.BackColor = Theme.StatusBg(o.S("status")); e.CellStyle.SelectionBackColor = e.CellStyle.BackColor; } }
            };
            _g.CellDoubleClick += (s, e) => { if (e.RowIndex >= 0) Details(); };
            Controls.Add(_g); Controls.Add(kp); Controls.Add(top);
            _debounce.Tick += delegate { _debounce.Stop(); Reload(); };
        }

        static string Age(DateTime t) { var m = (int)(DateTime.Now - t).TotalMinutes; return m < 1 ? "acum" : m + " min"; }

        public override void Reload()
        {
            Run(() => new object[] { C.Api.GetA("/api/v1/admin/orders?limit=300"), C.Api.GetO("/api/v1/admin/stats") }, r =>
            {
                _all = (List<JObj>)r[0]; var s = (JObj)r[1];
                _kpi[0].Text = s.S("activeOrders"); _kpi[1].Text = Money.Lei(s.L("revenueTodayMinor")); _kpi[2].Text = s.S("avgDeliveryMin") + " min"; _kpi[3].Text = s.S("couriersOnline") + " / " + s.S("couriersBusy");
                Render();
            }, "Actualizat " + DateTime.Now.ToString("HH:mm:ss"));
        }

        void Render()
        {
            IEnumerable<JObj> q = _all;
            switch (_filter.SelectedIndex)
            {
                case 0: q = q.Where(o => !(o.S("status") == "DELIVERED" || o.S("status") == "REJECTED" || o.S("status") == "CANCELLED")); break;
                case 2: q = q.Where(o => o.S("status") == "DELIVERED"); break;
                case 3: q = q.Where(o => o.S("status") == "REJECTED" || o.S("status") == "CANCELLED"); break;
            }
            Fill(_g, q.ToList());
        }

        public override void OnEvent(string type, JObj data)
        {
            if (type == "order.created" || type == "order.updated") { _debounce.Stop(); _debounce.Start(); }
        }

        void Details()
        {
            var o = Selected(_g); if (o == null) return;
            var lines = new List<string> { "Comanda #" + o.S("shortCode") + " — " + Theme.StatusLabel(o.S("status")), "", "Restaurant: " + o.S("restaurantName"), "Client: " + o.S("customerName"), "Adresă: " + o.S("dropoffAddress") };
            if (o.Has("customerNote")) lines.Add("Notă client: " + o.S("customerNote"));
            if (o.Has("rejectReason")) lines.Add("Motiv respingere: " + o.S("rejectReason"));
            lines.Add(""); foreach (var it in o.A("items")) lines.Add(it.S("quantity") + " × " + it.S("name") + "  " + Money.Lei(it.L("unitPriceMinor") * it.L("quantity")));
            lines.Add(""); lines.Add("Subtotal " + Money.Lei(o.L("subtotalMinor")) + " · livrare " + Money.Lei(o.L("deliveryFeeMinor")) + " · reducere " + Money.Lei(o.L("discountMinor")));
            lines.Add("TOTAL " + Money.Lei(o.L("totalMinor")));
            Dlg.Info(C.Owner, string.Join("\r\n", lines.ToArray()));
        }

        void Cancel()
        {
            var o = Selected(_g); if (o == null) return;
            var st = o.S("status"); if (st == "DELIVERED" || st == "REJECTED" || st == "CANCELLED") { Dlg.Error(C.Owner, "Comanda e deja încheiată."); return; }
            var reason = Dlg.Input(C.Owner, "Anulare comandă #" + o.S("shortCode"), "Motiv (obligatoriu, îl văd clientul și restaurantul):", ""); if (string.IsNullOrWhiteSpace(reason)) return;
            Do(() => C.Api.Post("/api/v1/admin/orders/" + o.S("id") + "/cancel", new Dictionary<string, object> { { "reason", reason.Trim() } }), "Comanda a fost anulată.", Reload);
        }

        void Unassign()
        {
            var o = Selected(_g); if (o == null) return;
            if (o.S("status") != "ASSIGNED") { Dlg.Error(C.Owner, "Curierul poate fi scos doar cât comanda e în starea „Curier asignat”."); return; }
            if (!Dlg.Confirm(C.Owner, "Scot curierul de pe comanda #" + o.S("shortCode") + " și caut altul?")) return;
            Do(() => C.Api.Post("/api/v1/admin/orders/" + o.S("id") + "/unassign", null), "Curierul a fost scos; caut altul.", Reload);
        }
    }

    /// <summary>Hartă nativă desenată cu GDI+: poziții curieri în timp real (schematică, fără WebView).</summary>
    public class CourierMap : Control
    {
        public List<JObj> Couriers = new List<JObj>(); public Dictionary<string, PointF> Live = new Dictionary<string, PointF>();
        public CourierMap() { DoubleBuffered = true; ResizeRedraw = true; BackColor = ColorTranslator.FromHtml("#EEF0FA"); }

        protected override void OnPaint(PaintEventArgs e)
        {
            var g = e.Graphics; g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias; g.Clear(BackColor);
            using (var p = new Pen(Color.FromArgb(40, Theme.Primary))) { for (int x = 0; x < Width; x += 48) g.DrawLine(p, x, 0, x, Height); for (int y = 0; y < Height; y += 48) g.DrawLine(p, 0, y, Width, y); }
            var pts = new List<KeyValuePair<JObj, PointF>>();
            foreach (var c in Couriers)
            {
                PointF pt; if (Live.TryGetValue(c.S("id"), out pt)) { } else if (c.Has("lat") && c.Has("lng")) pt = new PointF((float)c.Dbl("lng"), (float)c.Dbl("lat")); else continue;
                if (!c.B("isOnline")) continue; pts.Add(new KeyValuePair<JObj, PointF>(c, pt));
            }
            if (pts.Count == 0) { using (var br = new SolidBrush(Theme.Muted)) g.DrawString("Niciun curier online cu poziție GPS.", Theme.F(10, false), br, 16, 16); return; }
            float minX = pts.Min(p => p.Value.X), maxX = pts.Max(p => p.Value.X), minY = pts.Min(p => p.Value.Y), maxY = pts.Max(p => p.Value.Y);
            float dx = Math.Max(maxX - minX, 0.004f), dy = Math.Max(maxY - minY, 0.004f); int pad = 40;
            foreach (var kv in pts)
            {
                float x = pad + (kv.Value.X - minX) / dx * (Width - 2 * pad), y = pad + (1 - (kv.Value.Y - minY) / dy) * (Height - 2 * pad);
                bool busy = kv.Key.I("activeOrders") > 0;
                using (var b = new SolidBrush(busy ? Theme.Primary : Theme.Accent)) g.FillEllipse(b, x - 9, y - 9, 18, 18);
                using (var pn = new Pen(Color.White, 3)) g.DrawEllipse(pn, x - 9, y - 9, 18, 18);
                using (var br = new SolidBrush(Theme.Dark)) g.DrawString(kv.Key.S("name"), Theme.F(9, true), br, x + 12, y - 8);
            }
        }
    }

    public class CouriersPage : Page
    {
        readonly DataGridView _g; readonly CourierMap _map = new CourierMap(); List<JObj> _rows = new List<JObj>();
        public override string Title { get { return "Curieri"; } }
        public CouriersPage(Ctx c) : base(c)
        {
            var top = Header("Curieri", Theme.Btn("Reîncarcă", true, delegate { Reload(); }));
            _g = Grid(new Col("Nume", r => r.S("name"), 1.4f), new Col("Telefon", r => r.S("phone")), new Col("Vehicul", r => r.S("vehicle")),
                new Col("Stare", r => !r.B("isOnline") ? "Offline" : r.I("activeOrders") > 0 ? "În cursă (" + r.I("activeOrders") + ")" : "Liber"), new Col("Cont", r => r.S("approvalStatus") == "APPROVED" ? "Aprobat" : r.S("approvalStatus") == "PENDING" ? "În așteptare" : "Respins"));
            var split = new SplitContainer { Dock = DockStyle.Fill, Orientation = Orientation.Vertical, SplitterWidth = 8, BackColor = Theme.Bg };
            _g.Dock = DockStyle.Fill; split.Panel1.Controls.Add(_g); _map.Dock = DockStyle.Fill; split.Panel2.Controls.Add(_map);
            split.SizeChanged += delegate { if (split.Width > 700) split.SplitterDistance = split.Width / 2; };
            Controls.Add(split); Controls.Add(top);
        }
        public override void Reload() { Run(() => C.Api.GetA("/api/v1/admin/couriers"), r => { _rows = r; _map.Couriers = r; _map.Live.Clear(); Fill(_g, r); _map.Invalidate(); }, r0(0)); }
        string r0(int n) { return "Actualizat " + DateTime.Now.ToString("HH:mm:ss"); }
        public override void OnEvent(string type, JObj d)
        {
            if (type == "courier.location") { _map.Live[d.S("courierId")] = new PointF((float)d.Dbl("lng"), (float)d.Dbl("lat")); var c = _rows.FirstOrDefault(x => x.S("id") == d.S("courierId")); if (c != null) c.D["isOnline"] = true; _map.Invalidate(); }
            else if (type == "courier.presence") { Reload(); }
        }
    }
}
