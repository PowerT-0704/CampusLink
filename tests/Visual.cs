#if TEST
using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Threading;
using System.Windows.Media;
using System.Windows.Media.Imaging;

namespace LanCleaner
{
    internal static class Visual
    {
        static CleanerWindow ui;
        static T Get<T>(string id) where T:FrameworkElement { return ui.Find<T>(id); }
        static void Assert(bool ok,string msg) { if(!ok) throw new InvalidOperationException(msg); }
        static void Pump()
        {
            var frame=new DispatcherFrame();
            Dispatcher.CurrentDispatcher.BeginInvoke(DispatcherPriority.ApplicationIdle,new Action(()=>frame.Continue=false));
            Dispatcher.PushFrame(frame);
        }
        static void WaitFor(Func<bool> condition)
        {
            var time=Stopwatch.StartNew();
            while(!condition())
            {
                Pump();
                if(time.ElapsedMilliseconds>15000) throw new TimeoutException("UI did not reach expected state");
                System.Threading.Thread.Sleep(10);
            }
        }

        static void Click(string id) { Click(Get<Button>(id)); }
        static void Click(Button button)
        {
            Assert(button.IsVisible && button.IsEnabled,"Invalid click: "+button.Name);
            button.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
            Pump();
        }
        static void Capture(string name,int percent=100)
        {
            Pump();
            var panel=Get<Grid>("Root");
            panel.UpdateLayout();
            Assert(panel.ActualWidth>570 && panel.ActualHeight>398,"Window size");
            var bounds=new Rect(0,0,panel.ActualWidth,panel.ActualHeight);
            foreach(string key in new[]{"Heading","Description","Section","SizeText","Count","ScanAgain","Start","Cancel","Confirm","Note","Irreversible","ConfirmSummary"})
            {
                var el=Get<FrameworkElement>(key);
                if(!el.IsVisible) continue;
                var box=el.TransformToAncestor(panel).TransformBounds(new Rect(el.RenderSize));
                Assert(bounds.Contains(box),key+" out of bounds at "+percent);
            }
            var a=Get<TextBlock>("Count");var b=Get<TextBlock>("SizeCaption");
            Assert(a.TranslatePoint(new Point(a.ActualWidth,0),panel).X <= b.TranslatePoint(new Point(0,0),panel).X,"Overlapping totals");
            Assert(Get<ScrollViewer>("ListScroll").ScrollableWidth<1,"Unexpected horizontal scroll");
            if (name=="preview-100") Assert(Get<ScrollViewer>("ListScroll").ScrollableHeight<1,"Unnecessary vertical scroll");
            int dpi=96*percent/100;
            var bitmap=new RenderTargetBitmap((int)Math.Ceiling(panel.ActualWidth*percent/100),(int)Math.Ceiling(panel.ActualHeight*percent/100),dpi,dpi,PixelFormats.Pbgra32);
            bitmap.Render(panel);
            var png=new PngBitmapEncoder();
            png.Frames.Add(BitmapFrame.Create(bitmap));
            using (var f=File.Create(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,name+".png"))) png.Save(f);
            Console.WriteLine("PASS {0} {1}x{2}",name,bitmap.PixelWidth,bitmap.PixelHeight);
        }
        static void Open(Locations env,bool readOnly)
        {
            ui=new CleanerWindow(env,readOnly);
            var w=ui.View;
            w.ShowActivated=false;
            w.ShowInTaskbar=false;
            w.WindowStartupLocation=WindowStartupLocation.Manual;
            w.Left=-15000;w.Top=-15000;
            w.Show(); Pump();
        }
        static int ReleasePreview()
        {
            var exe=System.IO.Path.GetFullPath(System.IO.Path.Combine(AppDomain.CurrentDomain.BaseDirectory,@"..\release\CampusLink-Cleaner-1.0.0.exe"));
            var assembly=System.Reflection.Assembly.LoadFrom(exe);
            Assert(assembly.GetName().Version.ToString()=="1.0.0.0" &&
                assembly.GetName().ProcessorArchitecture==System.Reflection.ProcessorArchitecture.Amd64,"Release metadata");
            Assert(assembly.GetType("LanCleaner.Sandbox")==null && assembly.GetType("LanCleaner.Visual")==null,"Unexpected test hooks");
            EventManager.RegisterClassHandler(typeof(Window),FrameworkElement.LoadedEvent,new RoutedEventHandler((s,e)=>{
                var w=(Window)s;
                w.ShowInTaskbar=false; w.Left=-15000;w.Top=-15000;
            }));
            bool verified=false;
            var clock=Stopwatch.StartNew();
            var timer=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(60)};
            timer.Tick+=(s,e)=>{
                var w=Application.Current.MainWindow;
                if(w==null) return;
                if(!((Button)w.FindName("ScanAgain")).IsEnabled && clock.ElapsedMilliseconds<15000) return;
                timer.Stop();
                string section=((TextBlock)w.FindName("Section")).Text;
                verified=((TextBlock)w.FindName("Byline")).Text.Contains("只读预览") &&
                    ((section=="清理项目" && !((Button)w.FindName("Start")).IsEnabled) || section=="扫描完成");
                Console.WriteLine("RELEASE  "+section+"  "+((TextBlock)w.FindName("Count")).Text+"  "+((TextBlock)w.FindName("SizeText")).Text);
                w.Close();
            };
            timer.Start();
            var result=assembly.EntryPoint.Invoke(null,new object[]{new[]{"--preview"}});
            Assert((int)result==0 && verified,"Release read-only check");
            return 0;
        }

        [STAThread] static int Main(string[] args)
        {
            try
            {
                if(args.Length>0) return ReleasePreview();
                var app=new Application{ShutdownMode=ShutdownMode.OnExplicitShutdown};
                System.Threading.SynchronizationContext.SetSynchronizationContext(new DispatcherSynchronizationContext());
                Run();
                app.Shutdown();
                return 0;
            }
            catch(Exception ex)
            {
                for(var err=ex;err!=null;err=err.InnerException)
                {
                    Console.Error.WriteLine(err.GetType().FullName+" at "+err.StackTrace);
                    try { Console.Error.WriteLine(err.Message); }
                    catch (Exception why) {Console.Error.WriteLine(why.GetType().FullName);}
                }
                return 1;
            }
        }
        static void Run()
        {
            using(var box=new Sandbox())
            {
                var e=Edition.Glass;
                box.Program(e);
                foreach(var edition in Edition.All) box.Place(box.Data(edition),"settings.json");
                Open(box.Env,false);
                ui.Scan();
                WaitFor(()=>Get<Button>("Start").IsEnabled);
                var rows=Get<StackPanel>("Cards");
                Assert(rows.Children.Count==3,"Expected three groups");
                var row=(Grid)((StackPanel)((Border)rows.Children[0]).Child).Children[0];
                var select=(CheckBox)row.Children[0];
                select.IsChecked=false;
                Assert(Get<TextBlock>("Count").Text.Contains("2 / 3"),"Selection not updated");
                select.IsChecked=true;
                var toggle=(Button)row.Children[row.Children.Count-1];
                Click(toggle);Capture("expanded");Click(toggle);
                foreach(int scale in new[]{100,125,150,200})
                {
                    ui.View.Width=scale<150?860:scale==150?756:610;
                    ui.View.Height=scale<150?640:scale==150?555:450;
                    Pump();
                    Capture("preview-"+scale,scale);
                    Click("Start");
                    Assert(Get<Grid>("Overlay").IsVisible && !Get<Grid>("Surface").IsEnabled,"Confirmation does not block background");
                    Assert(!Get<Button>("Confirm").IsDefault,"Destructive default");
                    Assert(FocusManager.GetFocusedElement(ui.View)==Get<Button>("Cancel"),"Cancel should receive focus");
                    Capture("confirm-"+scale,scale);
                    Click("Cancel");
                    Assert(Directory.Exists(box.Install) && !Get<Grid>("Overlay").IsVisible,"Cancel must be non-destructive");
                }
                ui.View.Width=860;ui.View.Height=640;
                box.Env.SimulatedRunning.Add(e.Exe);
                ui.ShowReport(box.Scan());
                Assert(!Get<Button>("Start").IsEnabled,"Still running");
                Capture("running");
                box.Env.SimulatedRunning.Clear();
                var bad=box.Scan();bad.For(e).Block("测试样本中含有未识别文件");
                ui.ShowReport(bad); Capture("protected");
                ui.ProgressPage(); Capture("progress");
                ui.ShowReport(box.Scan());
                Click("Start");Click("Confirm");
                WaitFor(()=>Get<Button>("Start").IsEnabled);
                Assert(!Directory.Exists(box.Install) && !box.Scan().Found.Any(),"Sandbox cleanup failed");
                Capture("result");
                Click("ScanAgain");
                WaitFor(()=>Get<Button>("Start").IsEnabled);
                Capture("empty");
                Click("Start");
            }
            // Actual host, read-only on both sides of the button handler. No path to Run in the test build.
            Open(new Locations(),true);
            ui.Scan();
            WaitFor(()=>Get<Button>("ScanAgain").IsEnabled);
            if (Get<TextBlock>("Section").Text=="清理项目")
                Assert(!Get<Button>("Start").IsEnabled,"Preview enabled");
            Capture("read-only");
            ui.View.Close();
        }
    }
}
#endif
