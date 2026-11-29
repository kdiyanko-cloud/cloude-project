using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Instalare Yoyo Food Admin")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace YoyoInstaller
{
    /// <summary>
    /// Instalare-yoyo.exe: un singur fișier care conține (ca resurse înglobate) aplicația YoyoAdmin.exe și pictograma.
    /// Argumente: /S silențios · /UPDATE actualizare (așteaptă închiderea aplicației, o repornește) · /UNINSTALL · /D=cale
    /// </summary>
    static class Program
    {
        public const string AppName = "Yoyo Food Admin", ExeName = "YoyoAdmin.exe", Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\YoyoFoodAdmin";

        [STAThread]
        static int Main(string[] args)
        {
            bool silent = args.Any(a => a.Equals("/S", StringComparison.OrdinalIgnoreCase)), update = args.Any(a => a.Equals("/UPDATE", StringComparison.OrdinalIgnoreCase)),
                 uninstall = args.Any(a => a.Equals("/UNINSTALL", StringComparison.OrdinalIgnoreCase));
            string dir = args.Where(a => a.StartsWith("/D=", StringComparison.OrdinalIgnoreCase)).Select(a => a.Substring(3).Trim(new[] { '"' })).FirstOrDefault();
            try
            {
                if (!silent) { Application.EnableVisualStyles(); Application.SetCompatibleTextRenderingDefault(false); }
                if (uninstall) return Setup.Uninstall(silent) ? 0 : 1;
                if (dir == null) dir = Setup.InstalledDir() ?? Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "Yoyo Admin");
                if (silent) { Setup.Install(dir, true, true, update, update, null); return 0; }
                Application.Run(new InstallForm(dir)); return 0;
            }
            catch (Exception e)
            {
                if (!silent) MessageBox.Show(e.Message, AppName, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return 2;
            }
        }
    }

    static class Setup
    {
        public static string InstalledDir() { try { using (var k = Registry.CurrentUser.OpenSubKey(Program.Key)) return k == null ? null : k.GetValue("InstallLocation") as string; } catch { return null; } }

        static void Extract(string resource, string to)
        {
            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream(resource))
            {
                if (s == null) throw new InvalidOperationException("Resursa „" + resource + "” lipsește din installer.");
                var tmp = to + ".new"; using (var f = File.Create(tmp)) s.CopyTo(f);
                if (File.Exists(to)) File.Delete(to); File.Move(tmp, to);
            }
        }

        static void CloseRunningApp(string dir)
        {
            var exe = Path.GetFullPath(Path.Combine(dir, Program.ExeName));
            for (int i = 0; i < 40; i++) // așteaptă până la ~20 s să se închidă singură
            {
                var running = Process.GetProcessesByName("YoyoAdmin").Where(p => { try { return string.Equals(p.MainModule.FileName, exe, StringComparison.OrdinalIgnoreCase); } catch { return true; } }).ToList();
                if (running.Count == 0) return; Thread.Sleep(500);
            }
            foreach (var p in Process.GetProcessesByName("YoyoAdmin")) { try { p.Kill(); p.WaitForExit(3000); } catch { } }
        }

        public static void Install(string dir, bool desktop, bool startMenu, bool launch, bool update, Action<int, string> progress)
        {
            Action<int, string> P = (n, m) => { if (progress != null) progress(n, m); };
            P(5, "Pregătesc folderul…"); Directory.CreateDirectory(dir); CloseRunningApp(dir);
            P(25, "Copiez aplicația…"); var exe = Path.Combine(dir, Program.ExeName); Extract("YoyoAdmin.exe", exe);
            P(55, "Copiez pictograma…"); Extract("yoyo.ico", Path.Combine(dir, "yoyo.ico"));
            P(65, "Adaug dezinstalarea…"); var un = Path.Combine(dir, "Dezinstalare.exe"); try { File.Copy(Assembly.GetExecutingAssembly().Location, un, true); } catch { }
            var ver = AssemblyName.GetAssemblyName(exe).Version; string vs = ver.Major + "." + ver.Minor + "." + Math.Max(0, ver.Build);
            P(75, "Creez scurtăturile…");
            var lnkDesktop = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Yoyo Admin.lnk");
            var menuDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Yoyo Food"); var lnkMenu = Path.Combine(menuDir, "Yoyo Admin.lnk");
            if (desktop) Shortcut(lnkDesktop, exe, dir); else TryDelete(lnkDesktop);
            if (startMenu) { Directory.CreateDirectory(menuDir); Shortcut(lnkMenu, exe, dir); Shortcut(Path.Combine(menuDir, "Dezinstalare Yoyo Admin.lnk"), un, dir, "/UNINSTALL"); } else TryDelete(lnkMenu);
            P(90, "Înregistrez în Windows…");
            using (var k = Registry.CurrentUser.CreateSubKey(Program.Key))
            {
                k.SetValue("DisplayName", Program.AppName); k.SetValue("DisplayVersion", vs); k.SetValue("Publisher", "Yoyo Food"); k.SetValue("InstallLocation", dir);
                k.SetValue("DisplayIcon", Path.Combine(dir, "yoyo.ico")); k.SetValue("UninstallString", "\"" + un + "\" /UNINSTALL"); k.SetValue("QuietUninstallString", "\"" + un + "\" /UNINSTALL /S");
                k.SetValue("NoModify", 1, RegistryValueKind.DWord); k.SetValue("NoRepair", 1, RegistryValueKind.DWord); k.SetValue("EstimatedSize", (int)(new FileInfo(exe).Length / 1024), RegistryValueKind.DWord);
            }
            P(100, "Gata.");
            if (launch) { try { Process.Start(new ProcessStartInfo(exe) { WorkingDirectory = dir, UseShellExecute = true }); } catch { } }
        }

        public static bool Uninstall(bool silent)
        {
            var dir = InstalledDir(); if (dir == null) { if (!silent) MessageBox.Show("Yoyo Admin nu pare instalat.", Program.AppName); return false; }
            if (!silent && MessageBox.Show("Dezinstalez Yoyo Food Admin?", Program.AppName, MessageBoxButtons.YesNo, MessageBoxIcon.Question) != DialogResult.Yes) return false;
            CloseRunningApp(dir);
            TryDelete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Yoyo Admin.lnk"));
            try { Directory.Delete(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Yoyo Food"), true); } catch { }
            try { Registry.CurrentUser.DeleteSubKeyTree(Program.Key, false); } catch { }
            var self = Assembly.GetExecutingAssembly().Location; bool fromInstall = self.StartsWith(dir, StringComparison.OrdinalIgnoreCase);
            foreach (var f in new[] { Program.ExeName, "yoyo.ico" }) TryDelete(Path.Combine(dir, f));
            if (fromInstall) // nu se poate șterge singur: un cmd ascuns șterge folderul după ce ieșim
                try { Process.Start(new ProcessStartInfo("cmd.exe", "/c ping 127.0.0.1 -n 3 >nul & rmdir /s /q \"" + dir + "\"") { CreateNoWindow = true, UseShellExecute = false, WindowStyle = ProcessWindowStyle.Hidden }); } catch { }
            else { TryDelete(Path.Combine(dir, "Dezinstalare.exe")); try { Directory.Delete(dir); } catch { } }
            if (!silent) MessageBox.Show("Yoyo Food Admin a fost dezinstalat. Setările tale rămân în %LOCALAPPDATA%\\YoyoAdmin.", Program.AppName);
            return true;
        }

        static void TryDelete(string f) { try { if (File.Exists(f)) File.Delete(f); } catch { } }

        /// <summary>Scurtătură .lnk prin WScript.Shell (late binding, fără referințe COM).</summary>
        static void Shortcut(string lnk, string target, string workDir, string args)
        {
            try
            {
                var t = Type.GetTypeFromProgID("WScript.Shell"); object sh = Activator.CreateInstance(t);
                object sc = t.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, sh, new object[] { lnk });
                var st = sc.GetType(); Action<string, object> set = (n, v) => st.InvokeMember(n, BindingFlags.SetProperty, null, sc, new object[] { v });
                set("TargetPath", target); set("WorkingDirectory", workDir); set("IconLocation", Path.Combine(workDir, "yoyo.ico")); set("Description", "Yoyo Food Admin"); if (args != null) set("Arguments", args);
                st.InvokeMember("Save", BindingFlags.InvokeMethod, null, sc, null);
            }
            catch { /* scurtăturile sunt opționale */ }
        }
        static void Shortcut(string lnk, string target, string workDir) { Shortcut(lnk, target, workDir, null); }
    }

    class InstallForm : Form
    {
        readonly TextBox _path = new TextBox(); readonly CheckBox _desk = new CheckBox { Text = "Pictogramă pe Desktop", Checked = true, AutoSize = true }, _menu = new CheckBox { Text = "Scurtătură în meniul Start", Checked = true, AutoSize = true }, _run = new CheckBox { Text = "Pornește Yoyo Admin la final", Checked = true, AutoSize = true };
        readonly ProgressBar _bar = new ProgressBar { Style = ProgressBarStyle.Continuous, Left = 32, Top = 292, Width = 456, Height = 10, Visible = false }; readonly Label _msg = new Label { Left = 32, Top = 306, Width = 456, Height = 20, ForeColor = Color.FromArgb(0x6B, 0x6D, 0x80) };
        readonly Button _go = new Button(), _cancel = new Button();

        public InstallForm(string dir)
        {
            bool upgrade = Setup.InstalledDir() != null; Color indigo = ColorTranslator.FromHtml("#4F46E5"), dark = ColorTranslator.FromHtml("#15142B"), saffron = ColorTranslator.FromHtml("#FFB020");
            Text = "Instalare Yoyo Food Admin"; ClientSize = new Size(520, 400); FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen; Font = new Font("Segoe UI", 9.5f); BackColor = Color.White;
            try { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath); } catch { }
            var head = new Panel { Dock = DockStyle.Top, Height = 92, BackColor = dark };
            head.Controls.Add(new Label { Text = "yoyo", Font = new Font("Segoe UI", 24, FontStyle.Bold), ForeColor = Color.White, AutoSize = true, Left = 28, Top = 14, BackColor = Color.Transparent });
            head.Controls.Add(new Label { Text = upgrade ? "ACTUALIZARE · FOOD ADMIN" : "INSTALARE · FOOD ADMIN", Font = new Font("Segoe UI", 8.5f, FontStyle.Bold), ForeColor = saffron, AutoSize = true, Left = 31, Top = 62, BackColor = Color.Transparent });
            Controls.Add(head);
            Controls.Add(new Label { Text = upgrade ? "Yoyo Admin e deja instalat. Continuă ca să îl actualizezi la această versiune." : "Aplicația de administrare pentru dezvoltator: comenzi live, curieri, restaurante, tarife și actualizările aplicațiilor Android.", Left = 32, Top = 108, Width = 456, Height = 48 });
            Controls.Add(new Label { Text = "Folder de instalare", Left = 32, Top = 166, AutoSize = true, Font = new Font("Segoe UI", 8.5f, FontStyle.Bold), ForeColor = Color.FromArgb(0x6B, 0x6D, 0x80) });
            _path.Text = dir; _path.SetBounds(32, 186, 364, 26); _path.ReadOnly = upgrade; Controls.Add(_path);
            var br = new Button { Text = "Alege…", Left = 404, Top = 184, Width = 84, Height = 30, Enabled = !upgrade, FlatStyle = FlatStyle.System }; br.Click += delegate { using (var d = new FolderBrowserDialog()) if (d.ShowDialog(this) == DialogResult.OK) _path.Text = Path.Combine(d.SelectedPath, "Yoyo Admin"); }; Controls.Add(br);
            _desk.Location = new Point(32, 226); _menu.Location = new Point(32, 250); _run.Location = new Point(32, 274); Controls.AddRange(new Control[] { _desk, _menu, _run, _bar, _msg });
            Action<Button, string, bool, int> style = (b, t, prim, x) => { b.Text = t; b.FlatStyle = FlatStyle.Flat; b.SetBounds(x, 346, 140, 38); b.Font = new Font("Segoe UI", 10, FontStyle.Bold); b.FlatAppearance.BorderColor = Color.FromArgb(0xE4, 0xE4, 0xEE); b.FlatAppearance.BorderSize = prim ? 0 : 1; b.BackColor = prim ? indigo : Color.White; b.ForeColor = prim ? Color.White : dark; b.Cursor = Cursors.Hand; };
            style(_go, upgrade ? "Actualizează" : "Instalează", true, 348); style(_cancel, "Renunță", false, 200); Controls.Add(_go); Controls.Add(_cancel); AcceptButton = _go; CancelButton = _cancel;
            _cancel.Click += delegate { Close(); };
            _go.Click += delegate { Go(upgrade); };
        }

        void Go(bool upgrade)
        {
            _go.Enabled = _cancel.Enabled = false; _bar.Visible = true; string dir = _path.Text.Trim(); bool d = _desk.Checked, m = _menu.Checked, r = _run.Checked;
            var th = new Thread(() =>
            {
                try
                {
                    Setup.Install(dir, d, m, r, upgrade, (p, t) => BeginInvoke(new Action(() => { _bar.Value = p; _msg.Text = t; })));
                    BeginInvoke(new Action(() => { MessageBox.Show(this, upgrade ? "Yoyo Admin a fost actualizat." : "Yoyo Admin a fost instalat.", "Instalare Yoyo Food Admin", MessageBoxButtons.OK, MessageBoxIcon.Information); Close(); }));
                }
                catch (Exception e) { BeginInvoke(new Action(() => { MessageBox.Show(this, "Instalarea a eșuat: " + e.Message, "Instalare Yoyo Food Admin", MessageBoxButtons.OK, MessageBoxIcon.Error); _go.Enabled = _cancel.Enabled = true; })); }
            }) { IsBackground = true }; th.SetApartmentState(ApartmentState.STA); th.Start();
        }
    }
}
