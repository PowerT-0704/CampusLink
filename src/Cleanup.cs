using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Microsoft.Win32.SafeHandles;

namespace LanCleaner
{
    // Acquire every target of a version before removing anything. Reject changed objects or
    // locked files. Directory names are never passed to a recursive removal API.
    internal sealed class Handles : IDisposable
    {
        readonly Dictionary<Entry,SafeFileHandle> open = new Dictionary<Entry,SafeFileHandle>();
        readonly HashSet<string> parents = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        readonly Dictionary<string,SafeFileHandle> ancestors = new Dictionary<string,SafeFileHandle>(StringComparer.OrdinalIgnoreCase);

        internal void Take(Locations host, Item item)
        {
            Paths.Check(host,item.Root,item.Kind==Kind.Program);
#if TEST
            if (host.TestRoot==null || !Paths.Within(item.Root,host.TestRoot)) throw new UnsafeTarget("测试不可访问真实目录");
#endif
            string[] parts=item.Root.Substring(3).Split('\\');
            string ancestor=item.Root.Substring(0,3);
            for(int i=0;i<parts.Length-1;i++)
            {
                ancestor=Path.Combine(ancestor,parts[i]);
                if (ancestors.ContainsKey(ancestor)) continue;
                var h=Native.Open(ancestor,false,true);
                ancestors.Add(ancestor,h);
                Native.VerifyPath(h,ancestor);
            }
            foreach (var entry in item.Entries)
            {
                if (!Paths.Within(entry.Path,item.Root)) throw new UnsafeTarget("发现清单外路径");
                if (item.Root!=entry.Path && !parents.Contains(Path.GetDirectoryName(entry.Path)))
                    throw new UnsafeTarget("父目录身份不明");
                var handle=Native.Open(entry.Path,true,true);
                open.Add(entry,handle);
                entry.Verify(handle);
                if (entry.IsDirectory) parents.Add(entry.Path);
                if (!entry.IsDirectory && (Native.Attributes(entry.Path)&FileAttributes.ReadOnly)!=0)
                    throw new UnsafeTarget("文件为只读，请检查权限");
            }
        }

        internal void ConfirmTree()
        {
            var expected=new HashSet<string>(open.Keys.Select(f=>f.Path),StringComparer.OrdinalIgnoreCase);
            foreach (var e in open)
            {
                e.Key.Verify(e.Value);
                if (!e.Key.IsDirectory) continue;
                if (Directory.EnumerateFileSystemEntries(e.Key.Path).Any(p=>!expected.Contains(p)))
                    throw new UnsafeTarget("目录中出现新文件");
            }
        }

        internal void Remove(Entry file)
        {
            var h=open[file];
            if (file.IsDirectory)
            {
                Native.VerifyPath(h,file.Path);
                if (Directory.EnumerateFileSystemEntries(file.Path).Any()) throw new UnsafeTarget("目录已不为空");
            }
            else file.Verify(h);
            Native.DisposeEntry(h);
            h.Dispose();
            if (Paths.Exists(file.Path)) throw new UnsafeTarget("文件仍处于占用状态");
        }

        public void Dispose()
        {
            foreach(var h in open.Values) h.Dispose();
            foreach(var h in ancestors.Values) h.Dispose();
        }
    }

    internal sealed class Cleanup
    {
        readonly Locations host;
        readonly UserRegistry registry;
        internal Cleanup(Locations host) { this.host=host; registry=new UserRegistry(host); }

        internal Outcome Run(Report preview,Edition[] selected,Action<int,string> progress,Action<string> onItem=null)
        {
#if TEST
            if(host.TestRoot==null) throw new InvalidOperationException("真实环境仅允许只读扫描");
#endif
            if (preview==null || preview.Running || selected.Length==0 || selected.Distinct().Count()!=selected.Length ||
                selected.Any(e=>!preview.For(e).Safe)) throw new UnsafeTarget("请选择已核实的版本");
            var result=new Outcome();
            Action<string> record=message=>{
                result.Details.Add(message);
                if(onItem!=null) onItem(message);
            };
            progress(0,"重新核对路径、版本与文件状态");
            int total=selected.Sum(e=>preview.For(e).Items.Sum(i=>i.Entries.Count)+preview.For(e).Registry.Count);
            int done=0;
            // Process the owner of shared desktop records last. If the other edition
            // was skipped, or its removal failed, those records must remain available.
            foreach(var edition in selected.OrderBy(e=>preview.For(e).Registry.Any(k=>k.Shared)))
            {
                var label=edition.Label;
                try
                {
                    // Never execute a path from a UI event or the initial scan. Reconstruct it from trusted discovery.
                    var fresh=new Scanner(host).Scan();
                    var group=fresh.For(edition);
                    if (fresh.Running) throw new UnsafeTarget("请先从托盘退出岚连");
                    if (!group.Safe || !group.Signature().SequenceEqual(preview.For(edition).Signature()))
                        throw new UnsafeTarget("扫描结果已变化，请重新扫描");
                    var shared=fresh.Found.Any(g=>g.Edition.AppId==edition.AppId && g.Edition!=edition);
                    var keys=group.Registry.Where(r=>!r.Shared || !shared).ToList();
                    if (keys.Count!=group.Registry.Count)
                    {
                        record("已跳过 · "+label+" · 其他版本仍需使用共用的注册信息，已保留");
                        result.Skipped++;
                    }
                    var items=group.Items.OrderBy(i=>i.Kind).ToArray();
                    using (var handles=new Handles())
                    {
                        foreach(var item in items) handles.Take(host,item);
                        handles.ConfirmTree();
                        foreach(var key in keys) registry.Verify(key);
                        if (host.Running()) throw new UnsafeTarget("检测到岚连正在运行，请先退出");
                        foreach(var item in items)
                        {
                            if (host.Running()) throw new UnsafeTarget("岚连已重新启动");
                            var action=label+" · "+item.Title;
                            progress(done*95/total,action);
                            foreach(var entry in item.Entries.AsEnumerable().Reverse())
                            {
                                handles.Remove(entry);
                                done++;
                                if(entry.IsDirectory) result.DirectoryCount++;
                                else { result.Bytes+=entry.Length; result.FileCount++; }
                                if (done%10==0) progress(done*95/total,action);
                            }
                            record("已清理 · "+action+" · "+item.Root);
                        }
                        // Keep the registration and shortcuts available if the program could not be removed.
                        foreach(var key in keys.OrderBy(r=>r.Title=="卸载记录"?2:r.Title=="安装位置"?1:0))
                        {
                            registry.Remove(key);
                            result.RegistryCount++; done++;
                            record("已清理 · "+label+" · "+key.Title);
                        }
                    }
                    result.Completed++;
                }
                catch(UnsafeTarget ex)
                {
                    result.Skipped++;
                    record("已跳过 · "+label+" · "+ex.Message);
                }
                catch(Exception ex)
                {
                    result.Failed++;
                    record("未完成 · "+label+" · "+Scanner.Problem(ex));
                }
            }
            progress(97,"复查已选版本及残留");
            result.After=new Scanner(host).Scan();
            foreach(var e in selected)
            {
                var remains=result.After.For(e);
                if (remains.Found) result.Details.Add("仍有残留 · "+e.Label+" · 请重新扫描并检查详情");
                foreach(var risk in remains.Risks) result.Details.Add(risk);
            }
            result.Details.AddRange(result.After.Warnings);
            progress(100,"复查结束");
            return result;
        }
    }
}
