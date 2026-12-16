using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text.RegularExpressions;

namespace LanCleaner
{
    // Only the installed Electron package manifest is inspected. Never open user data files.
    [DataContract] internal class ArchiveHeader
    {
        [DataMember(Name="files")] internal ArchiveFiles Files { get; set; }
    }
    [DataContract] internal class ArchiveFiles
    {
        [DataMember(Name="package.json")] internal ArchiveFile Manifest { get; set; }
    }
    [DataContract] internal class ArchiveFile
    {
        [DataMember(Name="offset")] internal string Offset { get; set; }
        [DataMember(Name="size")] internal int Size { get; set; }
    }
    [DataContract] internal class Package
    {
        [DataMember(Name="name")] internal string Name { get; set; }
        [DataMember(Name="main")] internal string Main { get; set; }
        [DataMember(Name="version")] internal string Version { get; set; }

        static T Parse<T>(byte[] data)
        {
            using (var stream = new MemoryStream(data))
                return (T)new DataContractJsonSerializer(typeof(T)).ReadObject(stream);
        }
        internal static string VersionOf(string file, Edition edition)
        {
            using (var reader = new BinaryReader(File.OpenRead(file)))
            {
                if (reader.ReadInt32()!=4) throw new UnsafeTarget("程序归档格式不符");
                int length=reader.ReadInt32(), payload=reader.ReadInt32(), json=reader.ReadInt32();
                if (length<8 || length>8388608 || payload!=length-4 || json<=0 || json>length-8)
                    throw new UnsafeTarget("程序归档目录无效");
                var entry=Parse<ArchiveHeader>(reader.ReadBytes(json)).Files.Manifest;
                long offset;
                if (entry==null || !Int64.TryParse(entry.Offset,out offset) || offset<0 ||
                    entry.Size<=0 || entry.Size>262144 || offset>reader.BaseStream.Length-length-8-entry.Size)
                    throw new UnsafeTarget("程序包清单无效");
                reader.BaseStream.Position = 8L+length+offset;
                var pkg=Parse<Package>(reader.ReadBytes(entry.Size));
                if (pkg.Name!=edition.Package || pkg.Main!="electron/main.cjs" || !edition.Supports(pkg.Version))
                    throw new UnsafeTarget("应用标识或版本不属于岚连");
                return pkg.Version;
            }
        }
    }

    internal static class Inventory
    {
        static HashSet<string> Names(string list) { return new HashSet<string>(list.Split('|'),StringComparer.OrdinalIgnoreCase); }
        static readonly HashSet<string> ProgramFolders = Names(@"locales|resources|resources\app.asar.unpacked|resources\app.asar.unpacked\dist");
        static readonly HashSet<string> ProgramFiles = Names(@"chrome_100_percent.pak|chrome_200_percent.pak|d3dcompiler_47.dll|dxcompiler.dll|dxil.dll|ffmpeg.dll|icudtl.dat|libEGL.dll|libGLESv2.dll|LICENSE.electron.txt|LICENSES.chromium.html|resources.pak|snapshot_blob.bin|v8_context_snapshot.bin|vk_swiftshader_icd.json|vk_swiftshader.dll|vulkan-1.dll|resources\app.asar|resources\elevate.exe|resources\app.asar.unpacked\dist\CampusLink.NetworkObserver.exe|uninstallerIcon.ico");
        static readonly HashSet<string> Locales = Names("af|am|ar|bg|bn|ca|cs|da|de|el|en-GB|en-US|es-419|es|et|fa|fi|fil|fr|gu|he|hi|hr|hu|id|it|ja|kn|ko|lt|lv|ml|mr|ms|nb|nl|pl|pt-BR|pt-PT|ro|ru|sk|sl|sr|sv|sw|ta|te|th|tr|uk|ur|vi|zh-CN|zh-TW");
        static readonly HashSet<string> UserFiles = Names("settings.json|Local State|Preferences|Secure Preferences|online-installation-id|online-presence-disabled|online-mailbox-key|online-announcements.json|DIPS|DIPS-wal|DIPS-shm|DIPS-journal|declarative_performance_observer.db|declarative_performance_observer.db-journal|SharedStorage|SharedStorage-wal|SharedStorage-shm|QuotaManager|QuotaManager-journal|TransportSecurity|Network Persistent State|Cookies|Cookies-journal|LOCK|LOG|LOG.old|Last Version|Last Browser|Visited Links|Web Data|Web Data-journal|OriginTrials|Trust Tokens|Trust Tokens-journal");
        static readonly HashSet<string> TopDirs = Names("Cache|Code Cache|GPUCache|DawnCache|DawnGraphiteCache|DawnWebGPUCache|GPUPersistentCache|GrShaderCache|ShaderCache|Dictionaries|Local Storage|Session Storage|Network|Shared Dictionary|blob_storage|Crashpad|IndexedDB|Service Worker|WebStorage");
        static readonly HashSet<string> NetworkFiles = Names("Cookies|Cookies-journal|Cookies-wal|Cookies-shm|Network Persistent State|NetworkDataMigrated|Trust Tokens|Trust Tokens-journal|TransportSecurity|Reporting and NEL|Reporting and NEL-journal|SCT Auditing Pending Reports|Network Action Predictor|Network Action Predictor-journal|Device Bound Sessions|Device Bound Sessions-journal");
        static readonly HashSet<string> CacheDirs = Names("Cache_Data|No_Vary_Search|electron-preload|js|wasm|index-dir|cache|DawnGraphiteCache|DawnWebGPUCache|GrShaderCache|ShaderCache|GPUCache");
        static readonly Regex TempSettings = Pattern(@"(?:settings\.json\.(?:bak(?:-\d{4,14})?|\d+\.tmp)|(?:settings\.json|Local State|online-announcements\.json)\.(?:[0-9]+\.)?[\da-f-]{36}\.(?:migration\.)?tmp)");
        static readonly Regex CacheFile = Pattern(@"(?:index|the-real-index|data_[0-9]+|f_[0-9a-f]{6,}|[a-f\d]{16}_(?:[0-9]+|s)|journal\.baj|snapshot\.baf|[A-F0-9]{64}-[A-F0-9]{64}\.cache|cache\.db(?:-wal|-shm)?|cache\.journal|db(?:-journal|-wal|-shm)?)");
        static readonly Regex LevelDb = Pattern(@"(?:CURRENT|LOCK|LOG(?:\.old)?|[\d]+\.(?:ldb|log|sst|dbtmp)|MANIFEST-\d+|OPTIONS-\d+)");
        static readonly Regex Blob = Pattern(@"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");
        static Regex Pattern(string pattern) { return new Regex(@"\A"+pattern+@"\z",RegexOptions.IgnoreCase|RegexOptions.CultureInvariant); }

        static bool UserPath(string relative,bool dir)
        {
            var parts=relative.Split('\\');
            var name=parts[parts.Length-1];
            if (parts.Length==1) return dir?TopDirs.Contains(name):UserFiles.Contains(name)||TempSettings.IsMatch(name);
            if (!TopDirs.Contains(parts[0]) || parts.Length>6) return false;
            switch (parts[0].ToLowerInvariant())
            {
                case "network": return !dir && parts.Length==2 && NetworkFiles.Contains(name);
                case "dictionaries": return !dir && parts.Length==2 && Regex.IsMatch(name,@"^[a-zA-Z-]+-\d+-\d+\.bdic$");
                case "local storage":
                case "session storage":
                case "indexeddb":
                case "webstorage":
                    if (dir) return Paths.Equal(name,"leveldb")||Paths.Equal(name,"file__0.indexeddb.leveldb");
                    return LevelDb.IsMatch(name) || name=="QuotaManager" || name=="QuotaManager-journal";
                case "blob_storage": return Blob.IsMatch(name);
                case "crashpad": return dir ? Names("reports|pending|completed|attachments|new").Contains(name)||Blob.IsMatch(name) :
                    name=="settings.dat"||name=="metadata"|| (Paths.Equal(Path.GetExtension(name),".dmp") && Blob.IsMatch(Path.GetFileNameWithoutExtension(name)));
                case "service worker": return dir ? name=="Database"||name=="ScriptCache"||name=="index-dir" : LevelDb.IsMatch(name)||CacheFile.IsMatch(name);
                default: return dir ? CacheDirs.Contains(name) || (parts[0]=="GPUPersistentCache" && Regex.IsMatch(name,@"^[A-Z2-7]{32}$")) : CacheFile.IsMatch(name);
            }
        }

        internal static bool Allowed(Edition e, Kind kind,string relative,bool dir)
        {
            if (kind==Kind.Program)
            {
                if (dir) return ProgramFolders.Contains(relative);
                if (Paths.Equal(relative,e.Exe) || Paths.Equal(relative,e.Uninstaller) || ProgramFiles.Contains(relative)) return true;
                return Paths.Equal(Path.GetDirectoryName(relative),"locales") && Paths.Equal(Path.GetExtension(relative),".pak")
                    && Locales.Contains(Path.GetFileNameWithoutExtension(relative));
            }
            if (kind==Kind.Data) return UserPath(relative,dir);
            if (kind!=Kind.Update) return false;
            if (dir) return Paths.Equal(relative,"pending");
            return Paths.Equal(relative,"installer.exe") || Paths.Equal(relative,@"pending\update-info.json") ||
                (Paths.Equal(Path.GetDirectoryName(relative),"pending") &&
                Regex.IsMatch(Path.GetFileName(relative),@"^Campus-Link-(Glass-)?Setup-1\.\d+\.\d+(-[a-z0-9-]+)?\.exe$",RegexOptions.IgnoreCase));
        }

        static void Collect(Item item,Edition e,string folder)
        {
            foreach (var path in Directory.EnumerateFileSystemEntries(folder))
            {
                if (item.Entries.Count>=16000) throw new UnsafeTarget("文件数量异常，请检查目录");
                var relative=path.Substring(item.Root.Length+1);
                var file=Entry.Read(path);
                if (!Allowed(e,item.Kind,relative,file.IsDirectory))
                    throw new UnsafeTarget("目录混有未知文件或工程内容，已整体保护");
                item.Entries.Add(file);
                if (file.IsDirectory) Collect(item,e,path);
            }
        }

        internal static Item Tree(string root,Kind kind,Edition e)
        {
            var item=new Item {Root=root,Kind=kind};
            var entry=Entry.Read(root);
            if (!entry.IsDirectory) throw new UnsafeTarget("此位置不是应用目录");
            item.Entries.Add(entry);
            Collect(item,e,root);
            return item;
        }

        internal static string BinaryVersion(string file, Edition e)
        {
            var version = FileVersionInfo.GetVersionInfo(file);
            string number=String.Join(".",version.ProductMajorPart,version.ProductMinorPart,version.ProductBuildPart);
            if (!Paths.Equal(version.ProductName,e.Product) || !e.Supports(number))
                throw new UnsafeTarget("文件产品标识或版本不匹配");
            return number;
        }

        internal static string VerifyProgram(Item item,Edition e,bool registered)
        {
            var versions=new HashSet<string>();
            bool main=false,archive=false;
            foreach (var entry in item.Entries)
            {
                var file=entry.Path;
                if (Paths.Equal(file,Path.Combine(item.Root,e.Exe))) { versions.Add(BinaryVersion(file,e)); main=true; }
                if (Paths.Equal(file,Path.Combine(item.Root,e.Uninstaller))) versions.Add(BinaryVersion(file,e));
                if (Paths.Equal(Path.GetFileName(file),"CampusLink.NetworkObserver.exe") &&
                    !Paths.Equal(FileVersionInfo.GetVersionInfo(file).OriginalFilename,"CampusLink.NetworkObserver.exe"))
                    throw new UnsafeTarget("网络观察程序与岚连标识不符");
                if (Paths.Equal(file,Path.Combine(item.Root,@"resources\app.asar"))) { versions.Add(Package.VersionOf(file,e)); archive=true; }
            }
            if (versions.Count!=1 || !(registered ? (main||archive) : (main&&archive)))
                throw new UnsafeTarget("缺少足够的岚连程序证据或版本冲突");
            return versions.Single();
        }
    }
}
