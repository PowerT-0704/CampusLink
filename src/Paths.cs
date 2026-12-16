using System;
using System.ComponentModel;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using Microsoft.Win32.SafeHandles;

namespace LanCleaner
{
    internal sealed class UnsafeTarget : Exception
    {
        internal UnsafeTarget(string reason) : base(reason) {}
    }

    internal static class Paths
    {
        internal static bool Equal(string x, string y) { return String.Equals(x, y, StringComparison.OrdinalIgnoreCase); }
        internal static bool Within(string path, string root)
        {
            return !String.IsNullOrEmpty(root) && (Equal(path,root) || path.StartsWith(root.TrimEnd('\\') + "\\", StringComparison.OrdinalIgnoreCase));
        }

        // No URL, shell command, device path, stream, 8.3 spelling or parent traversal.
        static readonly Regex Protected = new Regex(@"(^|\\)(?:#?工程|github[-_]校园网[^\\]*|\.git|\.svn|node_modules|\.vscode|\.idea|dev-data[^\\]*|We1Link[^\\]*|微连[^\\]*|CampusLink-Cleaner|CampusLink-液态玻璃版|CampusLink|CampusLink-Public|[^\\]*(?:备份|源码|backup)[^\\]*|release|artifacts|src|dist|build|win-unpacked|source|repos)(\\|$)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
        internal static void Check(Locations host, string path, bool installation)
        {
            if (String.IsNullOrEmpty(path) || path.Length < 4 || path.Length >= 248 ||
                !Regex.IsMatch(path,@"^[A-Za-z]:\\") || path.IndexOf(':',2)>=0 ||
                path.IndexOfAny(new[]{'*','?','/','|','"','<','>'})>=0 ||
                path.Substring(3).Split('\\').Any(n=>n.Length==0 || n.EndsWith(" ") || n.EndsWith(".") || n.Any(c=>Char.IsControl(c))) ||
                !Equal(path,Path.GetFullPath(path))) throw new UnsafeTarget("路径不是规范的本地绝对路径");
            if (Protected.IsMatch(path) || Within(host.Tool,path) ||
                Within(path,Environment.GetFolderPath(Environment.SpecialFolder.Windows)) ||
                Within(path,Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles)) ||
                Within(path,Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)) ||
                Within(path,Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData)) ||
                Within(host.Home,path) || Within(host.Roaming,path) || Within(host.Local,path) ||
                Within(host.Desktop,path) || Within(host.ProgramRoot,path) || Within(host.Programs,path) ||
                Within(host.Startup,path))
                throw new UnsafeTarget("路径属于受保护的工程、微连或系统目录");
            if (installation && (Within(path,host.Roaming) || Within(path,host.Desktop) ||
                Within(path,host.Programs) || Within(path,host.Startup)))
                throw new UnsafeTarget("安装位置与用户文件夹重叠");
            if (installation && Regex.IsMatch(path,@"^[a-zA-Z]:\\Users\\",RegexOptions.IgnoreCase) && !Within(path,host.Home))
                throw new UnsafeTarget("安装位置不在当前用户范围内");
#if TEST
            if (host.TestRoot != null && !Within(path,host.TestRoot)) throw new UnsafeTarget("已超出隔离范围");
#endif
            if (new DriveInfo(path.Substring(0,3)).DriveType!=DriveType.Fixed)
                throw new UnsafeTarget("仅处理本地固定磁盘");
        }

        internal static bool Exists(string path)
        {
            FileAttributes flags = Native.Attributes(path);
            if ((uint)flags!=0xffffffff)
            {
                if ((flags & FileAttributes.ReparsePoint)!=0) throw new UnsafeTarget("发现目录联接或重解析点");
                return true;
            }
            int code = Marshal.GetLastWin32Error();
            if (code==2 || code==3) return false;
            throw new Win32Exception(code);
        }

        internal static bool CheckedExists(Locations host, string path, bool installation)
        {
            Check(host,path,installation);
            string full=path.Substring(0,3);
            foreach (string part in path.Substring(3).Split('\\'))
            {
                full=Path.Combine(full,part);
                if (!Exists(full)) return false;
                using (var file=Native.Open(full,false,false)) { Native.VerifyPath(file,full); }
                if (installation && new[]{".git",".svn","package.json","node_modules","Cargo.toml","pyproject.toml"}.Any(n=>File.Exists(Path.Combine(full,n)) || Directory.Exists(Path.Combine(full,n))))
                    throw new UnsafeTarget("发现开发工程标志，已保护");
            }
            return true;
        }
    }

    internal static class Native
    {
        [StructLayout(LayoutKind.Sequential)]
        internal struct Info
        {
            internal uint Attr;
            internal System.Runtime.InteropServices.ComTypes.FILETIME Created, Access, Written;
            internal uint Volume, High, Low, Links, IndexHigh, IndexLow;
        }

        [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode, EntryPoint="GetFileAttributesW")]
        internal static extern FileAttributes Attributes(string path);
        [DllImport("kernel32.dll", SetLastError=true, CharSet=CharSet.Unicode)]
        static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint mode, uint options, IntPtr template);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern bool GetFileInformationByHandle(SafeFileHandle h, out Info info);
        [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
        static extern uint GetFinalPathNameByHandle(SafeFileHandle h, StringBuilder output, uint length, uint flags);
        [DllImport("kernel32.dll", SetLastError=true)]
        static extern bool SetFileInformationByHandle(SafeFileHandle h, int kind, ref byte data, uint size);

        internal static SafeFileHandle Open(string name, bool remove, bool pin)
        {
            // Read attributes only while scanning. For deletion keep the exact object pinned.
            var handle=CreateFile(name,0x80U | (remove?0x10000U:0U),remove?1U:(pin?3U:7U),IntPtr.Zero,3,0x02200000,IntPtr.Zero);
            if (handle.IsInvalid)
            {
                int code=Marshal.GetLastWin32Error(); handle.Dispose(); throw new Win32Exception(code);
            }
            return handle;
        }

        internal static Info VerifyPath(SafeFileHandle handle, string expected)
        {
            Info info;
            if (!GetFileInformationByHandle(handle,out info)) throw new Win32Exception();
            if ((info.Attr & 0x400)!=0 || ((info.Attr & 0x10)==0 && info.Links!=1))
                throw new UnsafeTarget("跳过重解析点或硬链接");
            var real=new StringBuilder(1024);
            uint len=GetFinalPathNameByHandle(handle,real,(uint)real.Capacity,0);
            if (len==0 || len>=real.Capacity || !Paths.Equal(real.ToString(),@"\\?\"+expected))
                throw new UnsafeTarget("真实路径与目标路径不一致");
            return info;
        }

        internal static void DisposeEntry(SafeFileHandle h)
        {
            // FileDispositionInfo never removes the contents of a directory.
            byte delete=1;
            if (!SetFileInformationByHandle(h,4,ref delete,1)) throw new Win32Exception();
        }
    }

    internal sealed class Entry
    {
        internal readonly string Path, Stamp;
        internal readonly long Length;
        internal readonly bool IsDirectory;

        Entry(string path,Native.Info info)
        {
            Path=path;
            IsDirectory=(info.Attr&0x10)!=0;
            Length=IsDirectory?0:((long)info.High<<32)+info.Low;
            Stamp=String.Join("|",path,info.Volume,info.IndexHigh,info.IndexLow,info.Created.dwHighDateTime,
                info.Created.dwLowDateTime,info.Written.dwHighDateTime,info.Written.dwLowDateTime,Length,info.Attr);
        }

        internal static Entry Read(string path)
        {
            if (path.Length>=248) throw new UnsafeTarget("路径超出安全长度");
            using (var handle=Native.Open(path,false,false)) return new Entry(path,Native.VerifyPath(handle,path));
        }

        internal void Verify(SafeFileHandle handle)
        {
            if (new Entry(Path,Native.VerifyPath(handle,Path)).Stamp!=Stamp) throw new UnsafeTarget("扫描后文件或目录已发生变化");
        }
    }
}
