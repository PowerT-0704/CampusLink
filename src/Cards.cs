using System;
using System.Collections.Generic;
using System.Linq;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;

namespace LanCleaner
{
    internal sealed partial class CleanerWindow
    {
        ProgressBar meter;
        TextBlock status;
        static Brush Ink(string color)
        {
            var brush=(SolidColorBrush)new BrushConverter().ConvertFromString(color);
            brush.Freeze();
            return brush;
        }
        static TextBlock Line(string value,int size,string color,bool strong=false,Thickness margin=default(Thickness))
        {
            return new TextBlock {Text=value,FontSize=size,Foreground=Ink(color),TextWrapping=TextWrapping.Wrap,
                FontWeight=strong?FontWeights.DemiBold:FontWeights.Normal,VerticalAlignment=VerticalAlignment.Center,Margin=margin};
        }
        static Border Tile(UIElement inner,string color,int radius=12)
        {
            return new Border {Child=inner, CornerRadius=new CornerRadius(radius),Background=Ink(color)};
        }
        static Border Card(UIElement content,bool warning=false)
        {
            var border=Tile(content,"#FFFFFF",13);
            border.Margin=new Thickness(0,0,0,10);
            border.Padding=new Thickness(14,0,14,0);
            border.BorderBrush=Ink(warning?"#ECD2C5":"#DFE6F1");
            border.BorderThickness=new Thickness(1);
            return border;
        }
        static Path Symbol(string data,string color,double width=1.65)
        {
            return new Path { Data=Geometry.Parse(data), Stroke=Ink(color),StrokeThickness=width,StrokeLineJoin=PenLineJoin.Round,
                StrokeStartLineCap=PenLineCap.Round,StrokeEndLineCap=PenLineCap.Round,
                VerticalAlignment=VerticalAlignment.Center,HorizontalAlignment=HorizontalAlignment.Center};
        }
        static string Name(Group g) { return g.Edition.Label+(g.Version==""?"":"   v"+g.Version); }
        bool Shared(RegItem r,Group g,Group[] list)
        {
            return r.Shared && preview.Found.Any(h=>h.Edition.AppId==g.Edition.AppId && !list.Contains(h));
        }
        string Categories(Group group,Group[] list)
        {
            var categories=group.Items.Select(i=>i.Title).Distinct().ToList();
            if (group.Registry.Any(k=>!Shared(k,group,list))) categories.Add("系统注册记录");
            if (group.Registry.Any(k=>Shared(k,group,list))) categories.Add("保留共用注册项");
            return String.Join("、",categories);
        }

        static Border Emblem(Edition e)
        {
            Border icon;
            if(e==Edition.Glass)
                icon=Tile(Symbol("M2 7L12 2L22 7L12 12Z M2 12L12 17L22 12 M2 17L12 22L22 17","#416DD4"),"#EAF1FF");
            else if(e==Edition.Special)
                icon=Tile(Symbol("M1 8L12 3L23 8L12 13Z M5 10V16Q12 22 19 16V10 M23 8V16","#735CC1"),"#F1EDFF");
            else
                icon=Tile(Symbol("M2 8Q12 -1 22 8 M5 12Q12 6 19 12 M8 16Q12 13 16 16 M12 20h.3","#247F8E",2.1),"#E3F4F5");
            icon.Width=39;icon.Height=39;
            return icon;
        }

        void Message(string value,bool warning)
        {
            var line=Line(value,13,warning?"#9A4328":"#3C557B",false,new Thickness(3,15,3,15));
            cards.Children.Add(Card(line,warning));
        }
        void BusyPanel(string message,bool indefinite)
        {
            var stack=new StackPanel {Margin=new Thickness(6,23,6,23)};
            status=Line(message,14,"#385174",true);
            meter=new ProgressBar {IsIndeterminate=indefinite, Height=6,Margin=new Thickness(0,20,0,0),
                Background=Ink("#E9EFFF"),Foreground=Ink("#4E78D6"),BorderThickness=new Thickness(0)};
            stack.Children.Add(status);stack.Children.Add(meter);
            cards.Children.Add(Card(stack));
        }

        static void Detail(StackPanel list,string title,string address,string annotation)
        {
            var stack=new StackPanel {Margin=new Thickness(1,9,2,9)};
            stack.Children.Add(Line(title,12,"#314C73",true));
            stack.Children.Add(Line(address,12,"#506481",false,new Thickness(0,4,0,0)));
            if (!String.IsNullOrWhiteSpace(annotation))
                stack.Children.Add(Line(annotation,12,"#506481",false,new Thickness(0,2,0,0)));
            list.Children.Add(new Border {BorderThickness=new Thickness(0,1,0,0), BorderBrush=Ink("#E8ECF4"),Child=stack});
        }

        static void Place(Grid grid,UIElement part,int column)
        {
            Grid.SetColumn(part,column);
            grid.Children.Add(part);
        }
        static Grid Columns(params double[] widths)
        {
            var grid=new Grid();
            foreach(double width in widths)
                grid.ColumnDefinitions.Add(new ColumnDefinition{Width=width<0?new GridLength(1,GridUnitType.Star):
                    width==0?GridLength.Auto:new GridLength(width)});
            return grid;
        }

        void AddCard(Group group,bool enabled,bool post=false)
        {
            var shell=new StackPanel();
            var head=Columns(post?0:32,55,-1,0,101,39);
            head.MinHeight=71;
            string name=Name(group);
            if (!post)
            {
                var check=new CheckBox{IsChecked=group.Safe, IsEnabled=enabled, HorizontalAlignment=HorizontalAlignment.Left,
                    VerticalAlignment=VerticalAlignment.Center};
                AutomationProperties.SetName(check,"选择 "+name);
                check.Checked+=(s,a)=>Update();
                check.Unchecked+=(s,a)=>Update();
                choices.Add(group,check);
                Place(head,check,0);
            }
            Place(head,Emblem(group.Edition),1);
            var text=new StackPanel{VerticalAlignment=VerticalAlignment.Center,Margin=new Thickness(6,8,6,8)};
            text.Children.Add(Line(name,14,"#223855",true));
            string meta=group.Files+" 个文件"+(group.Registry.Count>0?"   ·   "+group.Registry.Count+" 项注册记录":"");
            if(!group.Safe) meta="无法安全核实，展开查看原因";
            text.Children.Add(Line(meta,12,group.Safe?"#60718B":"#9B4021",false,new Thickness(0,4,0,0)));
            Place(head,text,2);
            bool safe=group.Safe;
            string state=!safe?"已保护":group.Installed?"已安装":"历史残留";
            var tag=Tile(Line(state,12,!safe?"#9E3C20":group.Installed?"#355DA7":"#536987",true),
                !safe?"#FFF0E7":group.Installed?"#E9F2FF":"#EFF3F8",6);
            tag.Padding=new Thickness(9,4,9,4);
            tag.VerticalAlignment=VerticalAlignment.Center;
            Place(head,tag,3);
            var bytes=Line(safe?Format.Bytes(group.Size):"—",14,"#304460",true,new Thickness(0,0,6,0));
            bytes.FontFamily=new FontFamily("Segoe UI");
            bytes.HorizontalAlignment=HorizontalAlignment.Right;
            Place(head,bytes,4);
            var arrow=Symbol("M1 1L6 6L11 1","#627797");
            arrow.RenderTransformOrigin=new Point(.5,.5);
            var toggle=new Button{Content=arrow,Style=(Style)View.FindResource("Flat"),ToolTip="展开详情"};
            AutomationProperties.SetName(toggle,"展开 "+name+" 详情");
            Place(head,toggle,5);
            shell.Children.Add(head);
            var list=new StackPanel{Margin=new Thickness(12,0,12,6),Visibility=Visibility.Collapsed};
            foreach(string risk in group.Risks)
                list.Children.Add(Line(risk,12,"#943B22",false,new Thickness(0,2,0,12)));
            foreach(var item in group.Items.OrderBy(i=>i.Kind))
                Detail(list,item.Title+"    ·    "+item.Files+" 个文件    ·    "+Format.Bytes(item.Size),item.Root,
                    item.Kind==Kind.Shortcut?"目标    "+item.Note:"");
            foreach(var reg in group.Registry)
                Detail(list,reg.Title,reg.Address,reg.Shared?"共用注册记录，仅在相关旧版全部清除后移除":"");
            toggle.Click+=(s,a)=>{
                bool open=list.Visibility!=Visibility.Visible;
                list.Visibility=Show(open);
                arrow.RenderTransform=new RotateTransform(open?180:0);
                toggle.ToolTip=open?"收起详情":"展开详情";
                AutomationProperties.SetName(toggle,(open?"收起 ":"展开 ")+name+" 详情");
                if(open)
                    list.Dispatcher.BeginInvoke(new Action(()=>head.BringIntoView()));
            };
            shell.Children.Add(list);
            cards.Children.Add(Card(shell,!group.Safe));
        }

        UIElement DetailToggle(string caption,IEnumerable<string> lines,bool expanded)
        {
            var panel=new StackPanel();
            var toggle=new Button {Content=caption,Margin=new Thickness(0,10,0,10), Height=33, HorizontalAlignment=HorizontalAlignment.Left};
            var entries=new StackPanel{Visibility=Show(expanded)};
            foreach(var s in lines) entries.Children.Add(Line(s,12,s.StartsWith("已清理")?"#466283":"#9A4626",
                false,new Thickness(3,1,3,10)));
            toggle.Click+=(s,a)=>{entries.Visibility=Show(entries.Visibility!=Visibility.Visible);};
            panel.Children.Add(toggle);panel.Children.Add(entries);
            return Card(panel);
        }
    }
}
