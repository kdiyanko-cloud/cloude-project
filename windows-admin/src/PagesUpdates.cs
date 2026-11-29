using System;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Windows.Forms;

namespace YoyoAdmin
{
    /// <summary>Secțiunea Actualizări: de aici dezvoltatorul controlează aplicațiile Client, Curier, Restaurant și Admin.</summary>
    public class UpdatesPage : Page
    {
        static readonly string[][] Apps = { new[] { "COURIER", "Curier (Android)" }, new[] { "RESTAURANT", "Restaurant (tabletă)" }, new[] { "CUSTOMER", "Client (Android)" }, new[] { "ADMIN", "Admin Windows" } };
        readonly ComboBox _app; readonly DataGridView _rel, _dev; readonly Label _dist = Theme.Lbl("", 9.5f, false, Theme.Muted);
        readonly CheckBox _maint = new CheckBox { Text = "Mod mentenanță (utilizatorii văd ecranul de mentenanță)", AutoSize = true, Font = Theme.F(10, true) };
        readonly TextBox _maintMsg = new TextBox { Width = 520, BorderStyle = BorderStyle.FixedSingle }, _cfg = new TextBox { Multiline = true, Dock = DockStyle.Fill, Font = new Font("Consolas", 10), ScrollBars = ScrollBars.Vertical, AcceptsReturn = true };
        string Code { get { return Apps[_app.SelectedIndex][0]; } }
        public override string Title { get { return "Actualizări"; } }

        public UpdatesPage(Ctx c) : base(c)
        {
            _app = new ComboBox { DropDownStyle = ComboBoxStyle.DropDownList, Width = 190, Font = Theme.F(10.5f, true) }; foreach (var a in Apps) _app.Items.Add(a[1]); _app.SelectedIndex = 0; _app.SelectedIndexChanged += delegate { Reload(); };
            var top = Header("Actualizări", _app, Theme.Btn("Încarcă versiune nouă…", true, delegate { Upload(); }), Theme.Btn("Reîncarcă", false, delegate { Reload(); }));
            _rel = Grid(new Col("Versiune", r => r.S("versionName") + " (" + r.S("versionCode") + ")", 1.1f), new Col("Stare", r => !r.B("isActive") ? "Retrasă" : r.I("rolloutPercent") < 100 ? "Lansare " + r.I("rolloutPercent") + "%" : "Activă", 0.8f),
                new Col("Minim suportat", r => r.S("minSupportedVersionCode"), 0.8f), new Col("Mărime", r => (r.L("sizeBytes") / 1048576.0).ToString("0.0", CultureInfo.InvariantCulture) + " MB", 0.6f),
                new Col("Publicată", r => r.Date("createdAt").ToString("dd.MM.yyyy HH:mm"), 1f), new Col("Note", r => r.S("releaseNotes"), 2f));
            _rel.Dock = DockStyle.Fill;
            var acts = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 46, Padding = new Padding(0, 8, 0, 0), BackColor = Color.Transparent };
            acts.Controls.Add(Theme.Btn("Setează lansarea (%)", false, delegate { Rollout(); })); acts.Controls.Add(Theme.Btn("Forțează actualizarea", false, delegate { Force(); })); acts.Controls.Add(Theme.Btn("Retrage / reactivează", false, delegate { Toggle(); }));
            var upper = new Panel { Dock = DockStyle.Fill }; upper.Controls.Add(_rel); upper.Controls.Add(acts);

            var tabs = new TabControl { Dock = DockStyle.Fill, Font = Theme.F(9.5f, false) };
            var tDev = new TabPage("Dispozitive"); _dev = Grid(new Col("Dispozitiv", r => r.S("deviceId").Length > 8 ? r.S("deviceId").Substring(0, 8) : r.S("deviceId"), 0.7f), new Col("Versiune", r => r.S("versionName") + " (" + r.S("versionCode") + ")"), new Col("Model", r => r.S("model"), 1.2f),
                new Col("Stare", r => r.B("online") ? "online" : r.Date("lastSeenAt").ToString("dd.MM HH:mm"), 0.8f)); _dev.Dock = DockStyle.Fill;
            _dist.Dock = DockStyle.Bottom; _dist.AutoSize = false; _dist.Height = 24; tDev.Controls.Add(_dev); tDev.Controls.Add(_dist);
            var dBtn = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 44, Padding = new Padding(0, 6, 0, 0) }; dBtn.Controls.Add(Theme.Btn("Trimite „verifică actualizări” dispozitivului ales", false, delegate { var d = Selected(_dev); if (d != null) Command("CHECK_UPDATE", d.S("deviceId"), "Dispozitivul verifică acum actualizările."); })); tDev.Controls.Add(dBtn);

            var tCfg = new TabPage("Configurare la distanță"); var cTop = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 80, Padding = new Padding(8, 8, 0, 0), FlowDirection = FlowDirection.TopDown };
            var mrow = new FlowLayoutPanel { AutoSize = true }; mrow.Controls.Add(_maintMsg); mrow.Controls.Add(Theme.Btn("Salvează mentenanța", true, delegate { SaveMaint(); }));
            cTop.Controls.Add(_maint); cTop.Controls.Add(mrow);
            var cBot = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 46, Padding = new Padding(0, 8, 0, 0) }; cBot.Controls.Add(Theme.Btn("Salvează și trimite configurarea (JSON)", true, delegate { SaveCfg(); }));
            tCfg.Controls.Add(_cfg); tCfg.Controls.Add(cBot); tCfg.Controls.Add(cTop);

            var tCmd = new TabPage("Comenzi către aplicație"); var cf = new FlowLayoutPanel { Dock = DockStyle.Fill, Padding = new Padding(12), FlowDirection = FlowDirection.TopDown };
            cf.Controls.Add(Theme.Lbl("Se aplică tuturor dispozitivelor aplicației alese, în timp real.", 9.5f, false, Theme.Muted));
            cf.Controls.Add(Theme.Btn("Toate verifică actualizările acum", false, delegate { Command("CHECK_UPDATE", null, "Toate dispozitivele verifică acum actualizările."); }));
            cf.Controls.Add(Theme.Btn("Retrimite configurarea", false, delegate { Command("RELOAD_CONFIG", null, "Configurarea a fost retrimisă."); }));
            cf.Controls.Add(Theme.Btn("Deconectează toți utilizatorii", false, delegate { if (Dlg.Confirm(C.Owner, "Deconectez TOȚI utilizatorii aplicației „" + Apps[_app.SelectedIndex][1] + "”?")) Command("LOGOUT", null, "Toți utilizatorii au fost deconectați."); }));
            tCmd.Controls.Add(cf);
            tabs.TabPages.AddRange(new[] { tDev, tCfg, tCmd });

            var split = new SplitContainer { Dock = DockStyle.Fill, Orientation = Orientation.Horizontal, SplitterWidth = 8, BackColor = Theme.Bg }; split.Panel1.Controls.Add(upper); split.Panel2.Controls.Add(tabs);
            split.SizeChanged += delegate { if (split.Height > 400) split.SplitterDistance = split.Height * 42 / 100; };
            Controls.Add(split); Controls.Add(top);
        }

        public override void Reload()
        {
            var app = Code;
            Run(() => new object[] { C.Api.GetA("/api/v1/admin/releases?app=" + app), C.Api.GetA("/api/v1/admin/devices?app=" + app), C.Api.GetA("/api/v1/admin/devices/distribution"), C.Api.GetO("/api/v1/admin/remote-config/" + app) }, r =>
            {
                Fill(_rel, (List<JObj>)r[0]); Fill(_dev, (List<JObj>)r[1]);
                var d = ((List<JObj>)r[2]).Where(x => x.S("app") == app).Select(x => "versiunea " + x.S("versionCode") + ": " + x.S("devices") + " disp.").ToArray();
                _dist.Text = d.Length == 0 ? "Niciun dispozitiv înregistrat încă." : "Distribuție: " + string.Join(" · ", d);
                var cfg = (JObj)r[3]; _maint.Checked = cfg.B("maintenance"); _maintMsg.Text = cfg.S("maintenanceMessage");
                _cfg.Text = PrettyJson(cfg.D);
            }, "Actualizat " + DateTime.Now.ToString("HH:mm:ss"));
        }

        static string PrettyJson(Dictionary<string, object> d)
        {
            var parts = d.Where(kv => kv.Key != "maintenance" && kv.Key != "maintenanceMessage").Select(kv => "  " + Json.Write(kv.Key) + ": " + Json.Write(kv.Value));
            return "{\r\n" + string.Join(",\r\n", parts.ToArray()) + "\r\n}";
        }

        void Command(string cmd, string deviceId, string ok)
        {
            var body = new Dictionary<string, object> { { "command", cmd } }; if (deviceId != null) body["deviceId"] = deviceId; var app = Code;
            Do(() => C.Api.Post("/api/v1/admin/apps/" + app + "/commands", body), ok, null);
        }

        void SaveMaint()
        {
            var app = Code; var m = _maint.Checked; var msg = _maintMsg.Text;
            Do(() => C.Api.Put("/api/v1/admin/remote-config/" + app, new Dictionary<string, object> { { "maintenance", m }, { "maintenanceMessage", msg } }), m ? "Mentenanța e pornită." : "Mentenanța e oprită.", Reload);
        }

        void SaveCfg()
        {
            var parsed = Json.Parse(_cfg.Text) as Dictionary<string, object>; if (parsed == null) { Dlg.Error(C.Owner, "Configurarea nu este JSON valid (un obiect cu acolade)."); return; }
            parsed["maintenance"] = _maint.Checked; parsed["maintenanceMessage"] = _maintMsg.Text; var app = Code;
            Do(() => C.Api.Put("/api/v1/admin/remote-config/" + app, parsed), "Configurare salvată și trimisă aplicațiilor.", Reload);
        }

        void Rollout()
        {
            var r = Selected(_rel); if (r == null) return;
            var t = Dlg.Input(C.Owner, "Lansare treptată", "Procent de dispozitive care primesc versiunea " + r.S("versionName") + " (0–100):", r.S("rolloutPercent")); if (t == null) return;
            int p; if (!int.TryParse(t.Trim(), out p) || p < 0 || p > 100) { Dlg.Error(C.Owner, "Introdu un număr între 0 și 100."); return; }
            Do(() => C.Api.Patch("/api/v1/admin/releases/" + r.S("id"), new Dictionary<string, object> { { "rolloutPercent", p } }), "Lansare setată la " + p + "%.", Reload);
        }

        void Force()
        {
            var r = Selected(_rel); if (r == null) return;
            if (!Dlg.Confirm(C.Owner, "Fac versiunea " + r.S("versionName") + " obligatorie? Toți utilizatorii cu versiuni mai vechi vor fi blocați până actualizează.")) return;
            Do(() => C.Api.Post("/api/v1/admin/releases/" + r.S("id") + "/force", null), "Actualizarea este acum obligatorie.", Reload);
        }

        void Toggle()
        {
            var r = Selected(_rel); if (r == null) return; bool act = r.B("isActive");
            Do(() => C.Api.Patch("/api/v1/admin/releases/" + r.S("id"), new Dictionary<string, object> { { "isActive", !act } }), act ? "Versiunea a fost retrasă." : "Versiunea a fost reactivată.", Reload);
        }

        void Upload()
        {
            var app = Code; var label = Apps[_app.SelectedIndex][1];
            using (var f = new Form { Text = "Versiune nouă — " + label, FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent, MaximizeBox = false, MinimizeBox = false, ClientSize = new Size(560, 400), Font = Theme.F(9.5f, false), BackColor = Theme.Bg })
            {
                var fl = new FlowLayoutPanel { Dock = DockStyle.Fill, WrapContents = true, Padding = new Padding(16) };
                var path = Field("Fișier " + (app == "ADMIN" ? "(Instalare-yoyo.exe)" : "(.apk)") + " sau link https către el", "", fl, 420); var pick = Theme.Btn("Alege…", false, null); pick.Margin = new Padding(0, 22, 0, 0);
                pick.Click += delegate { using (var d = new OpenFileDialog { Filter = app == "ADMIN" ? "Executabil (*.exe)|*.exe" : "Android (*.apk)|*.apk", Title = "Alege fișierul" }) if (d.ShowDialog(f) == DialogResult.OK) path.Text = d.FileName; };
                fl.Controls.Add(pick);
                var vc = Field("versionCode (ex. 10203 = 1.2.3)", "", fl, 250); var vn = Field("Nume versiune (ex. 1.2.3)", "", fl, 250);
                var min = Field("Minim suportat (versionCode, 0 = fără forțare)", "0", fl, 250); var ro = Field("Lansare inițială (%)", "100", fl, 250);
                var notes = Field("Ce e nou (afișat utilizatorilor)", "", fl, 520); notes.Multiline = true; notes.Height = 70; notes.Parent.Height = 100;
                var ok = Theme.Btn("Publică", true, null); ok.DialogResult = DialogResult.None; var no = Theme.Btn("Renunță", false, null); no.DialogResult = DialogResult.Cancel; fl.Controls.Add(ok); fl.Controls.Add(no);
                f.Controls.Add(fl); f.CancelButton = no;
                ok.Click += delegate
                {
                    int code, mn, rp;
                    var src = path.Text.Trim(); bool link = src.StartsWith("https://", StringComparison.OrdinalIgnoreCase);
                    if (!link && !File.Exists(src)) { Dlg.Error(f, "Alege fișierul de publicat sau lipește un link https."); return; }
                    if (!int.TryParse(vc.Text, out code) || code < 1 || !int.TryParse(min.Text, out mn) || mn < 0 || !int.TryParse(ro.Text, out rp) || rp < 0 || rp > 100) { Dlg.Error(f, "versionCode, minimul suportat și procentul trebuie să fie numere valide."); return; }
                    if (vn.Text.Trim().Length == 0) { Dlg.Error(f, "Completează numele versiunii."); return; }
                    f.DialogResult = DialogResult.OK;
                    var file = src; var name = vn.Text.Trim(); var nt = notes.Text.Trim();
                    if (link)
                    {
                        Say("Se verifică linkul (descărcare pentru SHA-256)…", false);
                        Do(() => C.Api.PublishExternal(app, code, name, nt, mn, rp, file), "Versiunea " + name + " a fost publicată (link extern, SHA-256 verificat).", Reload);
                    }
                    else
                    {
                        Say("Se încarcă " + Path.GetFileName(file) + " (" + (new FileInfo(file).Length / 1048576) + " MB)…", false);
                        Do(() => C.Api.UploadRelease(app, code, name, nt, mn, rp, file), "Versiunea " + name + " a fost publicată (SHA-256 verificat de R2).", Reload);
                    }
                };
                f.ShowDialog(C.Owner);
            }
        }
    }
}
