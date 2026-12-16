using System;
using System.Collections.Generic;
using System.Linq;
using System.Reflection;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Markup;
using System.Windows.Media;
using System.Windows.Threading;

namespace LanCleaner
{
    internal sealed partial class CleanerWindow
    {
        internal readonly Window View;
        readonly Locations host;
        readonly StackPanel cards;
        readonly Button start,scan;
        readonly bool readOnly;
        readonly Dictionary<Group,CheckBox> choices=new Dictionary<Group,CheckBox>();
        Report preview;
        Edition[] confirmed;
        bool busy,closingBlocked,finished;

        static object Load(string name)
        {
            using(var s=Assembly.GetExecutingAssembly().GetManifestResourceStream("LanCleaner."+name+".xaml"))
                return XamlReader.Load(s);
        }
        internal T Find<T>(string name) where T:FrameworkElement { return (T)View.FindName(name); }
        void Label(string name,string text) { Find<TextBlock>(name).Text=text; }
        static Visibility Show(bool value) { return value?Visibility.Visible:Visibility.Collapsed; }

        internal CleanerWindow(Locations locations,bool previewOnly)
        {
            host=locations;
            readOnly=previewOnly;
            View=(Window)Load("Window");
            Find<ContentControl>("Logo").Content=Load("Icon");
            Find<ContentControl>("Mascot").Content=Load("Mascot");
            cards=Find<StackPanel>("Cards");
            start=Find<Button>("Start");
            scan=Find<Button>("ScanAgain");
            scan.Click+=(s,a)=>Scan();
            start.Click+=(s,a)=>{ if(finished) View.Close(); else Ask(); };
            Find<Button>("Confirm").Click+=(s,a)=>Execute();
            Find<Button>("Cancel").Click+=(s,a)=>Dismiss();
            Find<Button>("Exit").Click+=(s,a)=>View.Close();
            Find<Button>("Minimize").Click+=(s,a)=>View.WindowState=WindowState.Minimized;
            View.PreviewKeyDown+=(s,a)=>{
                if (confirmed!=null && a.Key==Key.Escape) { a.Handled=true; Dismiss(); }
            };
            View.Closing+=(s,a)=>{
                if (confirmed!=null) { a.Cancel=true; Dismiss(); }
                else if (closingBlocked) a.Cancel=true;
            };
            View.MinWidth=Math.Min(590,SystemParameters.WorkArea.Width);
            View.MinHeight=Math.Min(410,SystemParameters.WorkArea.Height);
            View.Width=Math.Min(860,SystemParameters.WorkArea.Width);
            View.Height=Math.Min(640,SystemParameters.WorkArea.Height);
            View.SizeChanged+=(s,a)=>Adjust(a.NewSize.Width,a.NewSize.Height);
            if(readOnly) Label("Byline","只读预览   ·   v1.0.0");
        }

        void Adjust(double width,double height)
        {
            bool compact=height<564;
            Find<Border>("Hero").Height=compact?92:144;
            Find<Border>("Hero").Visibility=Show(height>=410);
            Find<FrameworkElement>("Description").Visibility=Show(!compact);
            Find<TextBlock>("Heading").FontSize=compact?21:25;
            Find<FrameworkElement>("Summary").Height=compact?44:58;
            Find<FrameworkElement>("Footer").Height=compact?59:74;
            var dino=Find<ContentControl>("Mascot");
            dino.Width=width<710?146:205;
            dino.Margin=new Thickness(0,6,width<710?18:50,4);
        }

        void Page(string heading,string subtitle,string section,string count,string caption,string size,string warning)
        {
            Label("Heading",heading);
            Label("Description",subtitle);
            Label("Section",section);
            Label("Count",count);
            Label("SizeCaption",caption);
            Label("SizeText",size);
            Find<Border>("Notice").Visibility=Show(warning.Length>0);
            Label("Note",warning);
            cards.Children.Clear();
            Find<ScrollViewer>("ListScroll").ScrollToTop();
            choices.Clear();
        }

        void Actions(bool active,bool done)
        {
            busy=!active;
            finished=done;
            scan.IsEnabled=active;
            scan.Content=preview!=null && preview.Running?"重新检测":"重新扫描";
            start.Content=done?"关闭工具":"开始清理";
            start.IsEnabled=done;
            start.Background=Ink(done?"#4064B9":"#C8462C");
            start.BorderBrush=start.Background;
        }

        internal async void Scan()
        {
            if (busy || confirmed!=null) return;
            preview=null;
            Actions(false,false);
            Page("和旧版岚连说再见","只检查当前用户的岚连安装信息与已知数据目录","正在扫描","","","","");
            BusyPanel("正在核对程序身份和文件清单",true);
            try { ShowReport(await Task.Run(()=>new Scanner(host).Scan())); }
            catch(Exception ex) { Failure("扫描未完成",ex); }
        }

        void Failure(string heading,Exception ex)
        {
            preview=null;
            Actions(true,true);
            Page(heading,"请重新扫描，确认剩余项目","检查详情","","","","请先重新扫描，核对当前实际状态");
            Message(Scanner.Problem(ex),true);
        }

        internal void ShowReport(Report result)
        {
            preview=result;
            int found=result.Found.Count();
            bool empty=!result.Running && found==0 && !result.HasRisk;
            string note=empty?"":result.Running?"检测到岚连仍在运行，请从系统托盘退出岚连，再点击「重新检测」":
                readOnly?"只读预览模式，清理功能已禁用":
                result.Found.Any(g=>g.Safe)?"清理会永久删除所选版本的账号、密码和设置，不留备份":"存在无法核实的项目，已禁止清理";
            Page(empty?"未发现旧版岚连":"和旧版岚连说再见",
                empty?"已检查当前用户的程序、数据目录和注册信息":"移除旧版程序、账号数据和缓存，释放磁盘空间",
                empty?"扫描完成":"清理项目","","","",note);
            Actions(true,empty);
            if(empty)
            {
                Message("当前用户范围内没有可清理的岚连残留，可以直接关闭工具",false);
                return;
            }
            foreach(var group in result.Found.OrderBy(g=>!g.Safe))
                AddCard(group,!result.Running && group.Safe);
            foreach(var s in result.Warnings) Message("已保护   "+s,true);
            if (found==0 && result.Running) Message("请先退出旧版岚连，工具不会强制结束进程",true);
            Update();
        }

        Group[] Selection()
        {
            return choices.Where(k=>k.Key.Safe && k.Value.IsChecked==true).Select(k=>k.Key).OrderBy(g=>Array.IndexOf(Edition.All,g.Edition)).ToArray();
        }
        void Update()
        {
            if (preview==null || finished || busy) return;
            var list=Selection();
            Label("SizeCaption","预计可释放");
            Label("SizeText",Format.Bytes(list.Sum(g=>g.Size)));
            Label("Count","已选 "+list.Length+" / "+choices.Count+" 个版本   ·   "+list.Sum(g=>g.Files)+" 个文件");
            start.IsEnabled=!readOnly && !preview.Running && list.Length>0;
        }

        void Ask()
        {
            if (busy || readOnly || finished || confirmed!=null || preview==null || preview.Running) return;
            var list=Selection();
            if(list.Length==0) return;
            var panel=Find<StackPanel>("ConfirmItems");
            panel.Children.Clear();
            foreach(var group in list)
            {
                panel.Children.Add(Line(Name(group)+"    "+Format.Bytes(group.Size),13,"#2F4770",true));
                panel.Children.Add(Line(Categories(group,list),12,"#526785",false,new Thickness(0,3,0,6)));
            }
            Label("ConfirmSummary",list.Sum(g=>g.Files)+" 个文件   ·   "+
                list.Sum(g=>g.Registry.Count(k=>!Shared(k,g,list)))+" 项注册记录   ·   预计释放 "+Format.Bytes(list.Sum(g=>g.Size)));
            confirmed=list.Select(g=>g.Edition).ToArray();
            Find<Grid>("Surface").IsEnabled=false;
            Find<Grid>("Overlay").Visibility=Visibility.Visible;
            Find<ScrollViewer>("ConfirmScroll").ScrollToTop();
            Find<Button>("Cancel").Focus();
        }

        void Dismiss()
        {
            confirmed=null;
            Find<Grid>("Overlay").Visibility=Visibility.Collapsed;
            Find<Grid>("Surface").IsEnabled=true;
            start.Focus();
        }

        internal void ProgressPage()
        {
            Actions(false,false);
            Page("正在清理旧版岚连","逐项核对并移除，完成后会再次扫描","清理进度","","","0%","清理期间请勿启动岚连，等待复查完成后再关闭工具");
            BusyPanel("正在重新核对所选版本",false);
        }

        async void Execute()
        {
            if(confirmed==null || readOnly || busy || preview==null || finished) return;
            var list=confirmed;
            closingBlocked=true;
            Dismiss();
            ProgressPage();
            try
            {
                var snapshot=preview;
                var outcome=await Task.Run(()=>new Cleanup(host).Run(snapshot,list,(n,s)=>
                    View.Dispatcher.BeginInvoke(DispatcherPriority.Normal,new Action(()=>{
                        if(!closingBlocked) return;
                        meter.Value=n; status.Text=s; Label("SizeText",n+"%");
                    })),line=>View.Dispatcher.BeginInvoke(DispatcherPriority.Normal,new Action(()=>{
                        if(!closingBlocked) return;
                        cards.Children.Insert(1,Line(line,12,line.StartsWith("已清理")?"#395A89":"#9A4328",false,new Thickness(6,1,6,8)));
                    }))));
                Results(outcome,list);
            }
            catch(Exception ex) { Failure("清理或复查未完成",ex); }
            finally { closingBlocked=false; }
        }

        internal void Results(Outcome result,Edition[] selected)
        {
            preview=result.After;
            bool partial=selected.Any(e=>preview.For(e).Found) || result.Failed+result.Skipped>0 || preview.HasRisk;
            int remaining=preview.Found.Count();
            Page(partial?"清理结束，请查看保留项":"所选版本清理完成",
                "已重新检查本地程序、用户数据和注册记录",
                "清理结果","完成 "+result.Completed+"   ·   跳过 "+result.Skipped+"   ·   失败 "+result.Failed,
                "已清理文件大小",Format.Bytes(result.Bytes),
                partial?"部分项目已保留，请查看下方原因，处理后可重新扫描":"");
            Actions(true,true);
            Message("共移除 "+result.FileCount+" 个文件、"+result.DirectoryCount+" 个目录和 "+result.RegistryCount+
                " 项注册记录"+(remaining==0?(preview.HasRisk?"，仍有项目无法核实":"，复查未发现旧版残留"):
                "，复查仍有 "+remaining+" 个版本的记录或残留（含未选版本）"),false);
            foreach(var item in preview.Found)
                AddCard(item,false,true);
            var section=DetailToggle("查看处理详情",result.Details,partial);
            cards.Children.Add(section);
        }
    }

    internal static class Program
    {
        [STAThread] static int Main(string[] args)
        {
            try
            {
                AppContext.SetSwitch("Switch.System.Windows.DoNotScaleForDpiChanges",false);
                var app=new Application();
                // Any argument disables deletion. There are no command-line cleanup or path options.
                var controller=new CleanerWindow(new Locations(),args.Length>0);
                controller.View.Loaded+=(s,a)=>controller.Scan();
                return app.Run(controller.View);
            }
            catch(Exception ex)
            {
                MessageBox.Show("工具无法继续运行，请重新打开并检查剩余项目\n"+Scanner.Problem(ex),"岚连专用清理工具",MessageBoxButton.OK,MessageBoxImage.Warning);
                return 1;
            }
        }
    }
}
