# 岚连项目档案

[返回项目首页](../README.md) · [查看 v1.5.4 界面](glass-v1.5.4/README.md) · [浏览早期官网](site-v1.4.1/README.md) · [打开清理工具分支](https://github.com/PowerT-0704/CampusLink/tree/tools/campuslink-cleaner)

想看某个版本当时的代码，可以从时间线进入固定提交。想看外观变化，点下方图片就能放大。客户端的日常开发仍在仓库根目录。

| 经典界面 · v1.4.1 | 液态玻璃 · v1.4.1 |
| --- | --- |
| [![经典连接方案](site-v1.4.1/assets/campuslink-classic.webp)](site-v1.4.1/assets/campuslink-classic.webp) | [![液态玻璃连接方案](site-v1.4.1/assets/campuslink-liquid.webp)](site-v1.4.1/assets/campuslink-liquid.webp) |
| **连接概览 · v1.5.4 界面预览** | **示例留言与回复 · v1.5.4 界面预览** |
| [![离线连接概览](glass-v1.5.4/overview.png)](glass-v1.5.4/overview.png) | [![示例回复](glass-v1.5.4/feedback.png)](glass-v1.5.4/feedback.png) |

## 客户端时间线

| 阶段 | 可以回看的内容 | 源码 |
| --- | --- | --- |
| CDUTYB 原版 v1.3.0 | 托盘、检测间隔和开发日志 | [原始提交](https://github.com/PowerT-0704/CampusLink/tree/7d6ecfdce6f739f0846d22f9f70b67a6ea704871) |
| CDUTYB 原版 v1.4.0 | 首次启动引导、账号概览、吸顶标题栏 | [合并前快照](https://github.com/PowerT-0704/CampusLink/tree/a3074dfe75698e404d47d3eaafe4092c49df667f) · [原版分支](https://github.com/PowerT-0704/CampusLink/tree/feat/cdutyb-1.4.0) |
| 液态玻璃 v1.4.1 | 侧边栏、经典与液态玻璃两种外观 | [版本快照](https://github.com/PowerT-0704/CampusLink/tree/c85f9e45dd57fbd1504db2b0a1fdd8a336edcc51) · [液态玻璃分支](https://github.com/PowerT-0704/CampusLink/tree/feat/liquid-glass-ui) |
| v1.4.2 | 本机凭据保护与项目网站 | [源码](https://github.com/PowerT-0704/CampusLink/tree/f85bd9c520445cf5cfca6d1fc2a6ad6a7bc04c44) · [版本说明](../docs/releases-v1.4.2.md) |
| v1.5.0 | Windows 与 macOS 客户端 | [源码](https://github.com/PowerT-0704/CampusLink/tree/1f708b84aeb299515cc3dc6ed051f77623ef47e4) · [版本说明](../docs/releases-v1.5.0.md) |
| v1.5.2 | Windows 客户端更新 | [源码](https://github.com/PowerT-0704/CampusLink/tree/0e32569ff8bcdfaba1559aaf5d36c14ef826953c) · [版本说明](../docs/releases-v1.5.2.md) |
| v1.5.3 | 账号切换、在线设备、开机连接与托盘效率模式 | [源码](https://github.com/PowerT-0704/CampusLink/tree/618e0cda0eb31efe3a0f32a3871d2104e256faed) · [版本说明](../docs/releases-v1.5.3.md) |
| v1.5.4 测试阶段 | 公告、留言和 Windows 网络观察 | [离线预览与客户端选段](glass-v1.5.4/README.md) |

> 早期版本的凭据存储方式有所不同。回看历史界面时请使用示例数据。v1.5.4 收录的是测试阶段的界面和部分客户端源码，没有对应的正式安装包。

## 项目官网

[旧版官网 v1.4.1](site-v1.4.1/README.md) 保留了当时的页面、样式、动效和两种外观的截图。[主线官网](../site/README.md) 随客户端更新。两个静态页面都可以在本地打开。

## 岚连专用清理工具

Windows 清理工具在[独立分支](https://github.com/PowerT-0704/CampusLink/tree/tools/campuslink-cleaner)维护。以下入口固定在 v1.0.0，方便对照源码和测试。

- [版本识别与清理范围](https://github.com/PowerT-0704/CampusLink/tree/81075ec4d8041aa144f9c6bcf97e65e8fc4268b2/src)
- [路径保护规则](https://github.com/PowerT-0704/CampusLink/blob/81075ec4d8041aa144f9c6bcf97e65e8fc4268b2/src/Paths.cs)
- [隔离测试](https://github.com/PowerT-0704/CampusLink/blob/81075ec4d8041aa144f9c6bcf97e65e8fc4268b2/tests/Safety.cs)

查看源码无需运行清理程序。实际使用时，确认清理会直接删除所选旧版的本地数据。

---

岚连 CDUTYB 专版由 [PowerT-0704](https://github.com/PowerT-0704) 维护，基于 [NingMeng123 的 Campus Link](https://github.com/65658dsf/CampusLink) 开发。保留[项目许可](../LICENSE)及[网站组件许可](../site/vendor/GSAP-LICENSE.txt)。
