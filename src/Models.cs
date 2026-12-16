using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Diagnostics;
using System.Reflection;

[assembly: AssemblyTitle("岚连专用清理工具")]
[assembly: AssemblyDescription("清理旧版岚连及其残留，仅适用于当前 Windows 用户")]
[assembly: AssemblyCompany("PowerT0704")]
[assembly: AssemblyCopyright("© 2026 PowerT0704")]
[assembly: AssemblyProduct("岚连专用清理工具")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

namespace LanCleaner
{
    internal sealed class Edition
    {
        internal readonly string Label, Product, DataName, LinkName, AppId, Package, Guid;
        internal string Exe { get { return Product + ".exe"; } }
        internal string Uninstaller { get { return "Uninstall " + Exe; } }
        internal Edition(string label, string product, string dataName, string shortcut, bool glass)
        {
            Label = label; Product = product; DataName = dataName; LinkName = shortcut;
            AppId = glass ? "cn.campuslink.glass" : "cn.campuslink.desktop";
            Package = glass ? "campus-link-liquid" : "campus-link";
            Guid = glass ? "c5b18f8f-4f1c-5789-b66d-b061ba0c010f" : "702b633d-12b4-5baf-afe4-87d20444a107";
        }

        internal const string GlassName = "岚连 · CDUTYB 专版（液态玻璃版）";
        internal const string SpecialName = "岚连 · CDUTYB 专版";
        internal static readonly Edition Glass = new Edition("岚连 · 液态玻璃版", GlassName, GlassName, GlassName, true);
        internal static readonly Edition Special = new Edition(SpecialName, SpecialName, SpecialName, SpecialName, false);
        internal static readonly Edition Classic = new Edition("岚连 · Campus Link", "Campus Link", "岚连 · Campus Link", "岚连 Campus Link", false);
        internal static readonly Edition[] All = { Glass, Special, Classic };
        internal bool Supports(string version)
        {
            Version v;
            if (!Version.TryParse(version, out v) || v.Major != 1 || v.Build < 0) return false;
            if (this == Classic) return v.Minor <= 1;
            if (this == Special) return v.Minor >= 2 && v.Minor <= 4;
            return v.Minor == 4 || v.Minor == 5;
        }
    }

    internal sealed class Locations
    {
        internal readonly string Local, Roaming, Desktop, Programs, Startup, RegRoot, Home, Tool;
        internal string ProgramRoot { get { return Path.Combine(Local, "Programs"); } }
        internal string[] ShortcutRoots { get { return new[] { Desktop, Programs, Startup }; } }

        internal Locations()
        {
            Local = Folder(Environment.SpecialFolder.LocalApplicationData);
            Roaming = Folder(Environment.SpecialFolder.ApplicationData);
            Home = Folder(Environment.SpecialFolder.UserProfile);
            Desktop = Folder(Environment.SpecialFolder.DesktopDirectory);
            Programs = Folder(Environment.SpecialFolder.Programs);
            Startup = Folder(Environment.SpecialFolder.Startup);
            RegRoot = "Software";
            Tool = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        }
        static string Folder(Environment.SpecialFolder name)
        {
            string path = Environment.GetFolderPath(name, Environment.SpecialFolderOption.DoNotVerify);
            if (String.IsNullOrWhiteSpace(path)) throw new InvalidOperationException("系统用户目录不可用");
            return path.TrimEnd('\\');
        }
#if TEST
        internal readonly string TestRoot;
        internal HashSet<string> SimulatedRunning = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        internal Locations(string root)
        {
            TestRoot = Path.GetFullPath(root);
            if (!Paths.Equal(Path.GetDirectoryName(TestRoot), Path.GetTempPath().TrimEnd('\\')) ||
                !System.Text.RegularExpressions.Regex.IsMatch(Path.GetFileName(root), @"^LanCleanerTest-[\da-f]{32}$"))
                throw new InvalidOperationException("隔离目录无效");
            Home = root;
            Local = Path.Combine(root,"Local");
            Roaming = Path.Combine(root,"Roaming");
            Desktop = Path.Combine(root,"Desktop");
            Programs = Path.Combine(root,"Menu");
            Startup = Path.Combine(root,"Startup");
            RegRoot = @"Software\" + Path.GetFileName(root);
            Tool = AppDomain.CurrentDomain.BaseDirectory.TrimEnd('\\');
        }
#endif
        internal bool Running()
        {
#if TEST
            if (TestRoot != null) return SimulatedRunning.Count > 0;
#endif
            foreach (var file in Edition.All.Select(e=>e.Exe).Concat(new[]{"CampusLink.NetworkObserver.exe"}))
            {
                // A same-name process which cannot be verified is also a reason to wait.
                var matches = Process.GetProcessesByName(Path.GetFileNameWithoutExtension(file));
                if (matches.Length > 0)
                {
                    foreach (var process in matches) process.Dispose();
                    return true;
                }
            }
            return false;
        }
    }

    internal enum Kind { Program, Data, Update, Shortcut, Empty }
    internal sealed class Item
    {
        internal string Root, Note;
        internal Kind Kind;
        internal List<Entry> Entries = new List<Entry>();
        internal long Size { get { return Entries.Sum(x=>x.Length); } }
        internal int Files { get { return Entries.Count(x=>!x.IsDirectory); } }
        internal string Title
        {
            get { return new[] { "程序文件", "账号、设置与缓存", "更新缓存", "快捷方式", "空安装目录" }[(int)Kind]; }
        }
    }

    internal sealed class Group
    {
        internal readonly Edition Edition;
        internal readonly List<Item> Items = new List<Item>();
        internal readonly List<RegItem> Registry = new List<RegItem>();
        internal readonly List<string> Risks = new List<string>();
        internal string Version = "";
        internal Group(Edition edition) { Edition = edition; }
        internal bool Found { get { return Items.Count + Registry.Count + Risks.Count > 0; } }
        internal bool Safe { get { return Found && Risks.Count == 0; } }
        internal bool Installed { get { return Items.Any(i=>i.Kind==Kind.Program); } }
        internal int Files { get { return Items.Sum(i=>i.Files); } }
        internal long Size { get { return Items.Sum(i=>i.Size); } }
        internal void Block(string reason) { if (!Risks.Contains(reason)) Risks.Add(reason); }
        internal IEnumerable<string> Signature()
        {
            yield return Edition.Label;
            yield return Version;
            foreach (var i in Items.OrderBy(x=>x.Root,StringComparer.OrdinalIgnoreCase))
            {
                yield return i.Kind + ":" + i.Root;
                yield return i.Note;
                foreach (var f in i.Entries.OrderBy(e=>e.Path, StringComparer.OrdinalIgnoreCase)) yield return f.Stamp;
            }
            foreach (var r in Registry.OrderBy(e=>e.Key,StringComparer.OrdinalIgnoreCase)) yield return r.Signature;
        }
    }

    internal sealed class Report
    {
        internal readonly List<Group> Groups = Edition.All.Select(e=>new Group(e)).ToList();
        internal readonly List<string> Warnings = new List<string>();
        internal bool Running;
        internal Group For(Edition e) { return Groups.Single(g=>g.Edition==e); }
        internal IEnumerable<Group> Found { get { return Groups.Where(g=>g.Found); } }
        internal bool HasRisk { get { return Warnings.Count>0 || Groups.Any(g=>g.Risks.Count>0); } }
    }

    internal sealed class Outcome
    {
        internal int FileCount, RegistryCount, DirectoryCount, Completed, Skipped, Failed;
        internal long Bytes;
        internal readonly List<string> Details = new List<string>();
        internal Report After;
    }
    internal static class Format
    {
        internal static string Bytes(long count)
        {
            if (count >= 1073741824) return (count / 1073741824.0).ToString("0.##") + " GB";
            if (count >= 1048576) return (count / 1048576.0).ToString("0.#") + " MB";
            if (count >= 1024) return (count / 1024.0).ToString("0.#") + " KB";
            return count + " B";
        }
    }
}
