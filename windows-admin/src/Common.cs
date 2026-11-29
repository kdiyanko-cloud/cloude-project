using System;
using System.Collections;
using System.Collections.Generic;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Web.Script.Serialization;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Yoyo Food Admin")]
[assembly: System.Reflection.AssemblyVersion("1.1.0.0")]

namespace YoyoAdmin
{
    /// <summary>Acces comod la JSON-ul primit de la server (dicționare și liste anonime).</summary>
    public class JObj
    {
        public readonly Dictionary<string, object> D;
        public JObj(Dictionary<string, object> d) { D = d ?? new Dictionary<string, object>(); }
        public bool Has(string k) { return D.ContainsKey(k) && D[k] != null; }
        public string S(string k) { return Has(k) ? Convert.ToString(D[k], CultureInfo.InvariantCulture) : ""; }
        public int I(string k) { return (int)L(k); }
        public long L(string k)
        {
            if (!Has(k)) return 0; object v = D[k];
            if (v is string) { long r; return long.TryParse((string)v, NumberStyles.Any, CultureInfo.InvariantCulture, out r) ? r : (long)Dbl(k); }
            return Convert.ToInt64(Math.Round(Convert.ToDecimal(v, CultureInfo.InvariantCulture)));
        }
        public double Dbl(string k)
        {
            if (!Has(k)) return 0; double r;
            return double.TryParse(Convert.ToString(D[k], CultureInfo.InvariantCulture), NumberStyles.Any, CultureInfo.InvariantCulture, out r) ? r : 0;
        }
        public bool B(string k) { return Has(k) && (D[k] is bool ? (bool)D[k] : S(k) == "true"); }
        public JObj O(string k) { return new JObj(Has(k) ? D[k] as Dictionary<string, object> : null); }
        public List<JObj> A(string k) { return Json.ToList(Has(k) ? D[k] : null); }
        public DateTime Date(string k)
        {
            DateTime t; return DateTime.TryParse(S(k), CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out t) ? t.ToLocalTime() : DateTime.MinValue;
        }
    }

    public static class Json
    {
        static JavaScriptSerializer Ser() { return new JavaScriptSerializer { MaxJsonLength = int.MaxValue, RecursionLimit = 64 }; }
        public static object Parse(string s) { try { return Ser().DeserializeObject(s); } catch { return null; } }
        public static JObj Obj(string s) { return new JObj(Parse(s) as Dictionary<string, object>); }
        public static List<JObj> Arr(string s) { return ToList(Parse(s)); }
        public static List<JObj> ToList(object o)
        {
            var l = new List<JObj>(); var a = o as IEnumerable;
            if (a != null && !(o is string) && !(o is IDictionary)) foreach (var x in a) l.Add(new JObj(x as Dictionary<string, object>));
            return l;
        }
        public static string Write(object o) { return Ser().Serialize(o); }
    }

    public static class Money
    {
        /// <summary>Sumele din server sunt în bani (1 leu = 100).</summary>
        public static string Lei(long minor) { return (minor / 100).ToString(CultureInfo.InvariantCulture) + "," + Math.Abs(minor % 100).ToString("00") + " lei"; }
        public static bool TryMinor(string text, out int minor)
        {
            double v; minor = 0;
            if (!double.TryParse((text ?? "").Trim().Replace(',', '.'), NumberStyles.Any, CultureInfo.InvariantCulture, out v) || v < 0) return false;
            minor = (int)Math.Round(v * 100); return true;
        }
    }

    public static class AppInfo
    {
        public static Version V { get { return typeof(AppInfo).Assembly.GetName().Version; } }
        /// <summary>1.2.3 devine 10203, comparabil ca număr cu versionCode din server.</summary>
        public static int VersionCode { get { var v = V; return v.Major * 10000 + v.Minor * 100 + Math.Max(0, v.Build); } }
        public static string VersionName { get { var v = V; return v.Major + "." + v.Minor + "." + Math.Max(0, v.Build); } }
    }

    /// <summary>Setări în %LOCALAPPDATA%\YoyoAdmin. Refresh token-ul e protejat cu DPAPI (doar utilizatorul curent îl poate citi).</summary>
    public class Settings
    {
        public string ServerUrl = "https://yoyo-api.contul-tau.workers.dev";
        public string Phone = "";
        public string DeviceId = Guid.NewGuid().ToString();
        string protectedToken;

        static string FilePath { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "YoyoAdmin", "settings.json"); } }

        public static Settings Load()
        {
            var s = new Settings();
            try
            {
                if (File.Exists(FilePath))
                {
                    var o = Json.Obj(File.ReadAllText(FilePath));
                    if (o.Has("serverUrl")) s.ServerUrl = o.S("serverUrl");
                    s.Phone = o.S("phone"); if (o.Has("deviceId")) s.DeviceId = o.S("deviceId");
                    s.protectedToken = o.Has("token") ? o.S("token") : null;
                }
            }
            catch { }
            return s;
        }

        public void Save()
        {
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(FilePath));
                File.WriteAllText(FilePath, Json.Write(new Dictionary<string, object> { { "serverUrl", ServerUrl }, { "phone", Phone }, { "deviceId", DeviceId }, { "token", protectedToken } }));
            }
            catch { }
        }

        public string RefreshToken
        {
            get
            {
                if (string.IsNullOrEmpty(protectedToken)) return null;
                try { return Encoding.UTF8.GetString(ProtectedData.Unprotect(Convert.FromBase64String(protectedToken), null, DataProtectionScope.CurrentUser)); } catch { return null; }
            }
            set
            {
                if (value == null) { protectedToken = null; return; }
                try { protectedToken = Convert.ToBase64String(ProtectedData.Protect(Encoding.UTF8.GetBytes(value), null, DataProtectionScope.CurrentUser)); }
                catch { protectedToken = null; } // fără DPAPI nu salvăm token-ul în clar
            }
        }
    }

    /// <summary>Culorile Yoyo: Indigo + șofran, colțuri rotunjite.</summary>
    public static class Theme
    {
        public static readonly Color Primary = ColorTranslator.FromHtml("#4F46E5"), Dark = ColorTranslator.FromHtml("#15142B"),
            Accent = ColorTranslator.FromHtml("#FFB020"), Bg = ColorTranslator.FromHtml("#F5F5FA"), Card = Color.White,
            Muted = ColorTranslator.FromHtml("#6B6D80"), Line = ColorTranslator.FromHtml("#E4E4EE"), Danger = ColorTranslator.FromHtml("#C0392B");
        public static Font F(float size, bool bold) { return new Font("Segoe UI", size, bold ? FontStyle.Bold : FontStyle.Regular); }

        public static void Round(Control c, int r)
        {
            Action apply = delegate
            {
                if (c.Width < 4 || c.Height < 4) return;
                var p = new System.Drawing.Drawing2D.GraphicsPath(); int d = r * 2;
                p.AddArc(0, 0, d, d, 180, 90); p.AddArc(c.Width - d - 1, 0, d, d, 270, 90);
                p.AddArc(c.Width - d - 1, c.Height - d - 1, d, d, 0, 90); p.AddArc(0, c.Height - d - 1, d, d, 90, 90); p.CloseAllFigures();
                c.Region = new Region(p);
            };
            c.SizeChanged += delegate { apply(); }; apply();
        }

        public static Button Btn(string text, bool primary, EventHandler click)
        {
            var b = new Button { Text = text, FlatStyle = FlatStyle.Flat, Height = 34, AutoSize = true, Padding = new Padding(14, 0, 14, 0), Font = F(9.5f, true), Cursor = Cursors.Hand, Margin = new Padding(0, 0, 8, 0) };
            b.FlatAppearance.BorderSize = primary ? 0 : 1; b.FlatAppearance.BorderColor = Line;
            b.BackColor = primary ? Primary : Color.White; b.ForeColor = primary ? Color.White : Dark;
            if (click != null) b.Click += click; Round(b, 10); return b;
        }

        public static Label Lbl(string text, float size, bool bold, Color color)
        {
            return new Label { Text = text, Font = F(size, bold), ForeColor = color, AutoSize = true, BackColor = Color.Transparent };
        }

        public static void StyleGrid(DataGridView g)
        {
            g.BackgroundColor = Color.White; g.BorderStyle = BorderStyle.None; g.RowHeadersVisible = false; g.AllowUserToAddRows = false;
            g.AllowUserToDeleteRows = false; g.ReadOnly = true; g.SelectionMode = DataGridViewSelectionMode.FullRowSelect; g.MultiSelect = false;
            g.EnableHeadersVisualStyles = false; g.ColumnHeadersBorderStyle = DataGridViewHeaderBorderStyle.None; g.CellBorderStyle = DataGridViewCellBorderStyle.SingleHorizontal;
            g.GridColor = Line; g.ColumnHeadersHeight = 36; g.RowTemplate.Height = 34; g.Font = F(9.5f, false);
            g.ColumnHeadersDefaultCellStyle.BackColor = Bg; g.ColumnHeadersDefaultCellStyle.ForeColor = Muted; g.ColumnHeadersDefaultCellStyle.Font = F(9f, true);
            g.ColumnHeadersDefaultCellStyle.SelectionBackColor = Bg; g.ColumnHeadersDefaultCellStyle.SelectionForeColor = Muted;
            g.DefaultCellStyle.SelectionBackColor = ColorTranslator.FromHtml("#ECEBFD"); g.DefaultCellStyle.SelectionForeColor = Dark; g.DefaultCellStyle.ForeColor = Dark;
            g.AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill;
        }

        public static Color StatusBg(string s)
        {
            switch (s)
            {
                case "CREATED": return ColorTranslator.FromHtml("#FFF3D6");
                case "ACCEPTED": case "PREPARING": return ColorTranslator.FromHtml("#E6F0FF");
                case "READY_FOR_PICKUP": case "ASSIGNED": return ColorTranslator.FromHtml("#DDF5E6");
                case "PICKED_UP": case "DELIVERING": return ColorTranslator.FromHtml("#ECEBFD");
                case "DELIVERED": return ColorTranslator.FromHtml("#EEEEF2");
                default: return ColorTranslator.FromHtml("#FDE2E2");
            }
        }
        public static string StatusLabel(string s)
        {
            switch (s)
            {
                case "CREATED": return "Creată"; case "ACCEPTED": return "Acceptată"; case "PREPARING": return "În preparare";
                case "READY_FOR_PICKUP": return "Gata de ridicare"; case "ASSIGNED": return "Curier asignat"; case "PICKED_UP": return "Ridicată";
                case "DELIVERING": return "În livrare"; case "DELIVERED": return "Livrată"; case "REJECTED": return "Respinsă"; case "CANCELLED": return "Anulată";
                default: return s;
            }
        }
    }

    /// <summary>Dialoguri mici reutilizabile.</summary>
    public static class Dlg
    {
        public static string Input(IWin32Window owner, string title, string label, string def)
        {
            using (var f = new Form { Text = title, FormBorderStyle = FormBorderStyle.FixedDialog, StartPosition = FormStartPosition.CenterParent, MaximizeBox = false, MinimizeBox = false, ClientSize = new Size(420, 130), Font = Theme.F(9.5f, false), BackColor = Theme.Bg })
            {
                var l = new Label { Text = label, Left = 16, Top = 14, Width = 388, AutoSize = false, Height = 20 };
                var t = new TextBox { Left = 16, Top = 40, Width = 388, Text = def };
                var ok = Theme.Btn("OK", true, null); ok.Left = 228; ok.Top = 82; ok.DialogResult = DialogResult.OK; ok.AutoSize = false; ok.Width = 84;
                var no = Theme.Btn("Renunță", false, null); no.Left = 320; no.Top = 82; no.DialogResult = DialogResult.Cancel; no.AutoSize = false; no.Width = 84;
                f.Controls.AddRange(new Control[] { l, t, ok, no }); f.AcceptButton = ok; f.CancelButton = no;
                return f.ShowDialog(owner) == DialogResult.OK ? t.Text : null;
            }
        }
        public static void Info(IWin32Window o, string m) { MessageBox.Show(o, m, "Yoyo Admin", MessageBoxButtons.OK, MessageBoxIcon.Information); }
        public static void Error(IWin32Window o, string m) { MessageBox.Show(o, m, "Yoyo Admin", MessageBoxButtons.OK, MessageBoxIcon.Warning); }
        public static bool Confirm(IWin32Window o, string m) { return MessageBox.Show(o, m, "Yoyo Admin", MessageBoxButtons.YesNo, MessageBoxIcon.Question) == DialogResult.Yes; }
    }
}
