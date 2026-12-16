#if TEST
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using Microsoft.Win32;

namespace LanCleaner
{
    internal sealed class Sandbox : IDisposable
    {
        internal readonly Locations Env;
        internal readonly string Root, Install;
        internal readonly UserRegistry RegistryView;
        internal Sandbox(string existing=null)
        {
            Root=existing??Path.Combine(Path.GetTempPath(),"LanCleanerTest-"+Guid.NewGuid().ToString("N"));
            if (existing==null && Directory.Exists(Root)) throw new Exception("Unexpected test collision");
            Env=new Locations(Root);
            if (existing!=null)
            {
                // The only pre-built test directory allowed here is the junction fixture.
                if (Root!=Env.TestRoot || !Paths.Exists(Root)) throw new Exception("Unexpected fixture root");
                var data=Path.Combine(Env.Roaming,Edition.Glass.DataName);
                var protectedDir=Path.Combine(Root,"We1Link");
                string sentinel=Path.Combine(protectedDir,"sentinel.txt");
                if (!Paths.Exists(Env.Roaming) || !Paths.Exists(data) || !Paths.Exists(protectedDir) || !Paths.Exists(sentinel)
                    || Directory.GetFileSystemEntries(Root).Length!=2 || Directory.GetFileSystemEntries(protectedDir).Length!=1
                    || Directory.GetFileSystemEntries(Env.Roaming).Length!=1 || Directory.GetFileSystemEntries(data).Length!=1
                    || (File.GetAttributes(Path.Combine(data,"Cache")) & FileAttributes.ReparsePoint)==0
                    || new FileInfo(sentinel).Length!=17 || File.ReadAllText(sentinel)!="protected fixture")
                    throw new Exception("Unexpected fixture contents");
            }
            RegistryView=new UserRegistry(Env);
            Install=Path.Combine(Root,@"磁盘 D\常用软件 # (校区)\campus-link-liquid");
            Directory.CreateDirectory(Root);
            if (Registry.CurrentUser.OpenSubKey(Env.RegRoot)!=null) throw new Exception("Unexpected key collision");
            foreach(var p in Env.ShortcutRoots.Concat(new[]{Env.Roaming,Env.ProgramRoot})) Directory.CreateDirectory(p);
        }
        internal string Data(Edition e) { return Path.Combine(Env.Roaming,e.DataName); }
        internal string Place(string folder,string name)
        {
            string p=Path.Combine(folder,name);
            Directory.CreateDirectory(Path.GetDirectoryName(p));
            File.WriteAllText(p,"fixture "+Guid.NewGuid());
            return p;
        }
        internal void Write(string part,string name,string value)
        {
            using(var k=Registry.CurrentUser.CreateSubKey(RegistryView.PathOf(part))) k.SetValue(name,value);
        }
        internal string Link(Edition e,string target)
        {
            var file=Path.Combine(Env.Desktop,e.LinkName+".lnk");
            dynamic shell=Activator.CreateInstance(Type.GetTypeFromProgID("WScript.Shell"));
            dynamic link=shell.CreateShortcut(file);
            try { link.TargetPath=target; link.Save(); }
            finally { Marshal.FinalReleaseComObject(link); Marshal.FinalReleaseComObject(shell); }
            return file;
        }
        internal string Binary(Edition e) { return Path.Combine(AppDomain.CurrentDomain.BaseDirectory,e==Edition.Classic?"CLASSIC.exe":e==Edition.Special?"SPECIAL.exe":e==Edition.Glass?"GLASS.exe":"OTHER.exe"); }
        internal void Program(Edition e,string folder=null, bool register=true)
        {
            folder=folder??Install;
            string version=e==Edition.Classic?"1.1.1":e==Edition.Special?"1.3.0":"1.5.4";
            Directory.CreateDirectory(folder);
            File.Copy(Binary(e),Path.Combine(folder,e.Exe));
            File.Copy(Binary(e),Path.Combine(folder,e.Uninstaller));
            Place(folder,@"locales\zh-CN.pak");
            var observer=Path.Combine(folder,@"resources\app.asar.unpacked\dist\CampusLink.NetworkObserver.exe");
            Directory.CreateDirectory(Path.GetDirectoryName(observer));
            File.Copy(Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"CampusLink.NetworkObserver.exe"),observer);
            byte[] body=Encoding.UTF8.GetBytes("{\"name\":\""+e.Package+"\",\"version\":\""+version+"\",\"main\":\"electron/main.cjs\"}");
            byte[] json=Encoding.UTF8.GetBytes("{\"files\":{\"package.json\":{\"size\":"+body.Length+",\"offset\":\"0\"}}}");
            using(var w=new BinaryWriter(File.Create(Path.Combine(folder,@"resources\app.asar"))))
            {
                w.Write(4); w.Write(json.Length+8); w.Write(json.Length+4); w.Write(json.Length); w.Write(json); w.Write(body);
            }
            if (register) Register(e,version,folder);
        }
        internal void Register(Edition e,string version,string folder)
        {
            string un=UserRegistry.Uninstall+e.Guid;
            Write(un,"DisplayName",e.Product+" "+version);
            Write(un,"DisplayVersion",version);
            Write(un,"UninstallString","\""+Path.Combine(folder,e.Uninstaller)+"\" /currentuser");
            Write(e.Guid,"InstallLocation",folder);
            Write(e.Guid,"ShortcutName",e.LinkName);
        }
        internal Report Scan() { return new Scanner(Env).Scan(); }
        internal Outcome Run(Report report,params Edition[] editions) { return new Cleanup(Env).Run(report,editions,(n,msg)=>{}); }
        internal string Sum(string file) { using(var sha=SHA256.Create()) return Convert.ToBase64String(sha.ComputeHash(File.ReadAllBytes(file))); }
        void Drop(string path)
        {
            if(!Paths.Within(path,Root)) throw new Exception("Unbounded test path");
            var flags=File.GetAttributes(path);
            if ((flags & FileAttributes.Directory)==0) { File.Delete(path); return; }
            if ((flags & FileAttributes.ReparsePoint)==0)
                foreach(var file in Directory.EnumerateFileSystemEntries(path)) Drop(file);
            Directory.Delete(path,false);
        }
        public void Dispose()
        {
            if(Env.TestRoot!=Root || Env.RegRoot!=@"Software\"+Path.GetFileName(Root)) throw new Exception("Test scope mismatch");
            Registry.CurrentUser.DeleteSubKeyTree(Env.RegRoot,false);
            Drop(Root);
        }
    }

    internal static class Safety
    {
        [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)]
        static extern bool CreateHardLink(string link,string existing,IntPtr security);
        static readonly Edition glass=Edition.Glass, special=Edition.Special, classic=Edition.Classic;
        static int count;
        static void Check(bool value,string reason="Assertion failed") { if(!value) throw new Exception(reason); }
        static void ExpectBlock(Action action)
        {
            try {action();} catch(UnsafeTarget){return;}
            throw new Exception("not blocked");
        }
        static void Case(string name,Action<Sandbox> run,string path=null)
        {
            using(var s=new Sandbox(path)) run(s);
            Console.WriteLine("PASS "+(++count)+" "+name);
        }
        [STAThread] static int Main(string[] args)
        {
            try { Tests(args[0]); Console.WriteLine("Passed: "+count); return 0; }
            catch(Exception ex){Console.Error.WriteLine(ex);return 1;}
        }
        static void Tests(string junctionRoot)
        {
            Case("reparse point to protected data",s=>{
                var p=Path.Combine(s.Root,@"We1Link\sentinel.txt");string hash=s.Sum(p);
                var report=s.Scan();
                Check(!report.For(glass).Safe && report.HasRisk);
                ExpectBlock(()=>s.Run(report,glass));
                Check(s.Sum(p)==hash);
            },junctionRoot);
            Case("all editions, custom directory, cleanup, registry isolation and second scan",s=>{
                s.Program(glass);
                s.Program(special,Path.Combine(s.Env.ProgramRoot,special.Package));
                foreach(var e in Edition.All)
                {
                    s.Place(s.Data(e),"settings.json"); s.Place(s.Data(e),"settings.json.bak-20261016");
                    s.Place(s.Data(e),"Local State"); s.Place(s.Data(e),@"Cache\Cache_Data\data_0");
                }
                var up=Directory.CreateDirectory(Path.Combine(s.Env.Local,glass.Package+"-updater"));
                File.Copy(s.Binary(glass),Path.Combine(up.FullName,"installer.exe"));
                Directory.CreateDirectory(Path.Combine(s.Env.ProgramRoot,glass.Package));
                var target=Path.Combine(s.Install,glass.Exe);
                s.Link(glass,target);
                s.Write(UserRegistry.Run,glass.AppId,"\""+target+"\" --autostart");
                s.Write(UserRegistry.Approved,glass.AppId,"fixture");
                s.Write(UserRegistry.Notifications+glass.AppId,"Enabled","1");
                s.Write(UserRegistry.Identity+glass.AppId,"DisplayName",glass.Product);
                s.Write(UserRegistry.Run,"cn.w3f7.we1link","We1Link.exe");
                s.Write(UserRegistry.Notifications+"cn.w3f7.we1link","Enabled","1");
                string[] files={s.Place(s.Env.Roaming,@"We1Link\settings.json"),s.Place(s.Env.ProgramRoot,@"We1Link\We1Link.exe"),s.Place(s.Root,@"project\.git\HEAD"),s.Place(s.Root,@"project\release\Campus-Link-Setup-1.1.2.exe")};
                var hashes=files.Select(s.Sum).ToArray();
                var before=s.Scan();
                Check(!before.HasRisk,String.Join(";",before.Warnings.Concat(before.Groups.SelectMany(g=>g.Risks))));
                Check(before.Found.Count()==3 && before.For(glass).Version=="1.5.4" && before.For(glass).Registry.Count==6,
                    "scan "+before.Found.Count()+" "+before.For(glass).Version+" "+String.Join(",",before.For(glass).Registry.Select(k=>k.Title)));
                int n=before.Groups.Sum(g=>g.Files);
                var result=s.Run(before,Edition.All);
                Check(result.Completed==3 && result.FileCount==n && result.RegistryCount==8 && !result.After.Found.Any(),String.Join(";",result.Details));
                Check(files.Select(s.Sum).SequenceEqual(hashes),"changed fixture");
                using (var run=s.RegistryView.Read(UserRegistry.Run)) Check(UserRegistry.Text(run,"cn.w3f7.we1link")=="We1Link.exe");
                using (var key=s.RegistryView.Read(UserRegistry.Notifications+"cn.w3f7.we1link")) Check(key!=null);
                Check(!s.Scan().Found.Any());
            });
            Case("legacy product and shortcut",s=>{
                s.Program(classic,Path.Combine(s.Env.ProgramRoot,classic.Package));
                s.Link(classic,Path.Combine(s.Env.ProgramRoot,classic.Package,classic.Exe));
                var report=s.Scan(); Check(report.For(classic).Installed && !report.HasRisk);
                Check(!s.Run(report,classic).After.Found.Any());
            });
            Case("residual data and selective cleanup",s=>{
                var a=s.Place(s.Data(classic),"settings.json");var b=s.Place(s.Data(special),"settings.json");
                string hash=s.Sum(b);
                Check(s.Run(s.Scan(),classic).Completed==1);
                Check(!File.Exists(a)&&s.Sum(b)==hash);
            });
            Case("orphan uninstall record",s=>{
                s.Register(glass,"1.5.4",s.Install); Check(s.Run(s.Scan(),glass).RegistryCount==2);
            });
            Case("only remove an empty custom directory with the dedicated application name",s=>{
                Directory.CreateDirectory(s.Install);
                s.Register(glass,"1.5.4",s.Install);
                Check(s.Run(s.Scan(),glass).DirectoryCount==1 && !Directory.Exists(s.Install));
                var shared=Path.Combine(s.Root,"Documents");
                Directory.CreateDirectory(shared);
                s.Register(glass,"1.5.4",shared);
                Check(s.Run(s.Scan(),glass).DirectoryCount==0 && Directory.Exists(shared));
            });
            Case("suspicious registry command",s=>{
                s.Program(glass); s.Write(UserRegistry.Uninstall+glass.Guid,"UninstallString","cmd.exe /c ignored");
                Check(!s.Scan().For(glass).Safe && File.Exists(Path.Combine(s.Install,glass.Exe)));
            });
            Case("different observer renamed to the historical name",s=>{
                s.Program(glass);
                File.Copy(s.Binary(null),Path.Combine(s.Install,@"resources\app.asar.unpacked\dist\CampusLink.NetworkObserver.exe"),true);
                Check(!s.Scan().For(glass).Safe);
            });
            Case("pending update cache with verified product",s=>{
                var folder=Path.Combine(s.Env.Local,glass.Package+"-updater","pending");
                s.Place(folder,"update-info.json");
                Check(!s.Scan().For(glass).Safe);
                File.Copy(s.Binary(glass),Path.Combine(folder,"Campus-Link-Glass-Setup-1.5.4.exe"));
                Check(s.Run(s.Scan(),glass).FileCount==2);
            });
            Case("mixed program folder",s=>{
                s.Program(glass); s.Place(s.Install,"holiday.jpg");
                Check(!s.Scan().For(glass).Safe);
            });
            Case("developer checkout",s=>{
                s.Program(glass);s.Place(Path.GetDirectoryName(s.Install),@".git\HEAD");
                Check(!s.Scan().For(glass).Safe);
            });
            Case("other product and protected folder names",s=>{
                s.Program(glass);File.Copy(s.Binary(null),Path.Combine(s.Install,glass.Exe),true);
                Check(!s.Scan().For(glass).Safe);
                foreach(var x in new[]{@"We1Link\campus-link-liquid",@"release\campus-link-liquid",@"GitHub-校园网示例\CampUsLink\dist",@"src\foo","node_modules"})
                    ExpectBlock(()=>Paths.Check(s.Env,Path.Combine(s.Root,x),true));
            });
            Case("hard link out of data root",s=>{
                var x=s.Place(s.Root,@"We1Link\sentinel.txt");Directory.CreateDirectory(s.Data(glass));
                Check(CreateHardLink(Path.Combine(s.Data(glass),"settings.json"),x,IntPtr.Zero));
                Check(!s.Scan().For(glass).Safe);
            });
            Case("nested unknown file, backups and credentials",s=>{
                s.Place(s.Data(special),@"Cache\Cache_Data\homework.docx");
                s.Place(s.Data(special),"settings.json.bak-20261016");
                Check(!s.Scan().For(special).Safe);
            });
            Case("running client before and after confirmation",s=>{
                string path=s.Place(s.Data(glass),"settings.json"); var prev=s.Scan();
                s.Env.SimulatedRunning.Add(glass.Exe);
                Check(s.Scan().Running);
                ExpectBlock(()=>s.Run(s.Scan(),glass));
                Check(s.Run(prev,glass).Skipped==1 && File.Exists(path));
            });
            Case("locked file blocks whole version",s=>{
                s.Program(glass); var p=s.Place(s.Data(glass),"settings.json"); var before=s.Scan();
                using (var locked=File.Open(p,FileMode.Open,FileAccess.Read,FileShare.None))
                {
                    var r=s.Run(before,glass);Check(r.FileCount==0 && r.RegistryCount==0 && File.Exists(p));
                }
                Check(s.Run(s.Scan(),glass).Completed==1);
            });
            Case("read-only file preflight",s=>{
                var p=s.Place(s.Data(glass),"settings.json");
                try {File.SetAttributes(p,FileAttributes.ReadOnly);
                    var res=s.Run(s.Scan(),glass);Check(res.Skipped+res.Failed>0 && File.Exists(p));}
                finally {if(File.Exists(p)) File.SetAttributes(p,FileAttributes.Normal);}
            });
            Case("permission denied on a fixture subdirectory",s=>{
                var file=s.Place(s.Data(glass),@"GPUCache\data_0");
                var folder=Path.GetDirectoryName(file);
                var preview=s.Scan();
                var denied=Directory.GetAccessControl(folder);
                FileSystemAccessRule rule;
                using(var identity=WindowsIdentity.GetCurrent())
                    rule=new FileSystemAccessRule(identity.User,FileSystemRights.ListDirectory,AccessControlType.Deny);
                denied.AddAccessRule(rule);
                try {
                    Directory.SetAccessControl(folder,denied);
                    Check(!s.Scan().For(glass).Safe);
                    Check(s.Run(preview,glass).FileCount==0);
                }
                finally {
                    denied.RemoveAccessRuleSpecific(rule);
                    Directory.SetAccessControl(folder,denied);
                }
                Check(File.Exists(file));
            });
            Case("orphan updater only and early temporary preferences",s=>{
                var updater=Directory.CreateDirectory(Path.Combine(s.Env.Local,special.Package+"-updater"));
                File.Copy(s.Binary(classic),Path.Combine(updater.FullName,"installer.exe"));
                Check(s.Run(s.Scan(),classic).FileCount==1);
                s.Place(s.Data(classic),"settings.json.4424.tmp");
                Check(s.Run(s.Scan(),classic).FileCount==1);
            });
            Case("replaced object with identical size",s=>{
                var p=s.Place(s.Data(glass),"settings.json"); var prev=s.Scan();
                File.Move(p,Path.Combine(s.Root,"old")); s.Place(s.Data(glass),"settings.json");
                Check(s.Run(prev,glass).Skipped==1 && File.Exists(p));
            });
            Case("changed registration stops cleanup",s=>{
                s.Program(glass);var prev=s.Scan();s.Write(glass.Guid,"InstallLocation",s.Root);
                Check(s.Run(prev,glass).Skipped==1 && Directory.Exists(s.Install));
            });
            Case("foreign shortcut and startup value",s=>{
                s.Program(glass); string bad=s.Link(glass,Path.Combine(s.Root,@"We1Link\We1Link.exe"));
                s.Write(UserRegistry.Run,glass.AppId,"We1Link.exe");
                var prev=s.Scan(); Check(prev.Warnings.Count==2);
                s.Run(prev,glass); Check(File.Exists(bad));
                using(var run=s.RegistryView.Read(UserRegistry.Run))Check(UserRegistry.Text(run,glass.AppId)=="We1Link.exe");
            });
            Case("shared notification registry retained for unselected edition",s=>{
                s.Program(special);s.Place(s.Data(classic),"settings.json");
                s.Write(UserRegistry.Notifications+special.AppId,"Enabled","1");
                s.Run(s.Scan(),special);
                using(var k=s.RegistryView.Read(UserRegistry.Notifications+special.AppId)) Check(k!=null);
            });
            Case("shared notification registry retained when another edition fails",s=>{
                s.Program(special);var f=s.Place(s.Data(classic),"settings.json");
                s.Write(UserRegistry.Notifications+classic.AppId,"Enabled","1");
                var preview=s.Scan();
                using(var locked=File.Open(f,FileMode.Open,FileAccess.Read,FileShare.None))
                    s.Run(preview,special,classic);
                using(var k=s.RegistryView.Read(UserRegistry.Notifications+special.AppId)) Check(k!=null);
                Check(!s.Run(s.Scan(),classic).After.Found.Any());
            });
            Case("both desktop editions selected, shared registration removed once",s=>{
                s.Program(special);s.Place(s.Data(classic),"settings.json");
                s.Write(UserRegistry.Notifications+classic.AppId,"Enabled","1");
                var outcome=s.Run(s.Scan(),special,classic);
                Check(!outcome.After.Found.Any() && outcome.Completed==2 && outcome.RegistryCount==3);
            });
            Case("scope protects the real user, aliases and arbitrary targets",s=>{
                ExpectBlock(()=>Paths.Check(s.Env,@"C:\Windows",true));
                ExpectBlock(()=>Paths.Check(s.Env,@"\\server\share\campus-link",true));
                ExpectBlock(()=>Paths.Check(s.Env,s.Root+@"\folder\..\target",true));
                foreach (var segment in new[]{@"#工程",@"#工程\apps",@"#工程\apps\old\campus-link-liquid",@"GitHub-校园网示例\old",@"CampusLink-液态玻璃版"})
                    ExpectBlock(()=>Paths.Check(s.Env,Path.Combine(s.Root,segment),true));
                ExpectBlock(()=>Paths.Check(new Locations(),@"C:\Users\SomeoneElse\AppData\Local\Programs\campus-link",true));
                ExpectBlock(()=>Paths.Check(s.Env,s.Root+@"\a:stream",true));
                if (new DriveInfo(@"D:\").DriveType==DriveType.Fixed) Paths.Check(new Locations(),@"D:\示例应用\校园网 (测试)\campus-link-liquid",true);
                ExpectBlock(()=>s.Run(s.Scan(),new Edition[0]));
            });
        }
    }
}
#endif
