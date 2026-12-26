# 折射玻璃 · 浮层（echo-glass-search）

EchoMusic 的液态玻璃／毛玻璃双材质插件，给按钮、卡片、播放栏、标签栏与迷你窗提供统一的玻璃质感。

- 版本：`4.47.1`
- 作者：小爱
- 适用：EchoMusic `>=2.2.6-beta.9`

## 功能

- **双材质切换**：在「更多应用」菜单或「设置」页切换液态玻璃／毛玻璃，选择自动持久化；玻璃大卡同步切换。
- **毛玻璃工艺**：体积光、3‰ SVG 噪点、竖向渐变雾膜、极淡板边，叠 `blur` + `contrast(1.14)` + `saturate(142%)` + `brightness(0.99)`；无白边、无 WebGL 画布。
- **分档薄雾浓度**：主窗口内容区 14.2%、播放栏 15%、常用功能与部分按钮 20%、当前播放大卡 22%；迷你窗恒为 75% 薄雾，液态／毛玻璃两档通用。
- **弹簧交互**：按钮悬停微弹、按压回弹，右上角窗口按钮组两档均生效。
- **标签拖动吸附**：首页「口味／风格／探索」与「红心／小众／速览／电台」两组支持按住左右拖动、松手弹簧吸附到最近项，两档一致。
- **迷你窗精简**：已移除原液态玻璃挂载，不再创建 WebGL 画布，保留宿主原生展开收起动画。

## 安装

1. 下载 `echo-glass-search.zip`（本仓库根目录，或 Releases 页附件）。
2. 解压后把 `echo-glass-search` 整个文件夹放进 EchoMusic 插件目录：
   - Windows：`%APPDATA%\echo-music\plugins\`
   - macOS：`~/Library/Application Support/echo-music/plugins/`
3. 重启 EchoMusic，在插件管理里启用「折射玻璃 · 浮层」。

目录内应直接包含 `manifest.json`、`index.js`、`style.css`、`icon.svg` 四个文件。

## 效果截图

### 浅色
![浅色主页](screenshots/light/01.png)
![浅色每日推荐](screenshots/light/02.png)

### 深色
![深色推荐歌单](screenshots/dark/03.png)

### 特色动态背景
![动态背景 04](screenshots/dynamic-background/04.png)
![动态背景 05](screenshots/dynamic-background/05.png)
![歌词流体背景](screenshots/dynamic-background/06.png)

### 封面隧道
![封面隧道](screenshots/tunnel/07.png)

## 构建

仓库根目录提供成品所需的 `manifest.json`、`index.js`、`style.css`、`icon.svg`，以及构建源码 `app.js`、`style.base.css`、`build.mjs`。完整重建还需要上游 `glasscard-src/dist` 下的 bundle 文件，直接使用成品无需构建。

## 许可

本插件内的液态玻璃实现基于上游 [liquid-glass](https://github.com/bilalgursen/liquid-glass)（MIT License），保留原作者署名。
