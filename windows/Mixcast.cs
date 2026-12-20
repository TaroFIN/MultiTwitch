using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

internal static class Mixcast
{
    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        try
        {
            Directory.SetCurrentDirectory(AppDomain.CurrentDomain.BaseDirectory);
            if (!File.Exists(@"dist\index.html") || !File.Exists(@"server\index.js") ||
                !Directory.Exists("node_modules"))
                throw new InvalidOperationException("找不到 Mixcast 的網頁或套件。請將啟動程式放回已建置的專案資料夾。");

            using (var server = StartServer())
            {
                try
                {
                    bool owner;
                    string url = WaitForServer(server, out owner);
                    //OpenPage(url);
                    if (owner) RunTray(server, url);
                }
                finally
                {
                    // The child also receives EOF if Windows closes the launcher.
                    server.StandardInput.Close();
                    server.WaitForExit(3000);
                }
            }
        }
        catch (Exception error)
        {
            MessageBox.Show(error.Message, "Mixcast", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    private static Process StartServer()
    {
        var start = new ProcessStartInfo("node.exe", @"server\index.js --local --desktop") {
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            StandardErrorEncoding = Encoding.UTF8
        };
        try { return Process.Start(start); }
        catch (System.ComponentModel.Win32Exception)
        {
            throw new InvalidOperationException("無法啟動 Node.js，請確認已安裝 Node.js LTS。");
        }
    }

    private static string WaitForServer(Process server, out bool owner)
    {
        string failure = "本機服務無法啟動。";
        server.ErrorDataReceived += (sender, e) => {
            if (!String.IsNullOrWhiteSpace(e.Data)) failure = e.Data;
        };
        server.BeginErrorReadLine();
        string line;
        while ((line = server.StandardOutput.ReadLine()) != null)
        {
            string[] fields = line.Split(' ');
            ushort port;
            if (fields.Length != 2 || !UInt16.TryParse(fields[1], out port) || port == 0) continue;
            if (fields[0] != "READY" && fields[0] != "REUSE") continue;
            owner = fields[0] == "READY";
            return "http://localhost:" + port;
        }
        server.WaitForExit();
        throw new InvalidOperationException(failure);
    }

    private static void OpenPage(string url)
    {
        try { Process.Start(new ProcessStartInfo(url) { UseShellExecute = true }); }
        catch (System.ComponentModel.Win32Exception)
        {
            MessageBox.Show("請在瀏覽器開啟 " + url, "Mixcast");
        }
    }

    private static void RunTray(Process server, string url)
    {
        using (var icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath))
        using (var menu = new ContextMenuStrip())
        using (var tray = new NotifyIcon())
        using (var timer = new Timer { Interval = 2000 })
        {
            menu.Items.Add("開啟 Mixcast", null, (sender, e) => OpenPage(url));
            menu.Items.Add("結束 Mixcast", null, (sender, e) => Application.ExitThread());
            tray.Text = "Mixcast";
            tray.Icon = icon;
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += (sender, e) => OpenPage(url);
            tray.Visible = true;
            timer.Tick += (sender, e) => {
                if (!server.HasExited) return;
                MessageBox.Show("本機服務已停止，請重新開啟 Mixcast。", "Mixcast");
                Application.ExitThread();
            };
            timer.Start();
            Application.Run();
        }
    }
}
