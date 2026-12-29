<div align="center">

<img src="assets/icon.png" width="88" alt="岚连 Campus Link 图标" />

# 岚连 Campus Link · CDUTYB 专版

> Windows v1.5.3 支持宜宾校区在线设备管理、按方案保存多个账号，并改进开机连接、首页状态恢复和托盘效率模式。

**简单连接，自在校园。**

面向 Windows 和 macOS 的轻巧校园网认证工具，让连接、守护与方案管理更省心。

[![全平台版本](https://img.shields.io/github/v/release/PowerT-0704/CampusLink?style=flat-square&color=159b7d)](https://github.com/PowerT-0704/CampusLink/releases/latest)
[![下载次数](https://img.shields.io/github/downloads/PowerT-0704/CampusLink/total?style=flat-square&color=439fa8)](https://github.com/PowerT-0704/CampusLink/releases)
[![构建状态](https://github.com/PowerT-0704/CampusLink/actions/workflows/release.yml/badge.svg?branch=main)](https://github.com/PowerT-0704/CampusLink/actions/workflows/release.yml)
[![GitHub Stars](https://img.shields.io/github/stars/PowerT-0704/CampusLink?style=flat-square&color=e9b44c)](https://github.com/PowerT-0704/CampusLink/stargazers)

[**📥 Windows v1.5.3**](https://github.com/PowerT-0704/CampusLink/releases/tag/v1.5.3) · [**macOS v1.5.0**](https://github.com/PowerT-0704/CampusLink/releases/tag/v1.5.0) · [**🌐 项目官网**](https://w3f7.cn/campuslink/) · [**📖 专版使用指南**](docs/usage.md) · [**💬 上游问题反馈**](https://github.com/65658dsf/CampusLink/issues) · [**百度网盘 · 历史下载**](https://pan.baidu.com/s/1dmoMOwaPIfFuN6KqfQs-FA?pwd=kmem)

[**🗂️ 岚连项目档案**](archive/README.md) · [原版与液态玻璃版](archive/README.md#客户端时间线) · [v1.5.4 离线预览](archive/glass-v1.5.4/README.md) · [旧版官网](archive/site-v1.4.1/README.md) · [清理工具](https://github.com/PowerT-0704/CampusLink/tree/tools/campuslink-cleaner)

开发者：**[PowerT-0704](https://github.com/PowerT-0704)**

<p><sub>Windows <strong>v1.5.3</strong> · macOS <strong>v1.5.0</strong> · 默认宜宾方案 · 默认液态玻璃</sub></p>

岚连 CDUTYB 专版由 PowerT-0704 维护，默认选中宜宾校区方案。Campus Link 原作者为 **[NingMeng123](https://github.com/65658dsf)**，项目以 MIT 许可发布。

</div>

## ✨ 连接校园，少一点折腾

| | 能做什么 |
| --- | --- |
| 🔌 轻松认证 | 支持 Dr.COM、锐捷 ePortal Web、深澜 Srun、深信服 Portal 和声明式 HTTP 方案 |
| 🛡️ 网络守护 | Windows 在链路、地址或路由恢复后及时查询。插线优先走有线，拔线后才识别 Wi-Fi。已记住的校园网确认离线后可自动重连，v1.5.3 检测间隔可设为 3–3600 秒 |
| 🧩 灵活配置 | 搜索学校方案，导入 / 导出 JSON，扩展更多校园网络 |
| 🔐 本地凭据 | 账号卡可遮罩或完整显示账号，重启恢复显示偏好。密码可使用系统加密保存，也可仅在本次运行中使用 |
| 🖥️ 桌面常驻 | 支持托盘、开机自启动与启动后连接。Windows v1.5.3 的效率模式可在关闭到托盘时释放界面内存，网络守护继续运行 |
| 🏫 CDUTYB 概览 | Windows v1.5.3 在认证后显示门户问候、本机 IPv4 与在线台数，并可打开设备管理。批量下线前会核对并保留本机 |
| 🔎 方便排障 | 活动日志、服务器响应详情和脱敏诊断包导出 |
| 👤 多账号 | 首页账号卡支持切换账号，可为当前方案单独指定开机账号 |
| 🪟 双外观 | 首启可选液态玻璃或经典。登录后首页双栏对齐，方案卡加入浅灰蓝描边流光和维护者信息 |

<p align="center">
  <img src="site/assets/campuslink-liquid.webp" width="960" alt="v1.5.3 默认液态玻璃外观：离线预览，成都理工大学宜宾校区方案已选中" />
</p>

<p align="center"><sub>v1.5.3 使用测试数据的离线界面预览。系统 Acrylic 桌面透视以实际设备为准。</sub></p>

## 🪟 两种外观，一键切换

- **液态玻璃（新安装默认）**：侧边栏与顶栏变为玻璃面板，内容在玻璃下方独立滚动；Windows 11 22H2 及以上使用系统 Acrylic 材质透视桌面，其他平台自动回退为应用内玻璃。
- **经典**：清晰的浅色界面，可随时切换；已有用户保存的外观偏好保持不变。
- 切换入口：**应用设置 → 界面外观**。只影响外观，不改变认证、凭据存储与日志行为。

<p align="center"><img src="site/assets/campuslink-classic.webp" width="640" alt="v1.5.3 经典外观离线预览：同样默认选中宜宾方案" /><br /><sub>v1.5.3 经典外观 · 离线界面展示</sub></p>

## 🚀 三步开始

1. **安装客户端**：选择对应安装包。 [Windows x64 v1.5.3](https://github.com/PowerT-0704/CampusLink/releases/download/v1.5.3/Campus-Link-Glass-Setup-1.5.3.exe) · [Intel Mac v1.5.0](https://github.com/PowerT-0704/CampusLink/releases/download/v1.5.0/Campus-Link-1.5.0-mac-x64.dmg) · [Apple Silicon Mac v1.5.0](https://github.com/PowerT-0704/CampusLink/releases/download/v1.5.0/Campus-Link-1.5.0-mac-arm64.dmg)
2. **确认学校方案**：先连接校园 Wi-Fi 或网线，再到“连接方案”确认学校；默认已选中成都理工大学（宜宾校区），其他学校可搜索或展开“更多内置方案”，也可导入对应的 JSON。
3. **填写账号并连接**：需要认证时输入账号密码，按需开启记住密码和自动连接。Windows v1.5.3 首次启动可选择接入方式和检测间隔，也可以先保存偏好、稍后填账号。已在线时可通过「管理账号密码」保存凭据。

默认内置**成都理工大学（宜宾校区）**方案；其他学校可[制作并导入 JSON](docs/plugin-guide.md)。具体部署仍需校内验证，锐捷支持范围为 ePortal 网页认证。

> macOS 将应用拖入“应用程序”后运行。系统可能提示检查应用来源，具体签名和公证情况见 [v1.5.0 发布说明](https://github.com/PowerT-0704/CampusLink/releases/tag/v1.5.0)与[安装说明](docs/usage.md#安装和首次连接)。

Windows v1.5.3 通过版本页直接下载。应用内自动更新渠道继续指向全平台 v1.5.0。 [v1.5.3 发布说明](https://github.com/PowerT-0704/CampusLink/releases/tag/v1.5.3)

## 📚 想了解更多

[完整使用指南](docs/usage.md) · [方案制作](docs/plugin-guide.md) · [锐捷教程](docs/ruijie-guide.md) · [版本更新](https://github.com/PowerT-0704/CampusLink/releases) · [构建与发布](docs/releases.md)

连接失败时先查看应用内日志。协议与通用客户端问题可携带脱敏诊断信息提交[上游 Issue](https://github.com/65658dsf/CampusLink/issues)；专版相关问题请通过[本项目仓库](https://github.com/PowerT-0704/CampusLink)及[维护者主页](https://github.com/PowerT-0704)了解反馈渠道（本项目当前未启用 Issues）。学校账号、欠费或设备上限问题请联系校园网服务渠道。

## 🌐 项目官网

访问 [岚连 Campus Link 官网](https://w3f7.cn/campuslink/) 查看产品介绍和各平台的下载入口。v1.5.3 官网源码位于 [`site/`](site/README.md)。下载项目后可直接打开 `site/index.html`，也可在项目根目录运行以下命令预览。

```powershell
node site/preview.cjs
```

浏览器访问终端打印的 `http://127.0.0.1:4173`，按 `Ctrl+C` 停止。官网使用原生 HTML/CSS/JavaScript，GSAP 3.15.0 与 ScrollTrigger 随站点本地保存，无需安装额外依赖或构建客户端。动效、验证记录和组件占用见 [官网说明](site/README.md)与[验收报告](site/QA-REPORT.md)。

## 🛠️ 本地开发

需要 **Node.js 22.12+** 和 npm。

先进入包含 `package.json` 的客户端目录；在父目录运行 `npm start` 会提示 ENOENT。首次构建后可运行 `npm start`，日常开发使用以下命令。

```bash
npm ci
npm run dev
```

当前工作目录包含 `#` 时，可用 `node scripts/build-acceptance.cjs` 构建验收界面和 Windows 网络助手，再运行 `node scripts/smoke-desktop.cjs` 和 `node scripts/smoke-credentials.cjs`。后者使用 Windows 原生加密、隔离数据和本机模拟认证，验证连续重启及断线重连不需要重新输入密码。

`npm run dev:web` 预览界面；`npm test` 运行测试；`npm run build` 检查类型并构建。更多命令见[使用指南](docs/usage.md#本地开发)。文档网站源码独立维护于 [CampusLinkPages](https://github.com/65658dsf/CampusLinkPages)。

## ⭐ Star History

如果岚连帮到了你，欢迎点亮一颗 Star，让更多同学发现它。

<a href="https://www.star-history.com/?repos=PowerT-0704%2FCampusLink&amp;type=date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=PowerT-0704/CampusLink&amp;type=Date&amp;theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=PowerT-0704/CampusLink&amp;type=Date" />
    <img alt="CampusLink Star History 趋势图" src="https://api.star-history.com/svg?repos=PowerT-0704/CampusLink&amp;type=Date" width="800" />
  </picture>
</a>

## ❤️ 感谢贡献者

感谢每一位提交代码、完善文档、反馈问题与分享校园方案的朋友。

<a href="https://github.com/PowerT-0704/CampusLink/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=PowerT-0704/CampusLink" alt="CampusLink 代码贡献者头像" />
</a>

<sub>头像由 <a href="https://contrib.rocks">contrib.rocks</a> 根据 GitHub 贡献记录自动更新，点击可查看完整列表。</sub>

## 📄 授权与许可

- 本专版基于 [Campus Link](https://github.com/65658dsf/CampusLink)（作者 **NingMeng123**）构建，已获得原作者的修改与分发授权（2026-10-16 经维护者确认）。
- 本仓库以 MIT 许可发布，见 [LICENSE](LICENSE)；上游与第三方（如 `scu_net_auto_login`）的许可以原文保留，详见[第三方声明](assets/licenses/README.md)。

---

岚连是独立校园网辅助工具，与学校或认证服务商无官方隶属关系。使用外部方案前请核对认证地址；[隐私说明](docs/usage.md#密码与本地数据) · [第三方声明](assets/licenses/README.md)。
