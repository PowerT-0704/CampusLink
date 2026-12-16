using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32;

namespace LanCleaner
{
    internal sealed class RegItem
    {
        internal string Key, Value, Signature, Title;
        internal bool Shared;
        internal string Address { get { return @"HKCU\"+Key+(Value==null?"":"  ·  "+Value); } }
    }

    internal sealed class UserRegistry
    {
        internal const string Win=@"Microsoft\Windows\CurrentVersion\";
        internal const string Uninstall=Win+@"Uninstall\";
        internal const string Run=Win+"Run";
        internal const string Approved=Win+@"Explorer\StartupApproved\Run";
        internal const string Notifications=Win+@"Notifications\Settings\";
        internal const string Identity=@"Classes\AppUserModelId\";
        internal const string InstallFields="InstallLocation|KeepShortcuts|ShortcutName|MenuDirectory";
        internal const string UninstallFields="DisplayName|UninstallString|QuietUninstallString|DisplayVersion|DisplayIcon|Publisher|Comments|HelpLink|URLInfoAbout|URLUpdateInfo|Readme|NoModify|NoRepair|EstimatedSize|InstallLocation|InstallDate|Language|Version|VersionMajor|VersionMinor";
        internal const string NoticeFields="Enabled|ShowInActionCenter|ShowBanner|SoundFile|ShowOnLockScreen|LastNotificationAddedTime|LastNotificationAddedTimeUtc|LastNotificationAddedTimeLocal|Rank|AllowNotificationSound|AllowContentAboveLock|MaxNotifications|ShowInNotificationCenter|BadgeEnabled";
        internal const string IdentityFields="DisplayName|IconUri|IconBackgroundColor|CustomActivator|ShowInSettings";
        readonly Locations host;
        internal UserRegistry(Locations h) { host=h; }
        internal string PathOf(string suffix) { return host.RegRoot+@"\"+suffix; }
        internal RegistryKey Read(string part) { return Registry.CurrentUser.OpenSubKey(PathOf(part),false); }
        internal static string Text(RegistryKey key,string name)
        {
            if (key==null) return "";
            object value=key.GetValue(name,null,RegistryValueOptions.DoNotExpandEnvironmentNames);
            if (value==null) return "";
            if (!(value is string)) throw new UnsafeTarget("注册表字段类型异常");
            return (string)value;
        }

        static string Snapshot(RegistryKey key,string name)
        {
            if (key==null || (name==null && key.SubKeyCount!=0)) throw new UnsafeTarget("注册项已变更或含其他子项");
            using (var bytes=new MemoryStream())
            using (var writer=new BinaryWriter(bytes))
            using (var digest=SHA256.Create())
            {
                var names=name==null?key.GetValueNames().OrderBy(n=>n,StringComparer.Ordinal).ToArray():new[]{name};
                writer.Write(key.Name);
                foreach(string n in names)
                {
                    var value=key.GetValue(n,null,RegistryValueOptions.DoNotExpandEnvironmentNames);
                    if (value==null) throw new UnsafeTarget("注册项已变化");
                    writer.Write(n);
                    writer.Write((int)key.GetValueKind(n));
                    if (value is byte[]) writer.Write(Convert.ToBase64String((byte[])value));
                    else if (value is string[]) throw new UnsafeTarget("未知注册项类型");
                    else writer.Write(value.ToString());
                }
                writer.Flush();
                return Convert.ToBase64String(digest.ComputeHash(bytes.ToArray()));
            }
        }

        internal RegItem Whole(string key,RegistryKey opened,string allowed,string label)
        {
            var fields=allowed.Split('|');
            if (opened.GetValueNames().Any(n=>!fields.Contains(n,StringComparer.OrdinalIgnoreCase)))
                throw new UnsafeTarget("注册项中混有未知字段");
            return new RegItem { Key=PathOf(key), Title=label, Signature=Snapshot(opened,null) };
        }
        internal RegItem Single(string key,RegistryKey opened,string value,string label)
        {
            return new RegItem { Key=PathOf(key), Value=value, Title=label, Signature=Snapshot(opened,value) };
        }
        internal void Verify(RegItem r)
        {
            if (!r.Key.StartsWith(host.RegRoot+"\\",StringComparison.OrdinalIgnoreCase)) throw new UnsafeTarget("注册项超出当前用户范围");
            using (var k=Registry.CurrentUser.OpenSubKey(r.Key,false))
                if (Snapshot(k,r.Value)!=r.Signature) throw new UnsafeTarget("注册项已发生变化");
        }
        internal void Remove(RegItem r)
        {
#if TEST
            if (host.TestRoot==null) throw new InvalidOperationException("测试进程禁止修改真实注册表");
#endif
            Verify(r);
            if (r.Value==null)
            {
                Registry.CurrentUser.DeleteSubKey(r.Key,true);
            }
            else
            {
                using (var k=Registry.CurrentUser.OpenSubKey(r.Key,true))
                {
                    if (Snapshot(k,r.Value)!=r.Signature) throw new UnsafeTarget("启动项已发生变化");
                    k.DeleteValue(r.Value,true);
                }
            }
        }
    }

    internal static class LinkReader
    {
        [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
        class ShellLink {}
        [ComImport, Guid("000214F9-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        interface IShellLinkW
        {
            void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder file, int count, IntPtr data, uint flags);
            void GetIDList(out IntPtr ptr);
            void SetIDList(IntPtr ptr);
            void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int count);
            void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string value);
            void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder value, int count);
            void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string value);
            void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder args,int count);
        }
        internal static string Target(string file)
        {
            object obj=new ShellLink();
            try
            {
                ((IPersistFile)obj).Load(file,0);
                var link=(IShellLinkW)obj;
                var path=new StringBuilder(32768);
                var args=new StringBuilder(2048);
                link.GetPath(path,path.Capacity,IntPtr.Zero,4); // SLGP_RAWPATH, never call Resolve or launch a link.
                link.GetArguments(args,args.Capacity);
                if (args.Length!=0 && args.ToString()!="--autostart")
                    throw new UnsafeTarget("快捷方式带有未知参数");
                return path.ToString();
            }
            finally { Marshal.FinalReleaseComObject(obj); }
        }
    }
}
