# 岚连 v1.5.4 · 离线界面与客户端源码

[项目档案](../README.md) · [界面源码](src/) · [Windows 客户端选段](windows/) · [v1.5.3 完整版源码](https://github.com/PowerT-0704/CampusLink/tree/618e0cda0eb31efe3a0f32a3871d2104e256faed)

这里保留了 2026 年 12 月 10 日 Windows 测试阶段的界面。首页增加了校园网公告和留言入口。预览使用内存中的[示例数据](src/api.ts)，无需登录，不连接校园网，也不提交留言。登录和账号管理入口已禁用。

[![连接概览与公告入口](overview.png)](overview.png)

## 在浏览器中查看

使用 Node.js 24，在仓库根目录运行以下命令。已安装依赖时可直接执行第二行。

```sh
npm ci --ignore-scripts
npx --no-install vite --host 127.0.0.1 --port 5273 --strictPort
```

打开 [v1.5.4 离线预览](http://127.0.0.1:5273/archive/glass-v1.5.4/)，建议使用桌面浏览器。按 Ctrl+C 停止本地预览。

1. 在「连接概览」打开「校园网公告」，展开一条公告。
2. 打开「给开发者留言」→「我的留言」，查看示例回复。
3. 在「应用设置」切换经典和液态玻璃，在「开发日志」对照当时的改动。

[![留言界面示例](feedback.png)](feedback.png)

## 源码索引

| 想看的内容 | 入口 |
| --- | --- |
| 首页布局与留言窗口 | [App.tsx](src/App.tsx) |
| 公告的显示与确认 | [Announcements.ts](src/Announcements.ts) |
| 侧边栏与玻璃样式 | [Sidebar.tsx](src/Sidebar.tsx) · [styles-liquid.css](src/styles-liquid.css) |
| 版本记录 | [journal.ts](src/journal.ts) |
| Windows 网卡状态观察 | [C# 观察器](windows/windows-network-observer.cs) · [客户端封装](windows/windows-network.cjs) |
| 网络切换与已保存 Wi-Fi 的选择 | [网络状态](windows/campus-network.cjs) · [Wi-Fi 选择](windows/campus-wifi.cjs) · [模拟测试](windows/campus-wifi.test.cjs) |

预览复用主仓库的 React 依赖和检测间隔定义。Windows 选段不在浏览器中运行，部分模块通过相对路径复用仓库已有的客户端工具。测试使用模拟命令，不会切换本机网络。

```sh
node --test archive/glass-v1.5.4/windows/campus-wifi.test.cjs
```

此目录仅用于回看界面和客户端逻辑。它没有独立的桌面打包流程，也没有接入线上服务。
