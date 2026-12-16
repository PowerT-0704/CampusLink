# 岚连专用清理工具

[下载 v1.0.0](https://github.com/PowerT-0704/CampusLink/releases/tag/cleaner-v1.0.0) · Windows 10 / 11 x64 · PowerT0704

本分支独立维护岚连清理工具。需要岚连校园网客户端的同学可前往 [CampusLink 主分支](https://github.com/PowerT-0704/CampusLink/tree/main)。



> [!WARNING]
> **确认清理后，所选旧版的本地账号、密码、设置及备份文件会直接删除，无法通过本工具恢复。** 请先展开详情，核对路径和版本。

### 下载与使用

1. 下载 [CampusLink-Cleaner-1.0.0.exe](https://github.com/PowerT-0704/CampusLink/releases/download/cleaner-v1.0.0/CampusLink-Cleaner-1.0.0.exe) 和 [SHA-256 校验文件](https://github.com/PowerT-0704/CampusLink/releases/download/cleaner-v1.0.0/CampusLink-Cleaner-1.0.0.exe.sha256)。
2. 从系统托盘退出旧版岚连，微连可以继续运行。
3. 双击工具，展开每个版本查看文件路径和预计可释放空间，取消勾选要保留的版本。
4. 点击「开始清理」核对清单。点击「确认清理」后执行，结束时自动复查。

支持早期 Campus Link、岚连 CDUTYB 专版和液态玻璃版。仅处理当前 Windows 用户范围内能核实归属的项目。遇到不明文件、目录联接或身份冲突时会保留相关项目。工具不会强制结束进程、注销校园网或清理微连和开发工程。

### 文件校验

此版本未附数字签名。可在下载目录用 PowerShell 执行以下命令，结果应为 `True`。

```powershell
$file = '.\CampusLink-Cleaner-1.0.0.exe'
(Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -eq (Get-Content -LiteralPath "$file.sha256" -Raw).Split(' ')[0]
```

SHA-256 为 `ae3d8ac0e8016035640c332c27a5d6f841a21227518ac5610ff20ceb8d288d77`


## 范围与保护措施

- 只核对当前用户的已知程序位置、旧数据目录、更新缓存、快捷方式和相关注册表记录。不会遍历整个磁盘。
- 安装位置以注册记录、快捷方式、程序产品名、版本及应用归档为依据。个人数据仅核对文件元信息，不读取或解密密码。
- 先预览，后确认。确认页默认焦点在「取消」。执行前再次核对文件、注册项与进程状态。工具不运行旧卸载命令。
- 跳过工程、微连、重解析点、硬链接和不明文件。两个旧版共同使用的注册信息会保留到相关版本均移除后。
- 删除直接生效，不经过回收站，不覆写磁盘。意外中断时可能只完成部分清理，请按复查结果处理。
- 若只想查看，运行 `& .\CampusLink-Cleaner-1.0.0.exe --preview` 可禁用清理按钮。不提供静默清理或自定义删除路径参数。

## 从源码构建

需要 Windows x64、PowerShell 与系统 .NET Framework 4.x 的 64 位 C# 编译器及 WPF。在仓库根目录运行以下命令。

```powershell
# 生成 release 目录里的 EXE 与 SHA-256 校验文件
& .\scripts\build.ps1

# 或在构建后运行隔离测试、界面验证和只读入口检查
& .\scripts\build.ps1 -VisualChecks
```

源码位于 `src/`，窗口及图标位于 `assets/`，测试位于 `tests/`。构建使用系统组件，无需下载第三方依赖。重新编译时文件哈希可能变化，请用该次构建生成的校验文件核对。

测试在独立临时目录与测试注册表分支中执行删除，对实际用户环境仅做只读扫描。验证范围包括版本归属、链接保护、文件占用、权限不足、选择性清理、复查和四档 DPI 渲染。真实系统的安装差异与屏幕显示仍可能影响结果。
