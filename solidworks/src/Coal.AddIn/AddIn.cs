using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Coal.Design;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using Newtonsoft.Json;
using Xarial.XCad.Base.Attributes;
using Xarial.XCad.SolidWorks;

namespace Coal.AddIn
{
    /// <summary>COAL in SolidWorks: it starts with SolidWorks and adds one panel (docs/solidworks.md#the-panel).</summary>
    [ComVisible(true), Guid("6F0E7C52-6D0B-4B0E-9E43-6C1B0C0A1D26")]
    [DisplayName("COAL"), Description("COAL's panel: design with the assistant, and keep your files by project")]
    public class CoalAddIn : SwAddInEx
    {
        public override void OnConnect()
        {
            try
            {
                var pane = this.CreateTaskPane<Panel>();
                pane.Control.Start(new Actions(Application.Sw));
            }
            catch (Exception e)
            {
                // Never keep SolidWorks from starting.
                Files.Log($"The panel did not start: {e}");
            }
        }
    }

    /// <summary>The picture on COAL's tab. xCAD takes white for see-through, so its letter is a hair off white.</summary>
    internal static class Pictures
    {
        internal static byte[] Tab
        {
            get
            {
                using (var from = typeof(Pictures).Assembly.GetManifestResourceStream("Coal.AddIn.tab.png")!)
                using (var bytes = new MemoryStream())
                {
                    from.CopyTo(bytes);
                    return bytes.ToArray();
                }
            }
        }
    }

    /// <summary>
    /// The panel's window: a page of COAL's website and nothing else. It listens only to that
    /// website's own address, and any other link opens in the ordinary browser.
    /// </summary>
    [ComVisible(true), ProgId("Coal.Panel"), Guid("0D0C0D53-9B0C-4E0F-8C7B-52C62B0C1B8E")]
    [DisplayName("COAL"), Icon(typeof(Pictures), nameof(Pictures.Tab))]
    public class Panel : UserControl
    {
        private readonly WebView2 view = new WebView2 { Dock = DockStyle.Fill };
        /// <summary>WinForms' own way back to this thread, which is SolidWorks'.</summary>
        private readonly SynchronizationContext own = new WindowsFormsSynchronizationContext();

        public Panel() => Controls.Add(view);

        public async void Start(Actions actions)
        {
            var home = new Home(Bring);
            SynchronizationContext.SetSynchronizationContext(home);
            try
            {
                var address = Files.PanelAddress();
                var environment = await CoreWebView2Environment.CreateAsync(null, Files.BrowserFolder);
                await view.EnsureCoreWebView2Async(environment);
                var web = view.CoreWebView2;
                var bridge = new Bridge(actions, web.PostWebMessageAsJson, home);
                web.Settings.AreDevToolsEnabled = false;
                web.Settings.IsPasswordAutosaveEnabled = false;
                bool Ours(string uri) =>
                    Uri.TryCreate(uri, UriKind.Absolute, out var u) && u.GetLeftPart(UriPartial.Authority) == address.GetLeftPart(UriPartial.Authority);
                web.NavigationStarting += (_, e) =>
                {
                    if (Ours(e.Uri)) return;
                    e.Cancel = true;
                    Outside(e.Uri);
                };
                web.NewWindowRequested += (_, e) =>
                {
                    e.Handled = true;
                    Outside(e.Uri);
                };
                web.WebMessageReceived += (_, e) =>
                {
                    if (Ours(e.Source)) _ = bridge.Take(e.WebMessageAsJson);
                    else actions.Log($"A message from {e.Source} was not listened to.");
                };
                web.Navigate(address.ToString());
                actions.Log($"The panel opened {address.Host}");
            }
            catch (Exception e)
            {
                Files.Log($"The panel did not open: {e}");
                Controls.Clear();
                Controls.Add(new Label
                {
                    Dock = DockStyle.Fill,
                    Padding = new Padding(12),
                    Text = e is DesignException ? e.Message : $"COAL’s panel could not open. Close SolidWorks and start it again. If it stays so, please send us this file: {Files.LogFile}",
                });
            }
        }

        /// <summary>Has something done on SolidWorks' own thread, by either of two ways there. When both are gone SolidWorks is closing.</summary>
        private void Bring(Action work)
        {
            foreach (var way in new Action[] { () => own.Post(_ => work(), null), () => BeginInvoke(new MethodInvoker(work)) })
            {
                try { way(); return; }
                catch (InvalidOperationException e) { Files.Log($"One way back to SolidWorks’ own thread is gone: {e.Message}"); }
            }
        }

        /// <summary>Only ordinary web links, in the person's own browser.</summary>
        private static void Outside(string uri)
        {
            if (Uri.TryCreate(uri, UriKind.Absolute, out var u) && (u.Scheme == "https" || u.Scheme == "http"))
                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(u.ToString()) { UseShellExecute = true });
        }
    }
}
