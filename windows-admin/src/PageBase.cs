using System;
using System.Collections.Generic;
using System.Drawing;
using System.Threading.Tasks;
using System.Windows.Forms;

namespace YoyoAdmin
{
    public class Ctx { public Api Api; public Settings Settings; public Realtime Rt; public Form Owner; }

    public class Col { public string Head; public Func<JObj, string> Get; public float Weight = 1; public Col(string h, Func<JObj, string> g, float w) { Head = h; Get = g; Weight = w; } public Col(string h, Func<JObj, string> g) : this(h, g, 1) { } }

    /// <summary>Bază pentru secțiuni: apeluri în fundal cu tratarea erorilor, mesaj de stare, tabel stilizat.</summary>
    public abstract class Page : Panel
    {
        protected readonly Ctx C; readonly Label _status = Theme.Lbl("", 9.5f, false, Theme.Muted);
        protected Page(Ctx c) { C = c; Dock = DockStyle.Fill; BackColor = Theme.Bg; Padding = new Padding(24, 20, 24, 16); Font = Theme.F(9.5f, false); }
        public abstract string Title { get; }
        public abstract void Reload();
        public virtual void OnEvent(string type, JObj data) { }

        protected Label StatusLabel { get { return _status; } }
        protected void Say(string msg, bool error) { _status.ForeColor = error ? Theme.Danger : Theme.Muted; _status.Text = msg; }

        /// <summary>Rulează work în fundal; done pe firul interfeței. Erorile apar în bara de stare.</summary>
        protected void Run<T>(Func<T> work, Action<T> done, string okMsg)
        {
            Say("Se încarcă…", false);
            Task.Run(() =>
            {
                try { var r = work(); BeginInvoke(new Action(() => { try { if (done != null) done(r); Say(okMsg ?? "", false); } catch (Exception e) { Say(e.Message, true); } })); }
                catch (Exception e) { BeginInvoke(new Action(() => Say(e.Message, true))); }
            });
        }
        protected void Do(Action work, string okMsg, Action then)
        {
            Run<object>(() => { work(); return null; }, delegate { if (then != null) then(); }, okMsg);
        }

        protected Control Header(string title, params Control[] actions)
        {
            var p = new Panel { Dock = DockStyle.Top, Height = 52 };
            var t = Theme.Lbl(title, 18, true, Theme.Dark); t.Location = new Point(0, 6); p.Controls.Add(t);
            var fl = new FlowLayoutPanel { Dock = DockStyle.Right, AutoSize = true, FlowDirection = FlowDirection.LeftToRight, WrapContents = false, BackColor = Color.Transparent };
            fl.Controls.AddRange(actions); p.Controls.Add(fl);
            _status.Parent = null; _status.Location = new Point(0, 34); p.Controls.Add(_status);
            return p;
        }

        protected DataGridView Grid(params Col[] cols)
        {
            var g = new DataGridView { Dock = DockStyle.Fill }; Theme.StyleGrid(g);
            foreach (var c in cols) g.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = c.Head, FillWeight = c.Weight * 100, SortMode = DataGridViewColumnSortMode.NotSortable });
            g.Tag = cols; return g;
        }
        protected static void Fill(DataGridView g, List<JObj> rows)
        {
            var cols = (Col[])g.Tag; string sel = null;
            if (g.CurrentRow != null && g.CurrentRow.Tag is JObj) sel = ((JObj)g.CurrentRow.Tag).S("id");
            g.Rows.Clear();
            foreach (var r in rows)
            {
                var vals = new object[cols.Length]; for (int i = 0; i < cols.Length; i++) vals[i] = cols[i].Get(r);
                int ix = g.Rows.Add(vals); g.Rows[ix].Tag = r;
                if (sel != null && r.S("id") == sel) g.CurrentCell = g.Rows[ix].Cells[0];
            }
        }
        protected static JObj Selected(DataGridView g) { return g.CurrentRow == null ? null : g.CurrentRow.Tag as JObj; }

        protected TextBox Field(string label, string def, FlowLayoutPanel host, int width)
        {
            var box = new Panel { Width = width, Height = 58, Margin = new Padding(0, 0, 10, 0), BackColor = Color.Transparent };
            var l = Theme.Lbl(label, 8.5f, true, Theme.Muted); l.Location = new Point(0, 0);
            var t = new TextBox { Left = 0, Top = 22, Width = width - 4, Text = def, BorderStyle = BorderStyle.FixedSingle, Font = Theme.F(10, false) };
            box.Controls.Add(l); box.Controls.Add(t); host.Controls.Add(box); return t;
        }
    }
}
