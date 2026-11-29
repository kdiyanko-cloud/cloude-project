using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.Windows.Forms;

namespace YoyoAdmin
{
    public class ApprovalsPage : Page
    {
        readonly DataGridView _g;
        public override string Title { get { return "Aprobări"; } }
        public ApprovalsPage(Ctx c) : base(c)
        {
            var top = Header("Aprobări", Theme.Btn("Respinge", false, delegate { Decide("REJECTED"); }), Theme.Btn("Aprobă", true, delegate { Decide("APPROVED"); }), Theme.Btn("Reîncarcă", false, delegate { Reload(); }));
            _g = Grid(new Col("Tip", r => r.S("kind") == "RESTAURANT" ? "Restaurant" : "Curier", 0.7f), new Col("Nume", r => r.S("name"), 1.4f),
                new Col("Detalii", r => r.S("kind") == "RESTAURANT" ? r.S("address") : r.S("phone") + " · " + r.S("vehicle"), 2f));
            Controls.Add(_g); Controls.Add(top);
        }
        public override void Reload() { Run(() => C.Api.GetA("/api/v1/admin/approvals"), r => { Fill(_g, r); Say(r.Count == 0 ? "Nu există cereri în așteptare." : r.Count + " cereri în așteptare.", false); }, null); }
        void Decide(string status)
        {
            var o = Selected(_g); if (o == null) return;
            var path = (o.S("kind") == "RESTAURANT" ? "/api/v1/admin/restaurants/" : "/api/v1/admin/users/") + o.S("id") + "/approval";
            Do(() => C.Api.Post(path, new Dictionary<string, object> { { "status", status } }), status == "APPROVED" ? o.S("name") + " a fost aprobat." : o.S("name") + " a fost respins.", Reload);
        }
        public override void OnEvent(string type, JObj d) { }
    }

    public class RestaurantsPage : Page
    {
        readonly DataGridView _g; readonly TextBox _name, _addr, _lat, _lng, _owner, _phone, _pass;
        public override string Title { get { return "Restaurante"; } }
        public RestaurantsPage(Ctx c) : base(c)
        {
            var top = Header("Restaurante", Theme.Btn("Schimbă comisionul", false, delegate { Commission(); }), Theme.Btn("Reîncarcă", true, delegate { Reload(); }));
            _g = Grid(new Col("Nume", r => r.S("name"), 1.4f), new Col("Adresă", r => r.S("address"), 2f), new Col("Deschis", r => r.B("isOpen") ? "da" : "nu", 0.5f),
                new Col("Cont", r => r.S("approvalStatus") == "APPROVED" ? "Aprobat" : r.S("approvalStatus") == "PENDING" ? "În așteptare" : "Respins", 0.8f), new Col("Comision", r => r.S("commissionPercent") + "%", 0.6f));
            var form = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 150, WrapContents = true, Padding = new Padding(0, 10, 0, 0), BackColor = Color.Transparent };
            var title = Theme.Lbl("Adaugă restaurant nou (cu contul proprietarului)", 10.5f, true, Theme.Dark); title.Width = 900; form.Controls.Add(title);
            _name = Field("Nume restaurant", "", form, 200); _addr = Field("Adresă", "", form, 240); _lat = Field("Latitudine", "44.4268", form, 100); _lng = Field("Longitudine", "26.1025", form, 100);
            _owner = Field("Proprietar", "", form, 160); _phone = Field("Telefon cont", "", form, 130); _pass = Field("Parolă (min. 8)", "", form, 130); _pass.UseSystemPasswordChar = true;
            var add = Theme.Btn("Adaugă", true, delegate { Create(); }); add.Margin = new Padding(0, 22, 0, 0); form.Controls.Add(add);
            Controls.Add(_g); Controls.Add(form); Controls.Add(top);
        }
        public override void Reload() { Run(() => C.Api.GetA("/api/v1/admin/restaurants"), r => Fill(_g, r), "Actualizat " + DateTime.Now.ToString("HH:mm:ss")); }
        void Commission()
        {
            var o = Selected(_g); if (o == null) return;
            var t = Dlg.Input(C.Owner, "Comision " + o.S("name"), "Procent din vânzări (0–100):", o.S("commissionPercent")); if (t == null) return;
            double p; if (!double.TryParse(t.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out p) || p < 0 || p > 100) { Dlg.Error(C.Owner, "Introdu un procent între 0 și 100."); return; }
            Do(() => C.Api.Patch("/api/v1/admin/restaurants/" + o.S("id") + "/commission", new Dictionary<string, object> { { "commissionPercent", p } }), "Comision salvat.", Reload);
        }
        void Create()
        {
            double lat, lng;
            if (!double.TryParse(_lat.Text.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out lat) || !double.TryParse(_lng.Text.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out lng)) { Dlg.Error(C.Owner, "Coordonate invalide."); return; }
            if (_name.Text.Trim().Length < 2 || _phone.Text.Trim().Length < 6 || _pass.Text.Length < 8) { Dlg.Error(C.Owner, "Completează numele, telefonul și o parolă de minimum 8 caractere."); return; }
            var body = new Dictionary<string, object> { { "name", _name.Text.Trim() }, { "address", _addr.Text.Trim() }, { "lat", lat }, { "lng", lng }, { "ownerName", _owner.Text.Trim().Length < 2 ? _name.Text.Trim() : _owner.Text.Trim() }, { "ownerPhone", _phone.Text.Trim() }, { "ownerPassword", _pass.Text } };
            Do(() => C.Api.Post("/api/v1/admin/restaurants", body), "Restaurant creat.", delegate { _name.Text = _addr.Text = _owner.Text = _phone.Text = _pass.Text = ""; Reload(); });
        }
    }

    public class PricingPage : Page
    {
        readonly Dictionary<string, TextBox> _f = new Dictionary<string, TextBox>();
        public override string Title { get { return "Tarife"; } }
        static readonly string[][] Spec = {
            new[] { "baseFeeMinor", "Taxă de bază livrare (lei)", "m" }, new[] { "perKmMinor", "Preț pe km (lei)", "m" }, new[] { "freeKm", "Km incluși în taxa de bază", "n" },
            new[] { "minOrderMinor", "Comandă minimă (lei)", "m" }, new[] { "serviceFeePercent", "Taxă de serviciu (%)", "p" }, new[] { "defaultCommissionPercent", "Comision implicit restaurante (%)", "p" },
            new[] { "courierBaseMinor", "Câștig curier: bază (lei)", "m" }, new[] { "courierPerKmMinor", "Câștig curier: pe km (lei)", "m" }, new[] { "maxDeliveryKm", "Distanță maximă livrare (km)", "n" } };
        public PricingPage(Ctx c) : base(c)
        {
            var top = Header("Tarife", Theme.Btn("Salvează", true, delegate { Save(); }), Theme.Btn("Reîncarcă", false, delegate { Reload(); }));
            var fl = new FlowLayoutPanel { Dock = DockStyle.Fill, WrapContents = true, Padding = new Padding(0, 16, 0, 0), AutoScroll = true };
            foreach (var s in Spec) _f[s[0]] = Field(s[1], "", fl, 280);
            Controls.Add(fl); Controls.Add(top);
        }
        static string Num(JObj o, string k, string kind) { return kind == "m" ? (o.L(k) / 100.0).ToString("0.##", CultureInfo.InvariantCulture) : o.Dbl(k).ToString("0.##", CultureInfo.InvariantCulture); }
        public override void Reload() { Run(() => C.Api.GetO("/api/v1/admin/pricing"), p => { foreach (var s in Spec) _f[s[0]].Text = Num(p, s[0], s[2]); }, "Încărcat."); }
        void Save()
        {
            var body = new Dictionary<string, object>();
            foreach (var s in Spec)
            {
                double v; if (!double.TryParse(_f[s[0]].Text.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out v) || v < 0) { Dlg.Error(C.Owner, "„" + s[1] + "” trebuie să fie un număr pozitiv."); return; }
                if (s[2] == "p" && v > 100) { Dlg.Error(C.Owner, "Procentele nu pot depăși 100."); return; }
                body[s[0]] = s[2] == "m" ? (object)(int)Math.Round(v * 100) : v;
            }
            Do(() => C.Api.Put("/api/v1/admin/pricing", body), "Tarifele au fost salvate și se aplică comenzilor noi.", null);
        }
    }

    public class VouchersPage : Page
    {
        readonly DataGridView _g; readonly TextBox _code, _val, _min, _uses; readonly ComboBox _type;
        public override string Title { get { return "Vouchere"; } }
        public VouchersPage(Ctx c) : base(c)
        {
            var top = Header("Vouchere", Theme.Btn("Activează / dezactivează", false, delegate { Toggle(); }), Theme.Btn("Reîncarcă", true, delegate { Reload(); }));
            _g = Grid(new Col("Cod", r => r.S("code")), new Col("Reducere", r => r.S("type") == "PERCENT" ? r.S("value") + "%" : Money.Lei(r.L("value")), 0.7f), new Col("Comandă minimă", r => Money.Lei(r.L("minOrderMinor")), 0.9f),
                new Col("Folosiri", r => r.Has("maxUses") ? r.S("usedCount") + " / " + r.S("maxUses") : r.S("usedCount"), 0.7f), new Col("Stare", r => r.B("isActive") ? "activ" : "oprit", 0.6f));
            var form = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 88, Padding = new Padding(0, 10, 0, 0), BackColor = Color.Transparent };
            _code = Field("Cod", "", form, 140);
            var tb = new Panel { Width = 130, Height = 58, Margin = new Padding(0, 0, 10, 0) }; tb.Controls.Add(Theme.Lbl("Tip", 8.5f, true, Theme.Muted));
            _type = new ComboBox { Left = 0, Top = 22, Width = 120, DropDownStyle = ComboBoxStyle.DropDownList, Font = Theme.F(10, false) }; _type.Items.AddRange(new object[] { "PERCENT", "FIXED" }); _type.SelectedIndex = 0; tb.Controls.Add(_type); form.Controls.Add(tb);
            _val = Field("Valoare (% sau lei)", "10", form, 140); _min = Field("Comandă minimă (lei)", "0", form, 150); _uses = Field("Folosiri max. (gol = nelimitat)", "", form, 190);
            var add = Theme.Btn("Adaugă", true, delegate { Create(); }); add.Margin = new Padding(0, 22, 0, 0); form.Controls.Add(add);
            Controls.Add(_g); Controls.Add(form); Controls.Add(top);
        }
        public override void Reload() { Run(() => C.Api.GetA("/api/v1/admin/vouchers"), r => Fill(_g, r), "Actualizat " + DateTime.Now.ToString("HH:mm:ss")); }
        void Toggle() { var o = Selected(_g); if (o == null) return; Do(() => C.Api.Patch("/api/v1/admin/vouchers/" + o.S("id") + "/active", new Dictionary<string, object> { { "isActive", !o.B("isActive") } }), null, Reload); }
        void Create()
        {
            double val; int min; int uses = 0;
            if (_code.Text.Trim().Length < 3) { Dlg.Error(C.Owner, "Codul are minimum 3 caractere."); return; }
            if (!double.TryParse(_val.Text.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out val) || val <= 0) { Dlg.Error(C.Owner, "Valoare invalidă."); return; }
            if (!Money.TryMinor(_min.Text, out min)) { Dlg.Error(C.Owner, "Comanda minimă e invalidă."); return; }
            bool pct = _type.SelectedItem.ToString() == "PERCENT"; if (pct && val > 100) { Dlg.Error(C.Owner, "Procentul nu poate depăși 100."); return; }
            var hasMax = _uses.Text.Trim().Length > 0; if (hasMax && (!int.TryParse(_uses.Text.Trim(), out uses) || uses < 1)) { Dlg.Error(C.Owner, "Numărul de folosiri e invalid."); return; }
            var body = new Dictionary<string, object> { { "code", _code.Text.Trim().ToUpperInvariant() }, { "type", _type.SelectedItem.ToString() }, { "value", pct ? (int)Math.Round(val) : (int)Math.Round(val * 100) }, { "minOrderMinor", min } };
            if (hasMax) body["maxUses"] = uses;
            Do(() => C.Api.Post("/api/v1/admin/vouchers", body), "Voucher creat.", delegate { _code.Text = ""; Reload(); });
        }
    }
}
