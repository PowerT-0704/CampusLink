using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.Win32;

namespace LanCleaner
{
    internal sealed class Scanner
    {
        readonly Locations host;
        readonly UserRegistry reg;
        readonly Report report=new Report();
        readonly Dictionary<string,Edition> programs=new Dictionary<string,Edition>(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string,Edition> claimed=new Dictionary<string,Edition>(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string,Edition> startup=new Dictionary<string,Edition>(StringComparer.OrdinalIgnoreCase);
        readonly HashSet<string> defaults=new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        internal Scanner(Locations h) { host=h; reg=new UserRegistry(host); }

        internal static string Problem(Exception ex)
        {
            if (ex is UnsafeTarget) return ex.Message;
            if (ex is UnauthorizedAccessException || ex is System.Security.SecurityException) return "没有访问权限";
            var error=ex as System.ComponentModel.Win32Exception;
            if (error!=null)
            {
                if (error.NativeErrorCode==5) return "没有访问权限或文件为只读";
                if (error.NativeErrorCode==32 || error.NativeErrorCode==33) return "文件正被占用，请退出旧版后重试";
                return "Windows 无法完成操作，错误码 "+error.NativeErrorCode;
            }
            if (ex is IOException) return "文件被占用或路径已变化";
            return "无法验证归属，已保留";
        }

        internal Report Scan()
        {
            foreach(var e in Edition.All)
            {
                defaults.Add(Path.Combine(host.ProgramRoot,e.Package));
                defaults.Add(Path.Combine(host.ProgramRoot,e.Product));
                var data=Path.Combine(host.Roaming,e.DataName);
                try
                {
                    if (Paths.CheckedExists(host,data,false)) report.For(e).Items.Add(Inventory.Tree(data,Kind.Data,e));
                }
                catch(Exception ex) { report.For(e).Block(data+" · "+Problem(ex)); }
            }
            foreach(var family in Edition.All.GroupBy(e=>e.Guid)) Registration(family.ToArray());
            foreach(string location in defaults) DefaultFolder(location);
            foreach(string pkg in Edition.All.Select(e=>e.Package).Distinct()) Updater(pkg);
            foreach (var e in Edition.All) Shortcuts(e);
            RunValues();
            foreach(var family in Edition.All.GroupBy(e=>e.Guid)) SharedKeys(family.ToArray());

            var all=report.Groups.SelectMany(g=>g.Items.Select(i=>new{Group=g,Item=i})).ToList();
            foreach(var a in all)
                foreach(var b in all)
                    if (a!=b && Paths.Within(a.Item.Root,b.Item.Root))
                    {
                        a.Group.Block("清理路径相互重叠，已保护");
                        b.Group.Block("清理路径相互重叠，已保护");
                    }
            report.Running=host.Running();
            return report;
        }

        static string UninstallDirectory(string command,Edition e,bool quiet)
        {
            string end=quiet?" /currentuser /S":" /currentuser";
            if (command.Length<4 || !command.StartsWith("\"") || !command.EndsWith("\""+end,StringComparison.OrdinalIgnoreCase))
                throw new UnsafeTarget("卸载记录不是当前用户的标准安装");
            var path=command.Substring(1,command.Length-end.Length-2);
            if (!Paths.Equal(Path.GetFileName(path),e.Uninstaller)) throw new UnsafeTarget("卸载程序名称不符");
            return Path.GetDirectoryName(path);
        }

        void Registration(Edition[] family)
        {
            var first=family.First();
            var group=report.For(first);
            string location="安装注册信息";
            try
            {
                using(var install=reg.Read(first.Guid))
                using(var un=reg.Read(UserRegistry.Uninstall+first.Guid))
                {
                    if (install==null && un==null) return;
                    string version=UserRegistry.Text(un,"DisplayVersion");
                    string display=UserRegistry.Text(un,"DisplayName");
                    string shortcut=UserRegistry.Text(install,"ShortcutName");
                    if (display=="" && shortcut=="") throw new UnsafeTarget("注册记录缺少产品名称");
                    var e=family.SingleOrDefault(v=>
                        (display=="" || Paths.Equal(display,v.Product) || version!="" && Paths.Equal(display,v.Product+" "+version)) &&
                        (shortcut=="" || Paths.Equal(shortcut,v.LinkName)) && (version=="" || v.Supports(version)));
                    if (e==null) throw new UnsafeTarget("版本与注册的产品名称不一致");
                    group=report.For(e);
                    var dirs=new List<string>();
                    dirs.Add(UserRegistry.Text(install,"InstallLocation"));
                    dirs.Add(UserRegistry.Text(un,"InstallLocation"));
                    var cmd=UserRegistry.Text(un,"UninstallString");
                    var quiet=UserRegistry.Text(un,"QuietUninstallString");
                    if (cmd!="") dirs.Add(UninstallDirectory(cmd,e,false));
                    if (quiet!="") dirs.Add(UninstallDirectory(quiet,e,true));
                    var dir=dirs.Where(x=>x.Length>0).Select(x=>x.TrimEnd('\\')).Distinct(StringComparer.OrdinalIgnoreCase).SingleOrDefault();
                    if (dir==null && (version=="" || display=="")) throw new UnsafeTarget("无法确认安装位置");
                    if (dir!=null)
                    {
                        Paths.Check(host,dir,true);
                        location=dir;
                        var icon=UserRegistry.Text(un,"DisplayIcon").Replace("\"","");
                        if (icon!="" && !Paths.Equal(icon,Path.Combine(dir,e.Exe)+",0") &&
                            !Paths.Equal(icon,Path.Combine(dir,"uninstallerIcon.ico"))) throw new UnsafeTarget("程序图标指向其他位置");
                        claimed.Add(dir,e);
                        ProgramAt(dir,e,true);
                        if (group.Version!="" && version!="" && !Paths.Equal(group.Version,version))
                            throw new UnsafeTarget("注册版本与程序不一致");
                    }
                    if (group.Version=="") group.Version=version;
                    if (install!=null) group.Registry.Add(reg.Whole(first.Guid,install,UserRegistry.InstallFields,"安装位置"));
                    if (un!=null) group.Registry.Add(reg.Whole(UserRegistry.Uninstall+first.Guid,un,UserRegistry.UninstallFields,"卸载记录"));
                }
            }
            catch(Exception ex) { foreach(var e in family) report.For(e).Block(location+" · "+Problem(ex)); }
        }

        void ProgramAt(string root,Edition e,bool registered)
        {
            Edition other;
            if (programs.TryGetValue(root,out other))
            {
                if (e!=other) throw new UnsafeTarget("路径属于另一个版本");
                return;
            }
            if (!Paths.CheckedExists(host,root,true)) return;
            var group=report.For(e);
            if (!Directory.EnumerateFileSystemEntries(root).Any())
            {
                if (defaults.Contains(root) || (registered && (Paths.Equal(Path.GetFileName(root),e.Package)
                    || Paths.Equal(Path.GetFileName(root),e.Product)))) group.Items.Add(Inventory.Tree(root,Kind.Empty,e));
                return;
            }
            if (!Paths.Exists(Path.Combine(root,e.Exe)) && !Paths.Exists(Path.Combine(root,"resources")))
                throw new UnsafeTarget("目录中缺少岚连主程序和应用资源");
            var item=Inventory.Tree(root,Kind.Program,e);
            string v=Inventory.VerifyProgram(item,e,registered);
            if (group.Version!="" && v!=group.Version) throw new UnsafeTarget("同一产品有冲突版本");
            group.Version=v;
            programs.Add(root,e);
            group.Items.Add(item);
        }

        void DefaultFolder(string root)
        {
            if (claimed.ContainsKey(root) || programs.ContainsKey(root)) return;
            var family=Edition.All.Where(v=>Paths.Equal(Path.GetFileName(root),v.Package)||Paths.Equal(Path.GetFileName(root),v.Product)).ToArray();
            var e=family.First();
            try
            {
                if (!Paths.CheckedExists(host,root,true)) return;
                var match=family.SingleOrDefault(v=>Paths.Exists(Path.Combine(root,v.Exe)));
                if (match!=null) e=match;
                if (match==null && !Paths.Equal(Path.GetFileName(root),e.Package)) return;
                ProgramAt(root,e,false);
            }
            catch(Exception ex) { report.For(e).Block(root+" · "+Problem(ex)); }
        }

        void Updater(string package)
        {
            string root=Path.Combine(host.Local,package+"-updater");
            var family=Edition.All.Where(v=>v.Package==package).ToArray();
            var e=family.First();
            try
            {
                if (!Paths.CheckedExists(host,root,false)) return;
                var item=Inventory.Tree(root,Kind.Update,e);
                if (item.Files>0)
                {
                    var installers=item.Entries.Where(x=>!x.IsDirectory && Paths.Equal(Path.GetExtension(x.Path),".exe")).ToList();
                    if(installers.Count==0 || (item.Entries.Any(x=>!x.IsDirectory && Paths.Equal(Path.GetExtension(x.Path),".json"))
                        && !installers.Any(x=>Paths.Equal(Path.GetDirectoryName(x.Path),Path.Combine(root,"pending")))))
                        throw new UnsafeTarget("缺少可验证的更新程序");
                    string product=System.Diagnostics.FileVersionInfo.GetVersionInfo(installers[0].Path).ProductName;
                    e=family.Single(x=>Paths.Equal(x.Product,product));
                    foreach (var installer in installers) Inventory.BinaryVersion(installer.Path,e);
                }
                report.For(e).Items.Add(item);
            }
            catch(Exception ex) { report.For(e).Block(root+" · "+Problem(ex)); }
        }

        bool ConfirmTarget(string file,Edition e)
        {
            if (!Paths.Equal(Path.GetFileName(file),e.Exe)) return false;
            string root=Path.GetDirectoryName(file);
            Paths.Check(host,root,true);
            Edition owner;
            if (programs.TryGetValue(root,out owner) || claimed.TryGetValue(root,out owner)) return owner==e;
            if (Paths.CheckedExists(host,root,true))
            {
                if (Directory.EnumerateFileSystemEntries(root).Any()) ProgramAt(root,e,false);
                if (programs.TryGetValue(root,out owner)) return owner==e;
            }
            return defaults.Contains(root) && (Paths.Equal(Path.GetFileName(root),e.Product)||Paths.Equal(Path.GetFileName(root),e.Package));
        }

        void Shortcuts(Edition e)
        {
            var names=new[]{e.LinkName,e.Product,e.DataName}.Distinct(StringComparer.OrdinalIgnoreCase);
            foreach(var root in host.ShortcutRoots.Distinct(StringComparer.OrdinalIgnoreCase))
            foreach(var name in names)
            {
                string path=Path.Combine(root,name+".lnk");
                try
                {
                    if (!Paths.CheckedExists(host,path,false)) continue;
                    var entry=Entry.Read(path);
                    if (entry.IsDirectory) throw new UnsafeTarget("异常的快捷方式目录");
                    string target=LinkReader.Target(path);
                    if (!ConfirmTarget(target,e)) throw new UnsafeTarget("无法确认快捷方式目标");
                    var item=new Item {Kind=Kind.Shortcut, Root=path, Note=target};
                    item.Entries.Add(entry); report.For(e).Items.Add(item);
                }
                catch(Exception ex) { report.Warnings.Add(path+" · "+Problem(ex)); }
            }
        }

        void RunValues()
        {
            try
            {
                using (var run=reg.Read(UserRegistry.Run))
                {
                    if (run==null) return;
                    foreach(var name in run.GetValueNames())
                    {
                        var family=Edition.All.Where(v=>Paths.Equal(name,v.AppId)||Paths.Equal(name,v.Product)||Paths.Equal(name,v.Package)||Paths.Equal(name,v.LinkName)).ToArray();
                        if (family.Length==0) continue;
                        string cmd=UserRegistry.Text(run,name);
                        if (cmd.EndsWith(" --autostart",StringComparison.OrdinalIgnoreCase)) cmd=cmd.Substring(0,cmd.Length-" --autostart".Length);
                        if (cmd.StartsWith("\"") && cmd.EndsWith("\"") && cmd.Length>1) cmd=cmd.Substring(1,cmd.Length-2);
                        var e=family.SingleOrDefault(v=>Paths.Equal(Path.GetFileName(cmd),v.Exe));
                        if (e==null || !ConfirmTarget(cmd,e))
                        {
                            report.Warnings.Add(name+" · 启动目标不符，已保留"); continue;
                        }
                        startup.Add(name,e);
                        report.For(e).Registry.Add(reg.Single(UserRegistry.Run,run,name,"开机启动"));
                    }
                }
            }
            catch(Exception ex) { report.Warnings.Add("开机启动 · "+Problem(ex)); }
        }

        void SharedKeys(Edition[] family)
        {
            var id=family.First().AppId;
            var owner=family.FirstOrDefault(e=>report.For(e).Installed)??family.FirstOrDefault(e=>report.For(e).Found)??family.First();
            try
            {
                using(var approved=reg.Read(UserRegistry.Approved))
                using(var run=reg.Read(UserRegistry.Run))
                {
                    if(approved!=null)
                    foreach(var name in approved.GetValueNames())
                    {
                        Edition e;
                        if (!startup.TryGetValue(name,out e))
                        {
                            if (!Paths.Equal(name,id) || (run!=null && run.GetValueNames().Contains(name,StringComparer.OrdinalIgnoreCase))) continue;
                            e=owner;
                        }
                        if (e.AppId!=id) continue;
                        var record=reg.Single(UserRegistry.Approved,approved,name,"启动状态");
                        record.Shared=family.Length>1 && !startup.ContainsKey(name);
                        report.For(e).Registry.Add(record);
                    }
                }
                foreach (string prefix in new[]{UserRegistry.Notifications,UserRegistry.Identity})
                using(var key=reg.Read(prefix+id))
                {
                    if (key==null) continue;
                    var label=UserRegistry.Text(key,"DisplayName");
                    var icon=UserRegistry.Text(key,"IconUri");
                    if ((label!="" && !family.Any(e=>Paths.Equal(e.Product,label)||Paths.Equal(e.DataName,label))) ||
                        (icon!="" && !programs.Any(p=>p.Value.AppId==id && Paths.Within(icon,p.Key))))
                        throw new UnsafeTarget("通知来源不匹配");
                    var record=reg.Whole(prefix+id,key,prefix==UserRegistry.Notifications?UserRegistry.NoticeFields:UserRegistry.IdentityFields,"通知注册");
                    record.Shared=family.Length>1;
                    report.For(owner).Registry.Add(record);
                }
            }
            catch(Exception ex) { report.Warnings.Add(id+" · "+Problem(ex)); }
        }
    }
}
