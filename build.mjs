// v3.10.0：主题切换 + 开关 + 搜索框 + 选择器 + 按钮 + 分类标签 + 按钮组 bundle + 插件逻辑
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const dir = path.dirname(fileURLToPath(import.meta.url))
// v4.24.0: 共享运行时（一份 React/ReactDOM + 一份玻璃引擎）必须最先同步执行，其余 bundle 从 globalThis.__GLS_RT 取用
const runtime = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'runtime.bundle.js'), 'utf8')
const bundle = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'theme.bundle.js'), 'utf8')
const sw = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'switch.bundle.js'), 'utf8')
const search = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'search.bundle.js'), 'utf8')
const select = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'select.bundle.js'), 'utf8')
// v4.22.0: 迷你播放器队列弹层（上游 GlassPopup，同 GlassSelect 的果冻弹层动态）
const queue = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'queue.bundle.js'), 'utf8')
const button = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'button.bundle.js'), 'utf8')
const tabs = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'tabs.bundle.js'), 'utf8')
const group = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'group.bundle.js'), 'utf8')
const slider = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'slider.bundle.js'), 'utf8')
// v4.10.2+: 播放栏托底用上游 GlassCard 的 GlassLayer（panel bundle），不新增自写玻璃 CSS
const panel = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'panel.bundle.js'), 'utf8')
// v4.18.8: 歌词页流体背景（leibox BlueFlutedGlass，无棱纹 + 毛玻璃 + 去 logo，保留点击暂停）
const bfg = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'bfg.bundle.js'), 'utf8')
// v4.21.0: 歌词页封面隧道（leibox AlbumCoverTunnel + three.js）
const tunnel = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'tunnel.bundle.js'), 'utf8')
const app = fs.readFileSync(path.join(dir, 'app.js'), 'utf8')
// v4.9.0: rAF 冻结闸门放在最前面，包住所有 bundle 与插件逻辑的 rAF 调度
const gate = fs.readFileSync(path.join(dir, 'raf-gate.js'), 'utf8')
const out = '/* echo-glass-search v4.18.8 build: GlassThemeToggle + Switch + GlassSearch + GlassSelect + GlassButton + GlassTabs + GlassButtonGroup + GlassSlider + GlassPanel (MIT bilalgursen/liquid-glass) + BlueFlutedGlass (leibox) + rAF freeze gate + plugin logic */\n' + runtime + '\n' + gate + '\n' + bundle + '\n' + sw + '\n' + search + '\n' + select + '\n' + queue + '\n' + button + '\n' + tabs + '\n' + group + '\n' + slider + '\n' + panel + '\n' + bfg + '\n' + tunnel + '\n' + app
// 样式 = 手写基础样式 + 上游组件需要的 Tailwind 工具类（仅主题变量与 utilities，不含 preflight）
const baseCss = fs.readFileSync(path.join(dir, 'style.base.css'), 'utf8')
const searchCss = fs.readFileSync(path.join(dir, '..', 'glasscard-src', 'dist', 'search.css'), 'utf8')
fs.writeFileSync(path.join(dir, 'style.css'), baseCss + '\n/* ---- generated: GlassSearch utilities ---- */\n' + searchCss)
fs.writeFileSync(path.join(dir, 'index.js'), out)
console.log('index.js bytes:', Buffer.byteLength(out))
