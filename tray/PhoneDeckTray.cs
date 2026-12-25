// Phone Deck tray icon. Built with the .NET Framework compiler that ships with Windows (see scripts\build-release.ps1).
// It starts the agent if it is not running, shows whether it is, and offers the few things people need:
// open Settings, open the phone panel here, restart, start at login, quit. It never changes settings itself.
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Net;
using System.Windows.Forms;

static class PhoneDeckTray
{
    static readonly string Root = AppDomain.CurrentDomain.BaseDirectory;
    static readonly string Scripts = Path.Combine(Root, "scripts");
    const string Url = "http://127.0.0.1:8765/";
    static NotifyIcon icon;
    static ToolStripMenuItem loginItem;
    static ToolStripMenuItem runItem; // "Stop Phone Deck" while it runs, "Start Phone Deck" while it is stopped
    static bool lastUp;

    [STAThread]
    static void Main()
    {
        bool first;
        using (var one = new System.Threading.Mutex(true, "PhoneDeckTray", out first))
        {
            if (!first) return; // one tray icon per user
            Application.EnableVisualStyles();
            var menu = new ContextMenuStrip();
            menu.Items.Add("Open Settings", null, (s, e) => RunHidden(Path.Combine(Scripts, "settings.cmd"), ""));
            menu.Items.Add("Open the phone panel on this PC", null, (s, e) => Open(Url));
            menu.Items.Add(new ToolStripSeparator());
            runItem = new ToolStripMenuItem("Stop Phone Deck", null, (s, e) => StartOrStop());
            menu.Items.Add(runItem);
            menu.Items.Add("Restart Phone Deck", null, (s, e) => Restart());
            loginItem = new ToolStripMenuItem("Start when I sign in", null, (s, e) => ToggleLogin()) { Checked = StartsAtLogin() };
            menu.Items.Add(loginItem);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add("Quit Phone Deck", null, (s, e) => Quit());

            icon = new NotifyIcon { Icon = Draw(false), Text = "Phone Deck: starting", ContextMenuStrip = menu, Visible = true };
            icon.DoubleClick += (s, e) => RunHidden(Path.Combine(Scripts, "settings.cmd"), "");

            if (!Up()) StartAgent();
            var timer = new Timer { Interval = 4000 };
            timer.Tick += (s, e) => Refresh();
            timer.Start();
            Refresh();
            Application.Run();
            icon.Visible = false;
        }
    }

    /** Is the agent answering on this PC? */
    static bool Up()
    {
        try
        {
            var r = (HttpWebRequest)WebRequest.Create(Url + "manifest.webmanifest");
            r.Timeout = 1500;
            using (var res = (HttpWebResponse)r.GetResponse()) return res.StatusCode == HttpStatusCode.OK;
        }
        catch { return false; }
    }

    static void Refresh()
    {
        bool up = Up();
        if (up == lastUp && icon.Text != "Phone Deck: starting") return;
        lastUp = up;
        var old = icon.Icon;
        icon.Icon = Draw(up);
        icon.Text = up ? "Phone Deck is running" : "Phone Deck is not running";
        runItem.Text = up ? "Stop Phone Deck" : "Start Phone Deck";
        if (old != null) old.Dispose();
    }

    static void StartAgent()
    {
        // run-agent.vbs starts the restart loop with no window, the same way the login shortcut always has
        RunHidden("wscript.exe", "\"" + Path.Combine(Scripts, "run-agent.vbs") + "\"");
    }

    /** Stops the agent (phones lose the panel until it starts again) but keeps this tray icon, so it can start it again. */
    static void StartOrStop()
    {
        runItem.Enabled = false;
        if (Up())
        {
            StopAgent("Stop in the tray menu");
            icon.ShowBalloonTip(3000, "Phone Deck", "Phone Deck is stopped. Phones can't reach this PC until you start it again.", ToolTipIcon.Info);
        }
        else StartAgent();
        System.Threading.Thread.Sleep(1200);
        runItem.Enabled = true;
        Refresh();
    }

    static void Restart()
    {
        StopAgent("Restart in the tray menu");
        System.Threading.Thread.Sleep(1200);
        StartAgent();
    }

    static void Quit()
    {
        StopAgent("Quit in the tray menu");
        icon.Visible = false;
        Application.Exit();
    }

    /** `why` goes into the log, so a stop on purpose can be told apart from a crash. */
    static void StopAgent(string why)
    {
        var ps = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), @"WindowsPowerShell\v1.0\powershell.exe");
        var p = RunHidden(ps, "-NoProfile -ExecutionPolicy Bypass -File \"" + Path.Combine(Scripts, "autostart.ps1") + "\" stop -Why \"" + why + "\"");
        if (p != null) p.WaitForExit(15000);
    }

    static Process RunHidden(string file, string args)
    {
        try { return Process.Start(new ProcessStartInfo(file, args) { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Root }); }
        catch (Exception e) { icon.ShowBalloonTip(4000, "Phone Deck", "Could not start: " + e.Message, ToolTipIcon.Warning); return null; }
    }

    static void Open(string url)
    {
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); } catch { }
    }

    // ---- start at login: a shortcut to this tray app in the user's Startup folder
    static string StartupLink { get { return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Startup), "Phone Deck.lnk"); } }
    static bool StartsAtLogin() { return File.Exists(StartupLink); }

    static void ToggleLogin()
    {
        try
        {
            if (StartsAtLogin()) File.Delete(StartupLink);
            else
            {
                var shell = Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
                var lnk = shell.GetType().InvokeMember("CreateShortcut", System.Reflection.BindingFlags.InvokeMethod, null, shell, new object[] { StartupLink });
                var t = lnk.GetType();
                t.InvokeMember("TargetPath", System.Reflection.BindingFlags.SetProperty, null, lnk, new object[] { Application.ExecutablePath });
                t.InvokeMember("WorkingDirectory", System.Reflection.BindingFlags.SetProperty, null, lnk, new object[] { Root });
                t.InvokeMember("Save", System.Reflection.BindingFlags.InvokeMethod, null, lnk, null);
            }
        }
        catch (Exception e) { icon.ShowBalloonTip(4000, "Phone Deck", "Could not change start at login: " + e.Message, ToolTipIcon.Warning); }
        loginItem.Checked = StartsAtLogin();
    }

    /** The tray mark: a graphite rounded square with a small phone, and a lamp that is orange when running, grey when not. */
    static Icon Draw(bool up)
    {
        using (var b = new Bitmap(32, 32))
        using (var g = Graphics.FromImage(b))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.Clear(Color.Transparent);
            using (var path = Rounded(new Rectangle(1, 1, 30, 30), 8))
            using (var fill = new SolidBrush(Color.FromArgb(0x2a, 0x27, 0x23)))
                g.FillPath(fill, path);
            using (var phone = Rounded(new Rectangle(10, 6, 12, 20), 3))
            using (var pen = new Pen(Color.FromArgb(0xf3, 0xee, 0xe6), 2.2f))
                g.DrawPath(pen, phone);
            using (var lamp = new SolidBrush(up ? Color.FromArgb(0xff, 0x7a, 0x1a) : Color.FromArgb(0x8a, 0x82, 0x77)))
                g.FillEllipse(lamp, 20, 19, 10, 10);
            return Icon.FromHandle(b.GetHicon());
        }
    }

    static GraphicsPath Rounded(Rectangle r, int radius)
    {
        var p = new GraphicsPath();
        int d = radius * 2;
        p.AddArc(r.X, r.Y, d, d, 180, 90);
        p.AddArc(r.Right - d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        p.AddArc(r.X, r.Bottom - d, d, d, 90, 90);
        p.CloseFigure();
        return p;
    }
}
