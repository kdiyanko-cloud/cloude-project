using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace YoyoAdmin
{
    static class Program
    {
        [STAThread]
        static void Main()
        {
            bool created; var mutex = new Mutex(true, "Yoyo.Admin.SingleInstance", out created);
            if (!created) return; // o singură instanță; installerul o așteaptă să se închidă
            Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false);
            Application.ThreadException += (s, e) => MessageBox.Show(e.Exception.Message, "Yoyo Admin", MessageBoxButtons.OK, MessageBoxIcon.Error);
            Application.Run(new MainForm());
            GC.KeepAlive(mutex);
        }
    }

    public class MainForm : Form
    {
        readonly Settings _s = Settings.Load(); readonly Api _api; Realtime _rt; readonly Ctx _c = new Ctx();
        readonly Panel _content = new Panel { Dock = DockStyle.Fill, BackColor = Theme.Bg }, _nav = new Panel { Dock = DockStyle.Left, Width = 224, BackColor = Theme.Dark };
        readonly Label _conn = Theme.Lbl("● deconectat", 9, true, Color.Gray), _user = Theme.Lbl("", 9.5f, false, Color.FromArgb(200, 255, 255, 255));
        readonly List<Page> _pages = new List<Page>(); readonly List<Button> _navBtns = new List<Button>(); Page _current;
        Panel _login;
        TextBox _url, _phone, _pass; Label _err;

        public MainForm()
        {
            Text = "Yoyo Food Admin"; Size = new Size(1360, 820); MinimumSize = new Size(1100, 680); StartPosition = FormStartPosition.CenterScreen; BackColor = Theme.Bg; Font = Theme.F(9.5f, false);
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            _api = new Api(_s); _c.Api = _api; _c.Settings = _s; _c.Owner = this;
            _api.SessionExpired += delegate { if (IsHandleCreated) BeginInvoke(new Action(SignOut)); };
            BuildShell(); BuildLogin();
            Shown += delegate { Resume(); };
            FormClosing += delegate { if (_rt != null) _rt.Stop(); };
        }

        void BuildShell()
        {
            var logo = Theme.Lbl("yoyo", 22, true, Color.White); logo.Location = new Point(22, 20); var sub = Theme.Lbl("FOOD · ADMIN", 8.5f, true, Theme.Accent); sub.Location = new Point(25, 58);
            _nav.Controls.Add(logo); _nav.Controls.Add(sub);
            _c.Rt = null;
            _pages.Add(new OrdersPage(_c)); _pages.Add(new CouriersPage(_c)); _pages.Add(new RestaurantsPage(_c)); _pages.Add(new ApprovalsPage(_c));
            _pages.Add(new PricingPage(_c)); _pages.Add(new VouchersPage(_c)); _pages.Add(new UpdatesPage(_c));
            int y = 100;
            foreach (var p in _pages)
            {
                var page = p; var b = new Button { Text = "   " + page.Title, TextAlign = ContentAlignment.MiddleLeft, FlatStyle = FlatStyle.Flat, ForeColor = Color.White, BackColor = Theme.Dark, Font = Theme.F(10.5f, true), Left = 12, Top = y, Width = 200, Height = 42, Cursor = Cursors.Hand };
                b.FlatAppearance.BorderSize = 0; b.FlatAppearance.MouseOverBackColor = Color.FromArgb(40, 38, 90); Theme.Round(b, 12); b.Click += delegate { ShowPage(page); };
                _nav.Controls.Add(b); _navBtns.Add(b); y += 46;
            }
            _conn.Location = new Point(22, 740); _user.Location = new Point(22, 716); _conn.Anchor = _user.Anchor = AnchorStyles.Left | AnchorStyles.Bottom;
            var ver = Theme.Lbl("v" + AppInfo.VersionName, 8.5f, false, Color.FromArgb(130, 255, 255, 255)); ver.Location = new Point(22, 692); ver.Anchor = AnchorStyles.Left | AnchorStyles.Bottom;
            _nav.Controls.Add(_conn); _nav.Controls.Add(_user); _nav.Controls.Add(ver);
            var out_ = new Button { Text = "Deconectare", FlatStyle = FlatStyle.Flat, ForeColor = Color.White, BackColor = Color.FromArgb(40, 38, 90), Left = 12, Width = 200, Height = 34, Top = 650, Anchor = AnchorStyles.Left | AnchorStyles.Bottom, Cursor = Cursors.Hand }; out_.FlatAppearance.BorderSize = 0; Theme.Round(out_, 10); out_.Click += delegate { SignOut(); };
            _nav.Controls.Add(out_);
            Controls.Add(_content); Controls.Add(_nav);
        }

        void BuildLogin()
        {
            _login = new Panel { Dock = DockStyle.Fill, BackColor = Theme.Dark };
            var card = new Panel { Width = 420, Height = 430, BackColor = Color.White }; Theme.Round(card, 24);
            var t = Theme.Lbl("Bun venit în Yoyo Admin", 17, true, Theme.Dark); t.Location = new Point(30, 28);
            var st = Theme.Lbl("Autentificare dezvoltator / administrator", 9.5f, false, Theme.Muted); st.Location = new Point(32, 64);
            int y = 100; Func<string, string, bool, TextBox> fld = (lbl, val, pw) =>
            {
                var l = Theme.Lbl(lbl, 8.5f, true, Theme.Muted); l.Location = new Point(32, y); card.Controls.Add(l);
                var tb = new TextBox { Left = 32, Top = y + 20, Width = 356, Font = Theme.F(11, false), Text = val, UseSystemPasswordChar = pw, BorderStyle = BorderStyle.FixedSingle }; card.Controls.Add(tb); y += 64; return tb;
            };
            _url = fld("Adresa serverului", _s.ServerUrl, false); _phone = fld("Telefon", _s.Phone, false); _pass = fld("Parolă", "", true);
            _err = Theme.Lbl("", 9, false, Theme.Danger); _err.MaximumSize = new Size(356, 40); _err.Location = new Point(32, y - 4);
            var go = Theme.Btn("Intră", true, delegate { DoLogin(); }); go.AutoSize = false; go.Size = new Size(356, 44); go.Location = new Point(32, 350); go.Font = Theme.F(11, true);
            card.Controls.AddRange(new Control[] { t, st, _err, go }); AcceptButton = go;
            _login.Controls.Add(card); _login.Resize += delegate { card.Location = new Point((_login.Width - card.Width) / 2, Math.Max(20, (_login.Height - card.Height) / 2)); };
            Controls.Add(_login); _login.BringToFront(); _nav.Visible = false;
        }

        void Resume()
        {
            Task.Run(() => { bool ok = false; try { ok = _api.TryResume(); } catch { } if (ok) BeginInvoke(new Action(EnterApp)); else BeginInvoke(new Action(() => _pass.Focus())); });
        }

        void DoLogin()
        {
            _err.Text = ""; var url = _url.Text.Trim(); Uri u;
            if (!Uri.TryCreate(url, UriKind.Absolute, out u) || (u.Scheme != "http" && u.Scheme != "https")) { _err.Text = "Adresa serverului nu e validă (ex.: https://yoyo-api.contul-tau.workers.dev)."; return; }
            _s.ServerUrl = url; var phone = _phone.Text.Trim(); var pass = _pass.Text; _login.Enabled = false;
            Task.Run(() =>
            {
                try { _api.Login(phone, pass); BeginInvoke(new Action(() => { _login.Enabled = true; _pass.Text = ""; EnterApp(); })); }
                catch (Exception e) { BeginInvoke(new Action(() => { _login.Enabled = true; _err.Text = e is ApiException && ((ApiException)e).Status == 403 ? "Acest cont nu este de administrator." : e.Message; })); }
            });
        }

        void EnterApp()
        {
            _login.Visible = false; _nav.Visible = true; _user.Text = _api.UserName; _s.Save();
            if (_rt != null) _rt.Stop();
            _rt = new Realtime(_api, _s); _c.Rt = _rt;
            _rt.Event += (t, d) => { foreach (var p in _pages) p.OnEvent(t, d); };
            _rt.Connection += on => { _conn.Text = on ? "● conectat live" : "● se reconectează…"; _conn.ForeColor = on ? Color.FromArgb(80, 220, 140) : Theme.Accent; };
            _rt.Start(); ShowPage(_pages[0]); CheckSelfUpdate();
        }

        void SignOut()
        {
            if (_rt != null) _rt.Stop(); _api.Logout(); _login.Visible = true; _nav.Visible = false; _login.BringToFront(); _conn.Text = "● deconectat"; _conn.ForeColor = Color.Gray;
        }

        void ShowPage(Page p)
        {
            if (_current != null) _content.Controls.Remove(_current);
            _current = p; _content.Controls.Add(p);
            for (int i = 0; i < _pages.Count; i++) { _navBtns[i].BackColor = _pages[i] == p ? Theme.Primary : Theme.Dark; }
            p.Reload();
        }

        // ── auto-actualizare: Admin se actualizează din secțiunea Actualizări a propriului server ──
        void CheckSelfUpdate()
        {
            Task.Run(() =>
            {
                JObj info; try { info = _api.CheckUpdate(); } catch { return; }
                if (!info.B("available") && !info.B("mandatory")) return;
                BeginInvoke(new Action(() =>
                {
                    bool must = info.B("mandatory");
                    var msg = "Există o versiune nouă de Yoyo Admin: " + info.S("versionName") + "\r\n\r\n" + info.S("releaseNotes") + "\r\n\r\n" + (must ? "Actualizarea este obligatorie." : "Actualizez acum?");
                    if (must) MessageBox.Show(this, msg, "Actualizare obligatorie", MessageBoxButtons.OK, MessageBoxIcon.Information);
                    else if (!Dlg.Confirm(this, msg)) return;
                    InstallUpdate(info);
                }));
            });
        }

        void InstallUpdate(JObj info)
        {
            var url = info.S("downloadUrl"); var sha = info.S("sha256"); if (url == "" || sha == "") { Dlg.Error(this, "Serverul nu a trimis fișierul de actualizare."); return; }
            var file = Path.Combine(Path.GetTempPath(), "Instalare-yoyo-" + info.S("versionName") + ".exe"); Text = "Yoyo Food Admin — se descarcă actualizarea…";
            Task.Run(() =>
            {
                try
                {
                    _api.Download(url, file, p => BeginInvoke(new Action(() => Text = "Yoyo Food Admin — descărcare " + p + "%")));
                    if (!string.Equals(Api.Sha256(file), sha, StringComparison.OrdinalIgnoreCase)) { File.Delete(file); throw new Exception("Fișier corupt (SHA-256 diferit). Încearcă din nou."); }
                    BeginInvoke(new Action(() => { Process.Start(new ProcessStartInfo(file, "/S /UPDATE") { UseShellExecute = true }); Application.Exit(); }));
                }
                catch (Exception e) { BeginInvoke(new Action(() => { Text = "Yoyo Food Admin"; Dlg.Error(this, "Actualizarea a eșuat: " + e.Message); })); }
            });
        }
    }
}
