/* 玻璃皮肤 v3.13.1 —— 插件逻辑
 *
 * 1) 浮层玻璃（沿 v2.0.0 纯 CSS 方案）：只给 <html> 加 data-egg-on；玻璃外观全在 style.css 里直接画在宿主浮层上。
 * 2) 主题切换（上游 GlassThemeToggle，MIT bilalgursen/liquid-glass）：
 *    - 设置页「深浅色模式」的原生下拉隐藏，换成液态玻璃圆形日/月按钮；
 *    - 「更多应用」菜单顶部加「外观」行 + 浅色/深色分段胶囊快捷开关。
 *    两边都带整页波浪 View Transition 扫过，切换写回宿主 appearance store。
 * 3) 液态玻璃搜索框（上游 GlassSearch，MIT bilalgursen/liquid-glass）：
 *    顶部 .tb-search 里隐藏原生输入条，挂载 GlassSearch（热搜/单曲/专辑/歌单/搜索兜底），
 *    接入宿主 ctx.kugou.search、搜索历史与 vue-router。
 * 4) 液态玻璃选择器（上游 GlassSelect + GlassPopup，MIT bilalgursen/liquid-glass）：
 *    播放栏的播放模式 / 音质 / 倍速按钮隐藏，换成玻璃胶囊选择器（果冻弹层），写回播放器 store。
 * 5) 液态玻璃按钮（上游 GlassButton / GlassLayer，MIT bilalgursen/liquid-glass）：
 *    侧栏按钮、标题栏导航/右侧动作、歌单页播放/批量、卡片动作图标与「播放全部」挂上 GlassLayer 清透胶囊玻璃。
 * 6) 液态玻璃分类标签（上游 GlassTabs / GlassLens，MIT bilalgursen/liquid-glass）：
 *    首页风格推荐「风格/语种/心情/场景」换成玻璃分段标签，选中项是会折射的滑动透镜。
 * 7) 液态玻璃分组工具条（上游 GlassButtonGroup，MIT bilalgursen/liquid-glass）：
 *    标题栏窗口控制、播放栏左/中/右工具条各自合成一个共享清透玻璃体，点击转发给宿主按钮；
 *    长按组内按钮进入整理态：浮现白色毛玻璃托底、按钮弹成圆形，可左右拖动换位并吸附落定。
 * 8) 歌单页「搜索歌曲」输入框：v4.27.0 改为上游 GlassButton（GlassLayer，tint 0.2）挂在输入框外层 div.relative 上，
 *    原生 input 保持透明仍可输入，玻璃的折射/边缘高光/悬停膨胀/按压光全部来自上游组件。
 */

const ROOT_ATTR = 'data-egg-on';
const READY = typeof GLSThemeToggle !== 'undefined' && typeof GLSThemeToggle.mount === 'function';
const SWITCH_READY = typeof GLSGlassSwitch !== 'undefined' && typeof GLSGlassSwitch.scan === 'function';
const SEARCH_READY = typeof GLSGlassSearch !== 'undefined' && typeof GLSGlassSearch.mount === 'function';
const BUTTON_READY = typeof GLSGlassButton !== 'undefined' && typeof GLSGlassButton.mount === 'function';
const TABS_READY = typeof GLSGlassTabs !== 'undefined' && typeof GLSGlassTabs.mount === 'function';
const GROUP_READY = typeof GLSGlassGroup !== 'undefined' && typeof GLSGlassGroup.mount === 'function';
const SLIDER_READY = typeof GLSGlassSlider !== 'undefined' && typeof GLSGlassSlider.scan === 'function';
const PANEL_READY = typeof GLSGlassPanel !== 'undefined' && typeof GLSGlassPanel.mount === 'function';

// v4.21.3：主题 sweep 期间（engine 的 __glassHush > 0）暂缓非必要的整页扫描/动画巡检，
// 避免它们在扫过帧里触发全页样式重算；扫过结束（hush 归零）后自动补跑。
function glassHushedNow() {
  return ((window).__glassHush || 0) > 0;
}

/* ===== v4.35.7 侧栏过渡平滑：过渡中逐帧预热独立玻璃，解冻后再补 Tabs 收尾 =====
 * 实测点击折叠/展开后，宿主重建侧栏的同批回调里同步挂玻璃要 130~260ms（玻璃按钮 112~212ms、
 * GlassTabs 26ms、玻璃组 7ms、滑块扫描 12ms），把宽度过渡起步直接卡掉；过渡中 60ms 扫描还会再同步挂 10~12ms。
 * 现在不阻塞点击：闸门冻结（sidebarFrozenNow）期间只登记 sidebarDefer，每帧（独立宏任务）最多挂一颗
 * 侧栏独立按钮/标题/组（原生样式保留、引擎冻结不重绘，帧内约 10~20ms）；解冻（宽度过渡结束）后
 * 每帧挂一枚剩余 GlassTabs（隐藏原生列表、引擎重绘），全部补齐后走一次常规 syncThemeControl 收尾。 */
function sidebarFrozenNow() {
  const gate = window.__eggGate;
  return !!(gate && typeof gate.isFrozen === 'function' && gate.isFrozen());
}
function isInSidebar(el) {
  return !!(el && el.closest && el.closest('.sidebar-wrapper'));
}
let sidebarDefer = false;
let sideFillRaf = 0;
let sideFillBusy = false;
// 挂载失败的元素不再重试，避免逐帧补挂原地打转
const sideFillFailed = new WeakSet();

let active = false;
let obs = null;
let scanTimer = 0;
let slot = null;
let handle = null;
let moreRow = null;
let moreHandle = null;
let warmTimer = 0;
let switchTimer = 0;
// v4.13.0：主题切换时上游 sweep 的 hushPage() 会 pause 页面所有 CSSAnimation（含播放栏 marquee），
// 但它的 release 在部分路径没覆盖到，动画会永久停在 paused。这里在主题变化后兜底恢复我们自己的胶囊动画。
let themeWatchObs = null;
// v4.41.0：歌词页静态背景色（每首歌不同、有限几种）变化监听——宿主改 .lyric-background 的 inline
// background-color 时，给左上关闭 + 右上窗口控制两个非 live 玻璃补发 glass-measure 刷新到新色。
let lyricBgColorObs = null;
let lyricBgColorEl = null;
let lyricBgColorTimer = 0;
let themeResumeTimer = 0;
let marqueeGuardTimer = 0;
let pluginCtx = null;
let searchSlot = null;
let searchHandle = null;
const songSearches = new Map();
const glassButtons = new Map();
const glassTabs = new Map();
const glassGroups = new Map();

/* ===== v4.38.0 侧栏玻璃热缓存（0 延迟切换） =====
 * 侧栏按钮由 Vue 在折叠/展开时整棵销毁重建。玻璃的 canvas/纹理/监听/采样坐标全绑在按钮节点上，
 * 重建即丢失 → 只能重新挂载（实测 112~212ms，删冻结后逐帧重采更慢）。
 * 解法：捕获阶段（Vue 销毁前）把当前态所有 [data-glass-host] 整节点摘进停放区存档；
 * Vue 重建目标态后，用存档的旧节点 replaceChild 换掉新建的原生按钮——玻璃随节点整体复活，
 * 纹理复用、背景是各态真机采样结果（正确）、0 延迟。两态各存一份，互不污染。
 * 首次进入某态无存档 → 走原逐帧补挂，挂完把该态节点收入缓存，供下次回放。 */
const sideGlassCache = { full: new Map(), rail: new Map() };
let sideGlassPark = null;
let sideGlassBound = false;
let sideGlassReplayRaf = 0;
let sideGlassSettleTimer = 0;
// v4.31.14：歌词页过渡期间按钮组逐帧挂载（每帧最多 1 组）的续帧句柄
let groupFillRaf = 0;
/* ===== v4.33.0 歌词页玻璃热缓存（热加载模式） =====
 * 歌词页关闭时不卸载底栏玻璃卡 / 动态背景 / 底栏四组按钮玻璃，而是整体挪进隐藏停放区
 * (#egg-lyric-hotpark)：React 树、画布与 WebGL 上下文保留，玻璃视图挂 data-glass-paused 移出引擎
 * （不绘制、不采样、释放 GL 纹理），动态背景 ctrl.pause() 停 rAF。下次打开歌词页时在
 * .lyric-page 进入 DOM 的同一批微任务里原样挪回并当帧重测重拍——不再每次打开冷挂载
 * （旧版打开歌词页会先露出 0.3~1.3s 的彩色胶囊/白底，再逐帧长出玻璃与动态背景）。 */
const LYRIC_HOT_GROUP_OPTS = {
  'win-lyric': { size: 'sm', item: 34, icon: 16, ariaLabel: '窗口控制' },
};
// v4.80.5：只有右上窗口控制继续热缓存；播放栏三组按参考 echo-glass-search 直接 mount / 卸载。
const LYRIC_PARK_SIGS = new Set(['win-lyric']);
// v4.89.0：主页右上角两组玻璃（窗口控制 win-main + 更多应用 win-more）永不因切页/清理而卸载。
const TITLEBAR_WINDOW_SIGS = new Set(['win-main', 'win-more']);
let lyricParkEl = null;
const lyricHotGroups = new Map(); // sig -> handle（GLSGlassGroup.mount 返回的热句柄）
let lyricWarmTimers = [];
let playerCard = null;

/* ===== 玻璃材质档：液态玻璃 / 纯 CSS 毛玻璃 =====
 * 与「背景样式」一致用 localStorage 持久化；「更多应用」与设置页两处入口共用同一状态。
 * 切换改 window.__EGG_MATERIAL_MODE + <html data-egg-material>，通知玻璃层就地换档：
 * 毛玻璃档不渲染玻璃画布、不启动引擎动画，只保留按钮形状位置，材质由 style.base.css 提供。 */
const MATERIAL_KEY = 'echo-glass-search:material';
function materialMode() {
  try { return localStorage.getItem(MATERIAL_KEY) === 'frost' ? 'frost' : 'liquid'; } catch (e) { return 'liquid'; }
}
function materialSwitchHtml(mode) {
  return '<div class="egg-theme-switch egg-material-switch" role="group" aria-label="玻璃材质">' +
    '<button type="button" data-material="liquid" aria-pressed="' + (mode === 'liquid' ? 'true' : 'false') + '"><span>液态玻璃</span></button>' +
    '<button type="button" data-material="frost" aria-pressed="' + (mode === 'frost' ? 'true' : 'false') + '"><span>毛玻璃</span></button>' +
    '</div>';
}
function applyMaterialState(mode) {
  const root = document.documentElement;
  window.__EGG_MATERIAL_MODE = mode;
  try {
    if (mode === 'frost') { if (root.getAttribute('data-egg-material') !== 'frost') root.setAttribute('data-egg-material', 'frost'); }
    else if (root.hasAttribute('data-egg-material')) root.removeAttribute('data-egg-material');
  } catch (e) {}
  document.querySelectorAll('.egg-material-switch button[data-material]').forEach((b) => {
    b.setAttribute('aria-pressed', b.getAttribute('data-material') === mode ? 'true' : 'false');
  });
}
function wakeAllGlassForMaterial() {
  const rt = window.__GLS_RT;
  const notify = rt && rt.glassLayer && rt.glassLayer.eggNotifyMaterialChange;
  if (typeof notify === 'function') { try { notify(); } catch (e) {} }
  document.querySelectorAll('[data-glass-host]').forEach((h) => {
    try { h.dispatchEvent(new Event('glass-measure')); } catch (e) {}
  });
}
function onMaterialSwitchClick(e) {
  const b = e.target && e.target.closest ? e.target.closest('button[data-material]') : null;
  if (!b) return;
  e.preventDefault();
  e.stopPropagation();
  const mode = b.getAttribute('data-material');
  if (mode !== 'frost' && mode !== 'liquid') return;
  try {
    if (mode === 'frost') localStorage.setItem(MATERIAL_KEY, 'frost');
    else localStorage.removeItem(MATERIAL_KEY);
  } catch (err) {}
  applyMaterialState(mode);
  wakeAllGlassForMaterial();
}
function syncMaterialUi() {
  const mode = materialMode();
  applyMaterialState(mode);
  // 入口 1：「更多应用」菜单，紧跟现有「外观」行
  const menu = document.querySelector('.titlebar-more-menu');
  if (menu && !menu.querySelector('.egg-material-more')) {
    const row = document.createElement('div');
    row.className = 'egg-more-theme egg-material-more';
    row.innerHTML = '<span class="egg-more-theme-label">玻璃材质</span>' + materialSwitchHtml(mode);
    row.addEventListener('click', onMaterialSwitchClick);
    const anchor = menu.querySelector('.egg-more-theme');
    menu.insertBefore(row, anchor ? anchor.nextSibling : menu.firstChild);
  }
  // 入口 2：设置页「深浅色模式」行下方
  const disp = document.querySelector('.display-mode-row');
  if (disp && disp.parentNode && !disp.parentNode.querySelector('.egg-material-row')) {
    const row = document.createElement('div');
    row.className = (disp.className || '') + ' egg-material-row';
    row.innerHTML = '<span class="egg-material-label">玻璃材质</span>' + materialSwitchHtml(mode);
    row.addEventListener('click', onMaterialSwitchClick);
    disp.parentNode.insertBefore(row, disp.nextSibling);
  }
}

function syncThemeControl() {
  if (!active) return;
  const row = document.querySelector('.display-mode-row');
  if (!row) {
    if (slot && !slot.isConnected) {
      try { handle && handle.unmount(); } catch (e) {}
      handle = null; slot = null;
    }
  } else {
    const native = row.querySelector('[aria-label="深浅色模式"]');
    if (native && native.style.display !== 'none') {
      native.style.display = 'none';
      native.setAttribute('data-egg-hidden', '');
    }
    if (!(slot && slot.isConnected && slot.parentNode === row)) {
      if (slot) {
        try { handle && handle.unmount(); } catch (e) {}
        try { slot.remove(); } catch (e) {}
        handle = null; slot = null;
      }
      slot = document.createElement('div');
      slot.className = 'egg-theme-slot';
      row.appendChild(slot);
      if (READY) {
        try { handle = GLSThemeToggle.mount(slot); } catch (e) {}
      }
    }
  }
  syncMoreSwitch();
  syncSearchBox();
  syncSongSearch();
  // v4.35.7：先挂 GlassTabs 再挂独立玻璃按钮——侧栏导航项/歌单项会被 GlassTabs 接管（隐藏原生按钮），
  // 先挂 Tabs 能让 syncGlassButtons 直接跳过它们，不再白挂 6 枚随后又被卸载的 GlassButton。
  syncGlassTabs();
  syncGlassButtons();
  syncGlassGroups();
  try { syncPlayerBarGlass(); } catch (e) {}
  try { syncGroupGaps(); } catch (e) {}
  syncGlassSliders();
  syncPlayerCard();
  syncBackgroundChoice();
  syncLyricBackground();
  syncLyricBarCard();
  syncWallpaperTone();
  syncTunnelEntry();
  syncMaterialUi();
}

/* ===== 玻璃滑块：横向播放进度条 + 竖向页面滚动条 ===== */
let sliderTimer = 0;
function syncGlassSliders() {
  if (!active || !SLIDER_READY) return;
  try { GLSGlassSlider.scan(document); } catch (e) {}
}
function scheduleSliderScan() {
  if (sliderTimer || !SLIDER_READY) return;
  sliderTimer = setTimeout(() => {
    sliderTimer = 0;
    if (glassHushedNow()) { scheduleSliderScan(); return; }
    if (sidebarFrozenNow() || sidebarDefer) { scheduleSliderScan(); return; }
    syncGlassSliders();
  }, 120);
}

/* ===== v4.10.2 播放栏玻璃卡片：动画在下、玻璃卡在中、玻璃按钮在上 =====
 * 玻璃仍是上游 GlassLayer（panel.bundle.js），这里只插装饰排与挂载/卸载。 */
const PLAYER_CARD_PILLS = ['#0a84ff', '#ff6b3d', '#30d158', '#ff375f', '#ffd60a', '#bf5af2'];
function makePlayerMarqueeRow(reverse) {
  const row = document.createElement('div');
  row.className = 'egg-player-card-row' + (reverse ? ' egg-player-card-row--reverse' : '');
  for (let half = 0; half < 2; half++) {
    const group = document.createElement('div');
    group.className = 'egg-player-card-half';
    // 每半排 12 个胶囊，总宽约 1272px，保证整条 1064px 播放栏任意时刻都有胶囊经过
    [...PLAYER_CARD_PILLS, ...PLAYER_CARD_PILLS].forEach((color) => {
      const pill = document.createElement('span');
      pill.className = 'egg-player-card-pill';
      pill.style.background = color;
      group.appendChild(pill);
    });
    row.appendChild(group);
  }
  return row;
}
/* v4.78.0：主页播放栏按 echo-glass-search v4.23.0 参考版重做（卸载式，无隐藏/暂停）。 */
function clearPlayerCard() {
  if (!playerCard) return;
  try { playerCard.handle && playerCard.handle.unmount(); } catch (e) {}
  try { playerCard.marquee && playerCard.marquee.remove(); } catch (e) {}
  playerCard = null;
}
/** 恢复播放栏/歌词页底栏的胶囊动画：主题切换的 sweep（hushPage）会 pause 页面所有 CSSAnimation，
 * 若某条路径没走到 release，动画就永久停在 paused（表现就是彩色胶囊偶尔完全不动）。
 * 这里把两处 marquee 都补一次 play；只动我们自己的动画。 */
function resumeMarqueeAnims() {
  const roots = [];
  if (playerCard && playerCard.marquee) roots.push(playerCard.marquee);
  if (lyricBarCard && lyricBarCard.marquee) roots.push(lyricBarCard.marquee);
  document.querySelectorAll('.egg-lyric-bar-marquee, .egg-player-card-marquee').forEach((m) => {
    if (roots.indexOf(m) < 0) roots.push(m);
  });
  roots.forEach((root) => {
    root.querySelectorAll('.egg-player-card-row').forEach((row) => {
      try {
        for (const a of row.getAnimations()) {
          if (a instanceof CSSAnimation && a.playState === 'paused') a.play();
        }
      } catch (e) {}
    });
  });
}
/** 监听 html 的 class/data-theme，主题切换后延时兜底恢复（sweep 时长约 2.7s，取 3.2s）。 */
function watchThemeForMarquee() {
  if (themeWatchObs) return;
  themeWatchObs = new MutationObserver(() => {
    clearTimeout(themeResumeTimer);
    // v4.38.0：主题变了，侧栏缓存的玻璃纹理采的是旧背景 → 作废，下次切换重新真机采样
    invalidateSideGlassCache();
    const retry = () => {
      themeResumeTimer = 0;
      // v4.21.3：扫过还在进行（CSS hush 仍生效）时别动动画，稍后重试；结束后再兜底恢复
      if (glassHushedNow()) { themeResumeTimer = setTimeout(retry, 250); return; }
      resumeMarqueeAnims();
    };
    themeResumeTimer = setTimeout(retry, 3200);
  });
  themeWatchObs.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
  // v4.20.8 兜底：主题 sweep 的 hushPage 在某些路径没走到 release，动画会永久 paused
  // （表现：彩色胶囊偶尔完全停止运动）。每 1.5s 轻量巡检一次，发现 paused 就补 play。
  if (marqueeGuardTimer) clearInterval(marqueeGuardTimer);
  marqueeGuardTimer = setInterval(() => {
    if (!active || glassHushedNow()) return;
    try {
      const rows = document.querySelectorAll('.egg-player-card-marquee .egg-player-card-row');
      for (const row of rows) {
        for (const a of row.getAnimations()) {
          if (a instanceof CSSAnimation && a.playState === 'paused') { try { a.play(); } catch (e) {} }
        }
      }
    } catch (e) {}
  }, 1500);
}
/** 歌词页覆盖层宿主（.lyric-overlay-host）；找不到时取 .lyric-page 自身。 */
function lyricOverlayHostEl() {
  const page = document.querySelector('.lyric-page');
  if (page) {
    const near = page.closest('.lyric-overlay-host');
    if (near) return near;
  }
  return document.querySelector('.lyric-overlay-host');
}

/** v4.31.14：主播放栏此刻是否应该隐藏。歌词页宿主在 enter/leave 过渡期间（data-entering /
 *  data-leaving）主页仍露在遮罩下方——这期间保持主栏可见，避免交叉淡入淡出时整条播放栏突然消失；
 *  等入场结束（遮罩完全不透明）才隐藏，退场一开始（data-leaving）立刻恢复。 */
function shouldHideMainBar() {
  if (!isLyricPageOpen()) return false;
  const host = lyricOverlayHostEl();
  if (!host) return true;
  return !host.hasAttribute('data-entering') && !host.hasAttribute('data-leaving');
}

/** v4.36.2：主页右上两组玻璃（「更多应用」win-more + 5 枚窗口控制 win-main）在歌词页打开期间
 *  不再卸载，改为保留挂载并挂 data-glass-paused 移出引擎；切回主页时直接解冻并重测重拍，
 *  不再重新 mount（旧版每次切回主页都要重建 React 树 + 重新采样，首帧会空/SVG 直接露出来）。 */
function titlebarWindowGlassHosts() {
  const out = [];
  document.querySelectorAll('.main-content .window-actions .egg-gbg[data-glass-host], .native-titlebar:not(.overlay-header) .titlebar-tools .egg-gbg[data-glass-host]').forEach((h) => {
    if (h.closest('.lyric-page')) return;
    out.push(h);
  });
  return out;
}

function setTitlebarWindowGroupsPaused(paused) {
  let changed = false;
  const hosts = titlebarWindowGlassHosts();
  for (let i = 0; i < hosts.length; i++) {
    const h = hosts[i];
    if (paused) {
      if (!h.hasAttribute('data-glass-paused')) h.setAttribute('data-glass-paused', '');
    } else if (h.hasAttribute('data-glass-paused')) {
      h.removeAttribute('data-glass-paused');
      changed = true;
      try { h.dispatchEvent(new Event('glass-measure')); } catch (e) {}
    }
  }
  return changed;
}

/** v4.31.14：过渡节点切换时立即同步两个播放栏（不等 60ms 防抖扫描）。
 *  顺序与 syncThemeControl 一致：按钮组先于玻璃卡，底栏玻璃卡最后。 */
function syncLyricSwitchBars() {
  if (!active || !PANEL_READY) return;
  try { syncGlassGroups(); } catch (e) {}
  try { syncPlayerCard(); } catch (e) {}
  try { syncLyricBarCard(); } catch (e) {}
}

/* v4.78.0：按参考版 v4.23.0 完整复制（简洁卸载式，无隐藏/暂停），在切换处叠加一层引擎光效。 */
function syncPlayerCard() {
  if (!active || !PANEL_READY) return;
  // v4.17.2：歌词页完全盖住主页时主播放栏玻璃卡不再可见，其 live 玻璃卡逐帧拍整张歌词页会把渲染进程打满。
  // v4.82.0：改按 shouldHideMainBar 判断——原生切换动画入场期间主栏还在遮罩下露着，玻璃卡保留（暂停采样）；
  // 入场结束（遮罩不透明）才卸载；退场一开始（data-leaving）立即挂回，随遮罩淡出交叉显形。
  if (isLyricPageOpen() && shouldHideMainBar()) { if (playerCard) clearPlayerCard(); return; }
  const panel = document.querySelector('.main-player-panel') || document.querySelector('.skin-player-panel');
  if (!panel) { if (playerCard) clearPlayerCard(); return; }
  const r = panel.getBoundingClientRect();
  if (r.width < 100 || r.height < 24) return;
  if (playerCard && playerCard.panel === panel && playerCard.marquee.isConnected && panel.querySelector(':scope > .egg-player-card-glass')) return;
  clearPlayerCard();
  const marquee = document.createElement('div');
  marquee.className = 'egg-player-card-marquee';
  marquee.setAttribute('aria-hidden', 'true');
  marquee.appendChild(makePlayerMarqueeRow(false));
  marquee.appendChild(makePlayerMarqueeRow(true));
  panel.insertBefore(marquee, panel.firstChild);
  let handle = null;
  try {
    handle = GLSGlassPanel.mount(panel, {
      radius: 22,
      inset: 0,
      tint: 0.85,
      blur: 3,
      clip: false,
      // 动画在玻璃下方：上游 GlassCard 同款 live 折射，逐帧采样背后的胶囊
      live: true,
      // v4.15.0 增强边缘玻璃折射：加大径向折射强度、收紧到边缘的衰减、加轻微色散与白色内缘高光
      optics: {
        refraction: 2,
        bendDepth: .8,
        bendCurve: 8,
        dispersion: .25,
        borderColor: '#ffffff',
        borderAlpha: .42,
        borderWidth: 1,
      },
      className: 'egg-player-card-glass',
    });
    // v4.11.0：玻璃卡 host 默认带 data-glass-skip（GlassLayer 防采样递归用），
    // 会让播放栏的玻璃按钮在页面快照里跳过这张卡、直接抓到底层彩色 marquee。
    // 玻璃卡自身靠 el===host 跳过自己，移除此标记不影响它自己的折射；
    // 但上层按钮从此能把玻璃卡成品 canvas drawImage 进快照，折射出玻璃卡画面而非最底层动画。
    const host = panel.querySelector(':scope > .egg-player-card-glass');
    if (host) host.removeAttribute('data-glass-skip');
    // 按钮组先于玻璃卡挂载（syncGlassGroups 在 syncPlayerCard 之前），首帧快照还没有玻璃卡。
    // 玻璃卡就位后触发一次失效重采样，让三组按钮把玻璃卡画面纳入快照。
    setTimeout(() => { try { window.dispatchEvent(new Event('resize')); } catch (e) {} }, 90);
  } catch (e) {
    marquee.remove();
    return;
  }
  playerCard = { panel, marquee, handle };
}

// v4.19.7：移除 button[aria-label="关闭歌词页"]——歌词页三处按钮改由 syncBtnCards 的
// GlassPanel 卡独占渲染（完全仿底栏），不再叠加 GlassLayer，避免每个按钮 2 个 WebGL 视图导致卡顿。
// v4.20.8：恢复 button[aria-label="关闭歌词页"]（左上角按钮）走 GlassButton，撤销 v4.19.7 的纯 CSS 玻璃。
// v4.21.8：歌单详情页三处独立图标按钮各挂一枚 GlassButton（用户指定「这几个都是单独按键」）：
// ① 滚动后顶部收起的 sliver 操作条（播放/批量/分享，.sliver-collapsed-actions 内 3 个 36px 按钮）；
// ② 歌曲工具栏「调整歌曲顺序」「定位当前播放」两枚 36px 按钮（中间搜索框保持 GlassSearch 原样）；
// ③ 页内右下角悬浮「回到顶部」按钮不走通用循环，改由 syncTopFloats 常驻预挂玻璃（见下方 v4.21.10）。
const GLASS_BTN_SELECTOR = 'aside.sidebar button, aside.sidebar .sidebar-library-item, .titlebar-nav > button, .titlebar-primary-actions button, .portrait-collapse-btn, button[aria-label="关闭歌词页"], .style-play-btn, .action-btn, .home-feature-card .feature-action, .sliver-collapsed-actions button, button[aria-label="调整歌曲顺序"], button[aria-label="定位当前播放"]';

function dropGlassButton(el, it) {
  try { it && it.handle && it.handle.unmount(); } catch (e) {}
  try { el.removeAttribute('data-egg-gbtn'); el.classList.remove('egg-gbtn'); } catch (e) {}
  glassButtons.delete(el);
}

function clearGlassButtons() {
  Array.from(glassButtons.entries()).forEach(([el, it]) => dropGlassButton(el, it));
  glassButtons.clear();
}

/* 侧栏按钮与标题栏导航按钮：挂上上游 GlassLayer（按钮本身仍是宿主控件）。
 * v4.35.7：侧栏过渡/补挂期间（sidebarDefer）不同步挂侧栏内的按钮，交给 fillSidebarGlassStep 逐帧补；
 * 同步路径也改成先批量量完尺寸再逐个挂，避免「挂一颗→量下一颗」反复触发同步重排。 */
/* v4.36.4：歌单头部三枚工具按钮（调整歌单顺序 / 刷新歌单 / 添加歌单）由整条 GlassButtonGroup 改为
 * 每颗独立 GlassButton（与顶部「后退/前进/刷新」同一渲染方式，各自一块 GlassLayer 画布），
 * 不再共享一块组画布，避免切回主页时组快照把歌词页背景残留进胶囊。 */
const PLAYLIST_TOOL_RE = /^(调整歌单顺序|刷新歌单|添加歌单)$/;
function isPlaylistToolButton(el) {
  return !!el && !!el.closest && !!el.closest('.sidebar-playlist-header') && PLAYLIST_TOOL_RE.test(el.getAttribute('aria-label') || '');
}

function glassButtonEligible(el) {
  if (glassButtons.has(el)) return false;
  if (el.getAttribute('data-egg-gbtn') === '1') return false;
  if (el.closest('.egg-gtabs')) return false;
  // 已被 GlassTabs 接管的列表/分段：原始宿主按钮都已隐藏，不再给它们挂 WebGL 玻璃按钮
  if (el.closest('[data-egg-st], [data-egg-seg]')) return false;
  if (el.closest('.egg-gbg') || el.closest('.egg-gtabs-slot')) return false;
  if (el.closest('.egg-theme-switch, .egg-more-theme, .egg-theme-slot, .egg-gselect-slot, .egg-gsearch-slot, .sidebar-profile, .sidebar-user-link, .account-trigger, .sidebar-shortcuts')) return false;
  // v4.35.7：这些侧栏区域由 GlassTabs 接管；即使 Tabs 还没挂（过渡中先补挂按钮）也不给里面的原生项白挂 GlassButton
  if (el.closest('nav.sidebar-section-body[aria-label="我的乐库"], nav.sidebar-scroll-inner, .sidebar-playlist-header > .min-w-0.flex, .sidebar-playlist-tab')) return false;
  if (el.matches('.sidebar-user-link, .account-trigger')) return false;
  return true;
}

function mountGlassButton(el) {
  el.setAttribute('data-egg-gbtn', '1');
  el.classList.add('egg-gbtn');
  let handle = null;
  try {
    // v4.19.6：歌词页内按钮 tint 降到 0.02 让玻璃更透（同流体背景时的值），
    // 否则默认 0.2 白雾太厚，挡住下层玻璃卡与背景，看着"不透"。
    const inLyric = !!el.closest('.lyric-page');
    // v4.41.0：左上「关闭歌词页」恒非 live，但保留 backdrop 指向 lyric-background 这一层——
    // 引擎只采这层（静态壁纸=该歌曲纯色/有限几种；bfg=类白#f6f6f6或类黑#171718固定托底），
    // 不采宿主背后整屏复合画面，因此既固定、又不把主页彩色胶囊折进玻璃（消除右上类残留）。
    // 不带 live → 切歌换色不会自动更新，由 lyricBgColorWatch 检测 background-color 变化补发 glass-measure。
    const isCloseLyric = el.getAttribute('aria-label') === '关闭歌词页';
    // v4.45.0：backdrop 必须指向宿主「祖先」——引擎是 j.closest(n)，.lyric-background 是 .lyric-page
    // 的子节点（兄弟层），closest 取不到会回落 document.body（含主页，遮罩淡入期采到主页残留）。
    // 改指 .lyric-page（宿主祖先、自身 opacity 恒 1、子树含固定托底 .lyric-background）：
    // 从挂载第一帧就采到正确托底（静态=歌曲纯色 / bfg=类白类黑），不随遮罩淡入变化。
    // v4.83.0：歌词页内一律以 .lyric-page 为取景根（不回落 document.body；实测同一区域单次取景
    // 6ms vs body 根 13ms，body 多出主页/侧栏几千个节点的遍历），且该层自身 opacity 恒 1。
    const gOpts = inLyric
      ? (isCloseLyric
          ? { backdrop: '.lyric-page', tint: 0.10 }
          : { backdrop: '.lyric-page', ...(bfgSelected() ? { live: true } : {}), tint: 0.10 })
      : {};
    handle = GLSGlassButton.mount(el, gOpts);
  } catch (e) {
    el.removeAttribute('data-egg-gbtn');
    el.classList.remove('egg-gbtn');
    return false;
  }
  glassButtons.set(el, { handle });
  return true;
}

/** v4.41.0：歌词页 appeared 那一批就把左上「关闭歌词页」按钮挂好玻璃（0 帧），
 *  不等全局 MutationObserver 的下一帧（实测常规路径 t1 才 ready）。已挂则跳过。 */
function mountCloseLyricButtonNow() {
  if (!active || !BUTTON_READY) return;
  const el = document.querySelector('.lyric-page button[aria-label="关闭歌词页"]');
  if (!el || !el.getClientRects().length) return;
  if (glassButtons.has(el)) return;
  try { mountGlassButton(el); } catch (e) {}
}

function sidebarShortcutHeadEls() {
  return Array.from(document.querySelectorAll('.sidebar-shortcuts .shortcut-header-toggle, .sidebar-shortcuts .shortcut-add-btn'));
}
function mountShortcutHead(el) {
  if (!el || !el.isConnected || glassButtons.has(el)) return false;
  // v4.38.6：走缓存回放（0 延迟）与「窄态不许挂玻璃」是两回事，必须都在：
  // 展开过渡早期按钮还停在 18px，此时逐帧补挂若把玻璃挂上，玻璃采到窄态背景会定格成竖排文字。
  // 宽度闸挡住窄态挂载；到位（≥60px）后由缓存回放换回正确玻璃节点，或逐帧补挂正常挂。
  if (el.classList.contains('shortcut-header-toggle')) {
    const r = el.getBoundingClientRect();
    if (r.width && r.width < 78) return false;
  }
  el.classList.add('egg-gbtn');
  try {
    glassButtons.set(el, { handle: GLSGlassButton.mount(el) });
    return true;
  } catch (e) {
    el.classList.remove('egg-gbtn');
    return false;
  }
}

function syncGlassButtons() {
  if (!active || !BUTTON_READY) return;
  Array.from(glassButtons.entries()).forEach(([el, it]) => {
    if (!el.isConnected || el.closest('.egg-gtabs') || el.closest('[data-egg-st], [data-egg-seg]')) dropGlassButton(el, it);
  });
  const cands = [];
  document.querySelectorAll(GLASS_BTN_SELECTOR).forEach((el) => {
    if (lyricMountHeld(el, false)) return; // v4.83.0：歌词页其余按钮排到第 2 个挂载帧
    if (!glassButtonEligible(el)) return;
    if (sidebarDefer && isInSidebar(el)) return;
    cands.push(el);
  });
  // 批量读取一次布局再挂载（挂载本身不改宿主盒尺寸，先量后挂不会失效）
  const sized = [];
  for (let i = 0; i < cands.length; i++) {
    const r = cands[i].getBoundingClientRect();
    // v4.36.4：歌单头部三枚 24px 工具按钮改为独立玻璃按钮（同顶部导航按钮），不受 28×30 门槛限制
    if ((r.width >= 28 && r.height >= 30) || (r.width >= 22 && r.height >= 22 && isPlaylistToolButton(cands[i]))) sized.push(cands[i]);
  }
  for (let i = 0; i < sized.length; i++) mountGlassButton(sized[i]);
  // v4.6.0：常用功能标题按钮与右侧加号改成上游玻璃按钮（GlassLayer，同图3 glass-button-clear）。
  sidebarShortcutHeadEls().forEach((el) => {
    if (sidebarDefer && isInSidebar(el)) return;
    mountShortcutHead(el);
  });
  syncTopFloats();
}

/* ===== v4.21.10 右下角「回到顶部」：常驻预挂玻璃按钮 =====
 * 宿主按钮滚动后才动态插入，现挂 GlassLayer 要等 React 渲染 + 引擎首帧（实测 ~0.3s），
 * 期间先露原生方角图标再变圆形玻璃。改为每个 .page-scroll-container 预建一枚自己的
 * 36px GlassButton（页面加载即画好玻璃，平时 opacity:0 / pointer-events:none），
 * 宿主原生按钮一进 DOM 就立刻淡入显示，点击转发原生按钮触发宿主滚动逻辑。 */
const topFloats = new Map();
const TOP_BTN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" aria-hidden="true" role="img" width="16" height="16" viewBox="0 0 24 24"><path fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 5v14m6-8l-6-6m-6 6l6-6"></path></svg>';

function nativeTopBtn(container) {
  const list = container.querySelectorAll('button[aria-label="回到顶部"]');
  for (let i = 0; i < list.length; i++) {
    const b = list[i];
    if (b.getAttribute('data-egg-topbtn') === '1' || b.closest('.egg-topbtn-slot')) continue;
    return b;
  }
  return null;
}

function dropTopFloat(container, it) {
  try { it && it.handle && it.handle.unmount(); } catch (e) {}
  try { it && it.slot && it.slot.remove(); } catch (e) {}
  topFloats.delete(container);
}

function clearTopFloats() {
  Array.from(topFloats.entries()).forEach(([c, it]) => dropTopFloat(c, it));
  topFloats.clear();
}

function syncTopFloats() {
  if (!active) return;
  Array.from(topFloats.entries()).forEach(([c, it]) => {
    if (!c.isConnected || !it.slot.isConnected) dropTopFloat(c, it);
  });
  document.querySelectorAll('.page-scroll-container').forEach((container) => {
    let it = topFloats.get(container);
    if (!it) {
      const slot = document.createElement('div');
      slot.className = 'egg-topbtn-slot';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'egg-topbtn egg-gbtn';
      btn.setAttribute('data-egg-topbtn', '1');
      btn.setAttribute('aria-label', '回到顶部');
      btn.setAttribute('title', '回到顶部');
      btn.innerHTML = TOP_BTN_SVG;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const hit = nativeTopBtn(container);
        if (hit) { try { hit.click(); return; } catch (err) {} }
        const sc = container.closest('.scrollbar-wrap') || container.querySelector('.scrollbar-wrap');
        if (sc) { try { sc.scrollTo({ top: 0, behavior: 'smooth' }); } catch (err) { sc.scrollTop = 0; } }
      });
      slot.appendChild(btn);
      container.appendChild(slot);
      let handle = null;
      if (BUTTON_READY) {
        try { handle = GLSGlassButton.mount(btn); } catch (e) {}
      }
      it = { slot, btn, handle };
      topFloats.set(container, it);
      // WebGL 不可用兜底：1s 内没画出玻璃就放行普通圆形按钮，避免永远隐身
      setTimeout(() => {
        try { if (btn.isConnected && !btn.hasAttribute('data-glass-ready')) slot.classList.add('egg-topbtn-fallback'); } catch (e) {}
      }, 1000);
    }
    const on = !!nativeTopBtn(container);
    it.slot.classList.toggle('is-on', on);
  });
}


/* ===== v4.86.0 迷你窗改纯 CSS 毛玻璃 =====
 * 迷你窗（#/mini-player）不再挂任何液态玻璃画布（GLSPanel / GlassButton / GlassPopup 已移除），
 * 卡底、图标按钮与队列面板统一由 style.base.css 的 D 薄雾样式渲染，
 * 液态档与毛玻璃档下恒为毛玻璃，不随材质开关变化；宿主原生展开收起过渡保持不动。 */

/* ===== v4.18.1 歌词页右侧竖排工具列：独立玻璃按钮
 * 每颗原生按钮各挂一枚 GlassLayer（leibox GlassButton，同左上「关闭歌词页」按钮），
 * 替代原先整条共享玻璃的 GlassButtonGroup。宿主按钮自身仍是真实控件（visibility 复原），
 * 不用覆盖层转发点击；这样竖排的每一颗都是独立一块玻璃。其余 4 处仍整条 Group。 ===== */
function glassTabSpecs() {
  const specs = [];
  document.querySelectorAll('.custom-tab-track').forEach((track) => {
    const root = track.parentElement;
    if (!root || glassTabs.has(root)) return;
    if (!track.getClientRects().length) return;
    specs.push({ root, kind: 'tabs', opts: null });
  });
  // 侧栏常用功能：竖排玻璃标签（含行尾移除键）
  document.querySelectorAll('.sidebar-shortcuts .shortcut-list').forEach((list) => {
    if (glassTabs.has(list)) return;
    if (!list.querySelector('.shortcut-card')) return;
    specs.push({ root: list, kind: 'list', opts: {
      source: 'shortcut', orientation: 'vertical', size: 'md', ariaLabel: '常用功能',
      spec: { item: '.shortcut-card', activate: '.shortcut-activate', label: '.shortcut-label', icon: 'svg.shortcut-icon', remove: '.shortcut-remove', active: 'is-active' },
    } });
  });
  // 侧栏「我的乐库」：我最喜爱 / 音乐云盘 / 播放历史 → 竖排玻璃标签
  document.querySelectorAll('nav.sidebar-section-body[aria-label="我的乐库"]').forEach((nav) => {
    const group = nav.querySelector(':scope > .space-y-0\\.5') || nav.querySelector(':scope > div');
    if (!group || glassTabs.has(group)) return;
    if (!group.querySelector('.sidebar-nav-item')) return;
    specs.push({ root: group, kind: 'list', opts: {
      source: 'list', orientation: 'vertical', size: 'md', ariaLabel: '我的乐库',
      spec: { item: 'button.sidebar-nav-item', label: '.sidebar-item-label', icon: 'svg', active: 'text-primary-text' },
    } });
  });
  // 侧栏歌单列表：默认收藏 / 我喜欢 / 自建歌单 → 竖排玻璃标签（封面 + 文字）
  document.querySelectorAll('nav.sidebar-scroll-inner').forEach((nav) => {
    if (glassTabs.has(nav)) return;
    if (!nav.querySelector('.sidebar-library-item')) return;
    specs.push({ root: nav, kind: 'list', opts: {
      source: 'list', orientation: 'vertical', size: 'md', ariaLabel: '我的歌单',
      spec: { item: '.sidebar-library-item', label: '.sidebar-item-label', icon: '.cover-container', active: 'is-active' },
    } });
  });
  // 侧栏歌单切换：自建歌单 | 收藏歌单 → 横向 glass-tabs-basic 胶囊
  document.querySelectorAll('.sidebar-playlist-header > .min-w-0.flex').forEach((bar) => {
    if (glassTabs.has(bar)) return;
    if (bar.querySelectorAll('.sidebar-playlist-tab').length < 2) return;
    specs.push({ root: bar, kind: 'segment', opts: {
      source: 'segment', orientation: 'horizontal', size: 'sm', ariaLabel: '歌单切换',
      spec: { item: 'button.sidebar-playlist-tab', label: ':self', active: 'text-primary-text' },
    } });
  });
  return specs;
}

function mountGlassTabSpec(sp) {
  let handle = null;
  try {
    handle = sp.opts ? GLSGlassTabs.mount(sp.root, sp.opts) : GLSGlassTabs.mount(sp.root);
  } catch (e) { return null; }
  const it = { kind: sp.kind, handle, slot: sp.root.querySelector('.egg-gtabs-slot') };
  glassTabs.set(sp.root, it);
  return it;
}

/* ===== 分类标签：所有 .custom-tab-track（风格推荐 + 首页口味/红心筛选）换成 GlassTabs
 * + 侧栏「常用功能」.shortcut-list 换成竖排 GlassTabs（选中项同一枚玻璃透镜） ===== */
function clearGlassTabs() {
  Array.from(glassTabs.entries()).forEach(([root, it]) => {
    try { it.handle && it.handle.unmount(); } catch (e) {}
    try { it.slot && it.slot.remove(); } catch (e) {}
  });
  glassTabs.clear();
}

function syncGlassTabs() {
  if (!active || !TABS_READY) return;
  Array.from(glassTabs.entries()).forEach(([root, it]) => {
    const alive = it.kind === 'tabs'
      ? root.isConnected && root.querySelector(':scope > .custom-tab-track')
      : root.isConnected;
    if (!alive) {
      try { it.handle && it.handle.unmount(); } catch (e) {}
      try { it.slot && it.slot.remove(); } catch (e) {}
      glassTabs.delete(root);
    }
  });
  glassTabSpecs().forEach((sp) => {
    // v4.35.7：侧栏过渡期间先不挂侧栏标签，过渡结束后由 fillSidebarGlassStep 统一补齐
    if (sidebarDefer && isInSidebar(sp.root)) return;
    mountGlassTabSpec(sp);
  });
}

/* v4.35.7：侧栏过渡分两段补挂玻璃（v4.35.9 调整顺序）。
 * ① 过渡（闸门冻结）期间：不同步挂 130~260ms 一坨，改为每帧（独立宏任务）最多挂一枚侧栏单元。
 *    v4.35.9 起先挂侧栏 GlassTabs（纯 DOM/CSS，挂上即隐藏宿主原生列表并呈现最终胶囊外观），
 *    再逐帧补独立按钮 / 常用功能标题 / 侧栏按钮组（未就绪前保留宿主原生样式，引擎冻结不重绘）。
 * ② 解冻（宽度过渡结束）那一帧：把剩余侧栏 GlassTabs / 零头补完，最后走一次常规 syncThemeControl 收尾。
 * 中途再次点击折叠/展开：闸门重新冻结，循环原地等待后再按最新 DOM 补齐。 */
function beginSidebarDefer() {
  sidebarDefer = true;
  // v4.35.13：宿主重建侧栏后立刻同步挂上上半屏的两组侧栏 GlassTabs（常用功能 / 我的乐库，
  // 纯 DOM/CSS + flushSync 同步提交）。这样被重建后的第一帧上半屏就是完整玻璃胶囊外观，不会先
  // 露出原生白卡片/粉色选中图标/闪空；歌单列表与歌单切换逐帧补（它们原生本来就像圆角列表，且避免
  // 四次 flushSync 连续强制布局把点击长任务从 ~60ms 拉到 ~100ms）；独立按钮/标题/组仍逐帧补。
  // v4.91.1：同步挂这两组 Tabs 保留（首帧即玻璃胶囊、不露宿主原生白卡片）；只把「其余零头的同步挂载」
  // 从点击同批回调移走（见 touchSide 分支：不再同步跑 syncThemeControl，全部交给逐帧补挂）。
  {
    try {
      const specs = glassTabSpecs().filter((sp) => isInSidebar(sp.root) && !sideFillFailed.has(sp.root) && sp.opts && (sp.opts.ariaLabel === '常用功能' || sp.opts.ariaLabel === '我的乐库'));
      for (let i = 0; i < specs.length; i++) {
        const it = mountGlassTabSpec(specs[i]);
        if (!it) sideFillFailed.add(specs[i].root);
      }
    } catch (e) {}
  }
  if (sideFillRaf || sideFillBusy) return;
  scheduleSideFill();
}
function scheduleSideFill() {
  if (sideFillRaf) return;
  const raf = (window.__eggGate && typeof window.__eggGate.nativeRAF === 'function')
    ? window.__eggGate.nativeRAF
    : (cb) => requestAnimationFrame(cb);
  sideFillRaf = raf(fillSidebarGlassStep);
}
/** 侧栏里下一枚还没挂玻璃的独立单元（按钮 / 常用功能标题 / 按钮组）；返回 true 表示刚挂了一枚。
 * v4.38.2：allowHeads=false 时跳过「常用功能标题/加号」——这两个按钮两态尺寸不同（full 82 / rail 18），
 * 过渡期还停在中间位置就挂玻璃会采到错误背景并定格（残留）。只在解冻后（按钮到位）才允许挂。 */
function fillOneSidebarGlassUnit(allowHeads = true) {
  const side = document.querySelector('.sidebar-wrapper');
  if (!side) return false;
  // 1) 侧栏独立玻璃按钮（每帧一颗）
  const cands = [];
  side.querySelectorAll(GLASS_BTN_SELECTOR).forEach((el) => {
    if (sideFillFailed.has(el)) return;
    if (!glassButtonEligible(el)) return;
    if (!el.isConnected) return;
    const r = el.getBoundingClientRect();
    if ((r.width >= 28 && r.height >= 30) || (r.width >= 22 && r.height >= 22 && isPlaylistToolButton(el))) cands.push(el);
  });
  if (cands.length) {
    if (!mountGlassButton(cands[0])) sideFillFailed.add(cands[0]);
    return true;
  }
  // 2) 常用功能标题按钮 / 加号
  if (allowHeads) {
    const heads = sidebarShortcutHeadEls().filter((el) => {
      if (!el.isConnected || glassButtons.has(el) || sideFillFailed.has(el)) return false;
      // v4.38.6：恢复宽度闸——过渡早期标题按钮还停 18px，此时挂玻璃会定格成竖排文字；
      // 到位（≥60px）后再挂。加号两态都是 24px，不受此限。缓存回放路径单独等尺寸到位。
      if (el.classList.contains('shortcut-header-toggle')) {
        const r = el.getBoundingClientRect();
        if (r.width && r.width < 78) return false;
      }
      return true;
    });
    if (heads.length) {
      if (!mountShortcutHead(heads[0])) sideFillFailed.add(heads[0]);
      return true;
    }
  }
  // 3) 侧栏按钮组（歌单工具等）
  if (GROUP_READY) {
    try {
      const sp = groupSpecs().find((s) => isInSidebar(s.host) && !glassGroups.has(s.host) && !sideFillFailed.has(s.host));
      if (sp) {
        try {
          const h = GLSGlassGroup.mount(sp.host, sp.opts);
          glassGroups.set(sp.host, { sig: sp.sig, handle: h });
        } catch (e) { sideFillFailed.add(sp.host); }
        return true;
      }
    } catch (e) {}
  }
  return false;
}
/** 挂一枚侧栏 GlassTabs（每帧一枚），返回 true 表示刚挂了一枚。 */
function fillOneSidebarTab() {
  let specs = [];
  try {
    specs = glassTabSpecs().filter((sp) => isInSidebar(sp.root) && !sideFillFailed.has(sp.root));
  } catch (e) { return false; }
  if (!specs.length) return false;
  const it = mountGlassTabSpec(specs[0]);
  if (!it) sideFillFailed.add(specs[0].root);
  return true;
}
function fillSidebarGlassStep() {
  sideFillRaf = 0;
  if (!active) { sidebarDefer = false; sideFillBusy = false; return; }
  if (sideFillBusy) return;
  sideFillBusy = true;
  // 独立宏任务里挂：不叠在引擎 release 帧 / 本帧 rAF 里
  setTimeout(() => {
    sideFillBusy = false;
    if (!active) { sidebarDefer = false; return; }
    const frozen = sidebarFrozenNow();
    if (frozen) {
      // v4.35.9 过渡冻结中：优先每帧挂一枚侧栏 GlassTabs（纯 DOM/CSS，不依赖引擎画布，挂上即呈现
      // 最终胶囊外观并立刻把原生 .shortcut-card 列表隐藏掉）。旧版把 Tabs 留到解冻后才挂，导致
      // 整整 0.6s 宽度过渡期间露出的都是宿主原生白卡片/粉色选中图标（中间态），解冻后还要再等
      // 140ms 才出现玻璃胶囊。Tabs 挂完后再逐帧补独立按钮/标题/组（保留原生样式、引擎不重绘）。
      let more = false;
      try {
        if (fillOneSidebarTab()) more = true;
        else if (fillOneSidebarGlassUnit()) more = true;
      } catch (e) { more = false; }
      sidebarDefer = true;
      scheduleSideFill();
      return;
    }
    // 已解冻：先每帧挂一枚 Tabs（隐藏原生列表），再补可能残留的零头
    let more = false;
    try {
      if (fillOneSidebarTab()) more = true;
      else more = fillOneSidebarGlassUnit();
    } catch (e) { more = false; }
    if (more) {
      sidebarDefer = true;
      scheduleSideFill();
      return;
    }
    sidebarDefer = false;
    try { syncThemeControl(); } catch (e) {}
  }, 0);
}

/** 歌词页是否正在显示（全屏覆盖层，打开时存在 .lyric-page 且有布局盒）。 */
function isLyricPageOpen() {
  const el = document.querySelector('.lyric-page');
  return !!el && el.getClientRects().length > 0;
}

/* ===== v4.19.3 歌词页底栏铺彩色胶囊 + 玻璃卡，让底栏玻璃透出彩色胶囊 =====
 * 复用主播放栏同一套 marquee（.egg-player-card-*）+ 上游 GlassPanel（panel.bundle.js），
 * 层级与主播放栏一致：marquee(z:-2) < 玻璃卡(z:-1) < 按钮玻璃(z:auto)。
 * 歌词页打开才挂，关闭即卸，避免与主播放栏的玻璃卡同时逐帧采样。 ===== */
/* v4.33.0：关闭歌词页不再卸载底栏玻璃卡——整张卡（marquee + GlassPanel 宿主 + React 根 +
 * GlassLayer 视图）挪进 #egg-lyric-hotpark 的 .egg-lyric-hotbar 里保温（挂 data-glass-paused
 * 让引擎移除视图释放 GL 纹理，画布保留末帧）；下次打开歌词页原样挪回新 .lyric-bar 并当帧重测重拍。 */
/* v4.78.0：歌词页底栏按参考版 v4.23.0 完整复制（打开即挂、关闭即卸，无停放/adopt），切换处叠加一层引擎光效。 =====
/* ===== v4.19.3 歌词页底栏铺彩色胶囊 + 玻璃卡，让底栏玻璃透出彩色胶囊 =====
 * 复用主播放栏同一套 marquee（.egg-player-card-*）+ 上游 GlassPanel（panel.bundle.js），
 * 层级与主播放栏一致：marquee(z:-2) < 玻璃卡(z:-1) < 按钮玻璃(z:auto)。
 * 歌词页打开才挂，关闭即卸，避免与主播放栏的玻璃卡同时逐帧采样。 ===== */
let lyricBarCard = null;
/* v4.47.3：歌词页底栏玻璃卡热停放（React 根 / 画布 / 末帧复用）。
 * 关闭歌词页不再 unmount 玻璃卡，而是把卡宿主 + marquee 原样挪进 #egg-lyric-hotpark 的 .egg-lyric-hotbar
 * （挂 data-glass-paused → 引擎 engine.park 保留纹理与画布末帧、退出活动采样）；下次打开当批搬回新 .lyric-bar
 * 解冻并补发 glass-measure。每次开关少建 1 个 React 根 + GlassPanel 视图，时序只看外不变（旧帧已在，同帧再测）。 */
let lyricBarCardPark = null; // { box, host, marquee, handle }

function clearLyricBarCard() {
  if (lyricBarCard) {
    try { lyricBarCard.handle && lyricBarCard.handle.unmount(); } catch (e) {}
    try { lyricBarCard.marquee && lyricBarCard.marquee.remove(); } catch (e) {}
    lyricBarCard = null;
  }
  if (lyricBarCardPark) {
    try { lyricBarCardPark.handle && lyricBarCardPark.handle.unmount(); } catch (e) {}
    try { lyricBarCardPark.box && lyricBarCardPark.box.remove(); } catch (e) {}
    lyricBarCardPark = null;
  }
}

/** 关闭歌词页：底栏玻璃卡连同 marquee 挪进停放区保温（未就绪的丢弃，下次冷挂）。 */
function parkLyricBarCard() {
  const cur = lyricBarCard;
  if (!cur) return;
  lyricBarCard = null;
  const host = cur.host || (cur.bar && cur.bar.querySelector(':scope > .egg-player-card-glass'));
  const ready = !!host && host.hasAttribute('data-glass-ready') && !!host.querySelector('canvas[aria-hidden]');
  if (!ready) {
    try { cur.handle && cur.handle.unmount(); } catch (e) {}
    try { cur.marquee && cur.marquee.remove(); } catch (e) {}
    try { host && host.remove(); } catch (e) {}
    return;
  }
  if (lyricBarCardPark) {
    try { lyricBarCardPark.handle && lyricBarCardPark.handle.unmount(); } catch (e) {}
    try { lyricBarCardPark.box && lyricBarCardPark.box.remove(); } catch (e) {}
    lyricBarCardPark = null;
  }
  try { host.setAttribute('data-glass-paused', ''); } catch (e) {}
  try { cur.marquee.style.display = 'none'; } catch (e) {}
  const box = document.createElement('div');
  box.className = 'egg-lyric-hotbar';
  box.setAttribute('aria-hidden', 'true');
  try { box.appendChild(cur.marquee); box.appendChild(host); } catch (e) {}
  lyricParkRoot().appendChild(box);
  // v4.47.5：把面板句柄的挂载目标从旧歌词页 .lyric-bar 改指停放盒，unmount 闭包不再持有旧 footer 树
  try { cur.handle && cur.handle.reparent && cur.handle.reparent(box); } catch (e) {}
  lyricBarCardPark = { box, host, marquee: cur.marquee, handle: cur.handle };
}

/** 打开歌词页：把停放区里的底栏玻璃卡原样搬回新 .lyric-bar 并解冻重测；返回是否接管成功。 */
function adoptParkedLyricBarCard(bar) {
  const pk = lyricBarCardPark;
  if (!pk || !bar || lyricBarCard) return false;
  const host = pk.host;
  if (!host || !host.querySelector('canvas[aria-hidden]')) {
    lyricBarCardPark = null;
    try { pk.handle && pk.handle.unmount(); } catch (e) {}
    try { pk.box && pk.box.remove(); } catch (e) {}
    return false;
  }
  lyricBarCardPark = null;
  try {
    bar.insertBefore(pk.marquee, bar.firstChild);
    bar.insertBefore(host, pk.marquee);
    try { pk.marquee.style.display = ''; } catch (e) {}
    host.removeAttribute('data-glass-paused');
    lyricBarCard = { bar, marquee: pk.marquee, handle: pk.handle, host };
    // v4.47.5：面板句柄挂载目标改回新 .lyric-bar（与停车时的 reparent(box) 成对）
    try { pk.handle && pk.handle.reparent && pk.handle.reparent(bar); } catch (e) {}
    try { host.dispatchEvent(new Event('glass-measure')); } catch (e) {}
    try { pk.box.remove(); } catch (e) {}
    return true;
  } catch (e) {
    lyricBarCard = null;
    try { pk.handle && pk.handle.unmount(); } catch (e2) {}
    try { host.remove(); } catch (e2) {}
    try { pk.marquee && pk.marquee.remove(); } catch (e2) {}
    return false;
  }
}

function syncLyricBarCard() {
  if (!active || !PANEL_READY) return;
  if (lyricMountHeld(document.querySelector('.lyric-page'), true)) return; // v4.83.0：排到第 1 个分帧挂载帧
  const bar = document.querySelector('.lyric-page .lyric-bar');
  if (!bar || !isLyricPageOpen()) {
    // v4.47.3：关闭不再卸载，挪进停放区保温（未就绪才丢弃）
    if (lyricBarCard) parkLyricBarCard();
    return;
  }
  const r = bar.getBoundingClientRect();
  if (r.width < 100 || r.height < 24) return;
  if (lyricBarCard && lyricBarCard.bar === bar
      && lyricBarCard.marquee.isConnected
      && bar.querySelector(':scope > .egg-player-card-glass')) return;
  // v4.47.3：旧卡（宿主换过/失联）先停放，再尝试把停放区的热玻璃卡同帧搬回
  if (lyricBarCard) parkLyricBarCard();
  if (adoptParkedLyricBarCard(bar)) return;
  const marquee = document.createElement('div');
  marquee.className = 'egg-player-card-marquee egg-lyric-bar-marquee';
  marquee.setAttribute('aria-hidden', 'true');
  marquee.appendChild(makePlayerMarqueeRow(false));
  marquee.appendChild(makePlayerMarqueeRow(true));
  bar.insertBefore(marquee, bar.firstChild);
  // v4.20.0：底栏玻璃卡恢复上游 GlassPanel（用户喜欢这个质感），
  // 但关掉 live——静态采样一次，避免每帧重采样整条 1448×108（那是最大瓶颈）。
  let handle = null;
  try {
    handle = GLSGlassPanel.mount(bar, {
      radius: 20,
      inset: 0,
      tint: 0.85,
      blur: 3,
      clip: false,
      // v4.20.2：照主播放栏用 live 逐帧采样——静态玻璃在 hover 重采样时会跳一下（彩色胶囊闪）
      live: true,
      // v4.83.0：取景根收窄到 .lyric-page（同底栏三组），不再从 document.body 整页遍历
      backdrop: '.lyric-page',
      optics: {
        refraction: 3.2,
        bendDepth: .92,
        bendCurve: 9,
        dispersion: .3,
        borderColor: '#ffffff',
        borderAlpha: .55,
        borderWidth: 1.2,
        outlineColor: '#ffffff',
        outlineAlpha: .18,
      },
      className: 'egg-player-card-glass egg-lyric-bar-glass',
    });
  } catch (e) {
    marquee.remove();
    return;
  }
  const host = bar.querySelector(':scope > .egg-player-card-glass');
  if (host) host.removeAttribute('data-glass-skip');
  lyricBarCard = { bar, marquee, handle, host };
}

/* ===== v4.19.2 壁纸取色：让歌词页玻璃按壁纸明暗判定
 * 上游 surfaceColorOf 只认 CSS backgroundColor（壁纸是 img，被跳过）→ 退到 html.dark
 * #26262a → tone=dark 黑雾，所以按钮时黑时亮（黑雾叠加封面明暗）。
 * 上游在每次采样帧内读 host 的 --glass-tint（glass-layer.tsx:782），只需写这个变量，
 * 玻璃下一帧自动重算 tone，不重挂（重挂会打断引擎帧，实测会让玻璃不渲染）。 ===== */
let wallpaperTone = { src: '', color: '' };

function sampleWallpaperColor() {
  const img = document.querySelector('.lyric-page .lyric-blur-bg-img');
  if (!img || !img.naturalWidth) return '';
  try {
    const c = document.createElement('canvas');
    c.width = 16; c.height = 16;
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(img, 0, 0, 16, 16);
    const d = x.getImageData(0, 0, 16, 16).data;
    let r = 0, g = 0, b = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; n++; }
    r /= n; g /= n; b /= n;
    // 叠加上游 .lyric-blur-bg-overlay 的黑 16%，近似玻璃实际看到的表面色
    const ov = 0.16;
    r *= 1 - ov; g *= 1 - ov; b *= 1 - ov;
    return `rgb(${Math.round(r)},${Math.round(g)},${Math.round(b)})`;
  } catch (e) { return ''; }
}

function syncWallpaperTone() {
  if (!active) return;
  const page = document.querySelector('.lyric-page');
  if (!page) { wallpaperTone = { src: '', color: '' }; return; }
  // 流体背景自己给了 --glass-tint（CSS 规则），不走壁纸取色
  if (bfgSelected()) {
    page.style.removeProperty('--glass-tint');
    wallpaperTone = { src: '', color: '' };
    return;
  }
  const img = page.querySelector('.lyric-blur-bg-img');
  const src = img ? (img.currentSrc || img.src || '') : '';
  if (!src) {
    page.style.removeProperty('--glass-tint');
    wallpaperTone = { src: '', color: '' };
    return;
  }
  // 图还没解码完：等 load 后再采一次
  if (img && !img.complete && img.dataset.eggToneHooked !== '1') {
    img.dataset.eggToneHooked = '1';
    img.addEventListener('load', () => { wallpaperTone.src = ''; scheduleScan(); }, { once: true });
  }
  if (wallpaperTone.src === src && wallpaperTone.color) return;
  const color = sampleWallpaperColor();
  if (!color) return;
  // 只写变量：上游每帧采样时读它，玻璃下一帧自动重算 tone（不重挂）
  page.style.setProperty('--glass-tint', color);
  wallpaperTone = { src, color };
}

/* ===== v4.18.9 背景样式下拉注入「流体玻璃」选项 + 选中状态管理 =====
 * 宿主下拉是 Vue 渲染的 .echo-select-options，这里注入一个按钮；选中时给 html 打标记
 * data-egg-bg=bfg 并存 localStorage，其他背景样式清除标记。不碰宿主 store。 */
const BG_CHOICE_KEY = 'echo-glass-search:bg-style';
const BG_LABEL = '流体玻璃';

function bfgSelected() {
  try { return localStorage.getItem(BG_CHOICE_KEY) === 'bfg'; } catch (e) { return false; }
}

function applyBgChoice() {
  const on = bfgSelected();
  try {
    const root = document.documentElement;
    if (on) { if (root.getAttribute('data-egg-bg') !== 'bfg') root.setAttribute('data-egg-bg', 'bfg'); }
    else if (root.hasAttribute('data-egg-bg')) root.removeAttribute('data-egg-bg');
  } catch (e) {}
}

/** v4.31.6：只返回「背景样式」那个下拉的 .echo-select-options。
 *  宿主所有 Reka 下拉都用 .echo-select-options 这个类，直接 querySelector 会抓错。
 *  真实关联是：弹层 [role=dialog] 的 aria-labelledby → trigger 的 id。
 *  实测背景样式下拉的 trigger 是 SPAN.echo-popover-trigger，祖先是 .background-style-row
 *  （不是 .background-style-select —— 那是另一个控件，别混）。
 *  v4.31.7：Reka 关掉的下拉会留在 DOM 里（data-state=closed / hidden），
 *  必须只认 data-state="open" 的那个，否则会把残留列表当目标、把选项插进看不见的地方。 */
function findBgStyleOptions() {
  const all = document.querySelectorAll('.echo-select-options');
  for (const list of all) {
    // 已经注入过的，直接认（避免重复插入）
    if (list.querySelector('.egg-bg-option')) return list;
    const pop = list.closest('[role="dialog"]');
    if (!pop) continue;
    // 只处理真正打开着的弹层
    const state = pop.getAttribute('data-state');
    if (state && state !== 'open') continue;
    const labelledBy = pop.getAttribute('aria-labelledby');
    let trigger = null;
    if (labelledBy) {
      try { trigger = document.getElementById(labelledBy); } catch (e) {}
    }
    if (!trigger) {
      // 兜底：找 aria-controls 指向该弹层的 trigger
      trigger = [...document.querySelectorAll('[aria-controls]')]
        .find((el) => el.getAttribute('aria-controls') === pop.id) || null;
    }
    if (!trigger) continue;
    // 认两种容器：新版 .background-style-row（实测）与旧版 .background-style-select
    if (trigger.closest('.background-style-row, .background-style-select')) return list;
  }
  return null;
}

/** 背景切换后卸载歌词页内玻璃，下一轮 scan 用新的 backdrop/live 参数重挂。 */
function remountGlassForBg() {
  // v4.33.0：背景样式改变会改变歌词页玻璃组的 backdrop/tint 选项——热缓存里的按钮组全部作废重建；
  // 动态背景也释放（改为非流体时不再保留；改为流体时由 syncLyricBackground / 空闲预热按新选项重挂）。
  Array.from(lyricHotGroups.entries()).forEach(([sig, h]) => { try { h && h.unmount && h.unmount(); } catch (e) {} });
  lyricHotGroups.clear();
  if (lyricBg) { try { clearLyricBackground(); } catch (e) {} }
  Array.from(glassGroups.entries()).forEach(([host, it]) => {
    if (!host.closest('.lyric-page')) return;
    try { it.handle && it.handle.unmount(); } catch (e) {}
    try { host.removeAttribute('data-egg-gbg'); } catch (e) {}
    glassGroups.delete(host);
  });
  // v4.81.1：歌词页底栏整组玻璃也一并卸载重挂（背景样式变了 tint/backdrop 要跟着变）
  clearPlayerBarGlass(true);
  // 左上关闭按钮走 glassButtons map，也一并卸载重挂
  Array.from(glassButtons.entries()).forEach(([el, it]) => {
    if (!el.closest('.lyric-page')) return;
    try { it.handle && it.handle.unmount(); } catch (e) {}
    try { el.removeAttribute('data-egg-gbtn'); } catch (e) {}
    glassButtons.delete(el);
  });
  // 歌词页没开着时，空闲里把新背景下的热缓存重新预热（过程中有可见交互也不会被阻塞）
  if (!isLyricPageOpen()) scheduleLyricHotWarm(500);
}

function syncBackgroundChoice() {
  if (!active) return;
  applyBgChoice();
  // 选中流体玻璃时把触发器显示值同步成「流体玻璃」（宿主 Vue state 未变，只改展示）
  const trigVal = document.querySelector('.background-style-select .echo-select-value');
  if (trigVal && bfgSelected()) {
    if (trigVal.textContent.trim() !== BG_LABEL) trigVal.textContent = BG_LABEL;
  }
  // v4.31.6 修复：原代码直接取第一个 .echo-select-options 就注入，而这是宿主所有
  // Reka 下拉共用的类名 —— 实测「音质(推荐)」「语种(全部)」下拉都会被塞进「流体玻璃」，
  // 截图里就在推荐歌单页的音质下拉里露出来。
  // 正确做法：用 aria-labelledby 反查该下拉属于哪个 trigger，只认「背景样式」那一个。
  const list = findBgStyleOptions();
  // 顺手清掉历史版本误注入到别的下拉里的残留项
  document.querySelectorAll('.echo-select-options .egg-bg-option').forEach((el) => {
    const owner = el.closest('.echo-select-options');
    if (owner && owner !== list) { try { el.remove(); } catch (e) {} }
  });
  if (!list) return;
  const injected = list.querySelector('.egg-bg-option');
  const checked = bfgSelected()
    ? '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12l5 5L20 7"/></svg>'
    : '';
  if (injected) {
    injected.classList.toggle('is-selected', bfgSelected());
    const check = injected.querySelector('.echo-select-item-check');
    if (check) check.innerHTML = checked;
    // 保持在最前，避免下拉列表底部被截断点不到
    if (list.firstElementChild !== injected) list.insertBefore(injected, list.firstElementChild);
    return;
  }
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'echo-select-item egg-bg-option' + (bfgSelected() ? ' is-selected' : '');
  btn.innerHTML = '<span class="echo-select-item-text">' + BG_LABEL + '</span>' +
    '<span class="echo-select-item-check" aria-hidden="true">' + checked + '</span>';
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    try { localStorage.setItem(BG_CHOICE_KEY, 'bfg'); } catch (err) {}
    applyBgChoice();
    remountGlassForBg();
    syncBackgroundChoice();
    scheduleScan();
  });
  // 宿主点其他选项时清掉标记（捕获阶段，先于 Vue 处理）
  // v4.31.6：加 dataset 标记，保证同一个列表只绑一次（原来每次 sync 都会重复绑）。
  if (!list.dataset.eggBgGuard) {
    list.dataset.eggBgGuard = '1';
    list.addEventListener('click', (e) => {
      const t = e.target;
      if (t && t.closest && t.closest('.egg-bg-option')) return;
      if (bfgSelected()) {
        try { localStorage.removeItem(BG_CHOICE_KEY); } catch (err) {}
        applyBgChoice();
        remountGlassForBg();
        scheduleScan();
      }
    }, true);
  }
  list.insertBefore(btn, list.firstElementChild);
}

/* ===== v4.18.8 歌词页流体背景：leibox BlueFlutedGlass（无棱纹 + 毛玻璃，去 logo）
 * 挂到 .lyric-background 里做背景层；组件自带点击/键盘暂停互动，外面套的毛玻璃层
 * pointer-events:none 不拦点击。
 * v4.33.0：只挂一个实例；歌词页关闭时不销毁——连同 WebGL 上下文/已编译着色器一起挪进
 * #egg-lyric-hotpark 并 ctrl.pause() 停 rAF（停放区 visibility:hidden 不绘制），下次打开
 * 歌词页原样挪回 .lyric-background 并 ctrl.resume()，首帧立即可见，不再每次冷编译。 ===== */
const BFG_READY = typeof GLSBlueFlutedGlass !== 'undefined' && typeof GLSBlueFlutedGlass.mount === 'function';
let lyricBg = null; // { host, ctrl, parked }

function clearLyricBackground() {
  if (!lyricBg) return;
  try { lyricBg.ctrl && lyricBg.ctrl.destroy(); } catch (e) {}
  try { lyricBg.host && lyricBg.host.remove(); } catch (e) {}
  lyricBg = null;
}

function mountLyricBackgroundIn(bg, parked) {
  if (!bg) return;
  const host = document.createElement('div');
  host.className = 'egg-lyric-bg';
  host.setAttribute('aria-hidden', 'true');
  bg.appendChild(host);
  try {
    const ctrl = GLSBlueFlutedGlass.mount(host, { standalone: true });
    lyricBg = { host, ctrl, parked: false };
    if (parked) parkLyricBackground();
  } catch (e) {
    host.remove();
  }
}

function parkLyricBackground() {
  if (!lyricBg || lyricBg.parked) return;
  lyricBg.parked = true;
  try { lyricBg.ctrl && lyricBg.ctrl.pause && lyricBg.ctrl.pause(); } catch (e) {}
  try { lyricParkRoot().appendChild(lyricBg.host); } catch (e) {}
}

function adoptLyricBackground(bg) {
  if (!bg) return;
  const cur = lyricBg;
  if (!cur) { mountLyricBackgroundIn(bg, false); return; }
  if (cur.host.parentElement !== bg) {
    try { bg.insertBefore(cur.host, bg.firstChild); } catch (e) { try { bg.appendChild(cur.host); } catch (e2) {} }
  }
  if (cur.parked) {
    cur.parked = false;
    try { cur.ctrl && cur.ctrl.resume && cur.ctrl.resume(); } catch (e) {}
  }
}

function syncLyricBackground() {
  if (!active || !BFG_READY) return;
  if (lyricMountHeld(document.querySelector('.lyric-page'), false)) return; // v4.83.0：排到第 2 个分帧挂载帧
  if (!bfgSelected()) { if (lyricBg) clearLyricBackground(); return; }
  const open = isLyricPageOpen();
  const bg = open ? document.querySelector('.lyric-page .lyric-background') : null;
  if (!bg) { if (lyricBg && !lyricBg.parked) parkLyricBackground(); return; }
  adoptLyricBackground(bg);
}

/* ===== v4.33.0 歌词页热缓存：停放区与预热 ===== */
function lyricGroupOpts(sig) {
  const base = LYRIC_HOT_GROUP_OPTS[sig];
  if (!base) return null;
  // v4.41.0：右上 win-lyric 恒非 live，但保留 backdrop 指向 lyric-background 这一层
  //（静态壁纸=该歌曲纯色/有限几种；bfg=类白#f6f6f6或类黑#171718固定托底），只采这层、不采整屏复合画面，
  // 消除主页彩色胶囊残留。不带 live → 切歌换色由 lyricBgColorWatch 补发 glass-measure 刷新。
  // 底栏 lyric-left/center/right 仍 live，不受影响。
  if (sig === 'win-lyric') return { ...base, backdrop: '.lyric-page', tint: 0.10 };
  // v4.18.9：流体背景选中时，其余歌词页玻璃组逐帧采样 .lyric-background 取色（live + tint .10）
  return bfgSelected() ? { ...base, backdrop: '.lyric-background', live: true, tint: 0.10 } : { ...base };
}

/** 隐藏停放区根节点：fixed 0×0、visibility:hidden、不拦点击，不属于任何布局流。 */
function lyricParkRoot() {
  if (lyricParkEl && lyricParkEl.isConnected) return lyricParkEl;
  const p = document.createElement('div');
  p.id = 'egg-lyric-hotpark';
  p.setAttribute('aria-hidden', 'true');
  (document.body || document.documentElement).appendChild(p);
  lyricParkEl = p;
  return p;
}

/** 空闲预热一组歌词页底栏玻璃：挂在停放区的空宿主上（React/GlassLayer/着色器先就绪，0 按钮），
 *  并挂 data-glass-paused 不进引擎；首次打开歌词页 adopt 到真实宿主时直接绑定真实按钮。 */
function warmLyricGroup(sig) {
  const opts = lyricGroupOpts(sig);
  if (!opts || !GROUP_READY) return;
  const park = lyricParkRoot();
  const host = document.createElement('div');
  host.className = 'egg-gbg-park';
  host.setAttribute('aria-hidden', 'true');
  park.appendChild(host);
  const handle = GLSGlassGroup.mount(host, opts);
  try {
    host.querySelectorAll('[data-glass-host]').forEach((h) => h.setAttribute('data-glass-paused', ''));
  } catch (e) {}
  // v4.46.9：wantItems（热组应容纳的按钮数）不在此处取——预热宿主是空 div（0 按钮），
  // 改在 parkLyricHotOnClose / adopt 成功后用真实宿主的按钮数记录。
  lyricHotGroups.set(sig, handle);
}

function clearLyricWarmTimers() {
  lyricWarmTimers.forEach((t) => clearTimeout(t));
  lyricWarmTimers = [];
}

/** 启动后空闲预热（不属于任何交互路径）：右上窗口控制 + 流体背景；播放栏走直接 mount。 */
function scheduleLyricHotWarm(delay) {
  if (!active) return;
  clearLyricWarmTimers();
  const tasks = [];
  // v4.41.0：win-lyric 组预热插到绝对最前（0ms），右上窗口控制冷启动首次打开也能 0 帧 adopt。
  // 它是静态玻璃不走 live，没预热到就冷挂载 t4 才出；其余预热照旧排在后面。
  if (GROUP_READY) {
    tasks.push(() => {
      if (isLyricPageOpen() || lyricHotGroups.has('win-lyric')) return;
      for (const it of glassGroups.values()) { if (it && it.sig === 'win-lyric') return; }
      warmLyricGroup('win-lyric');
    });
  }
  if (BFG_READY) {
    tasks.push(() => {
      if (isLyricPageOpen() || !bfgSelected() || lyricBg) return;
      mountLyricBackgroundIn(lyricParkRoot(), true);
    });
  }
  // v4.75.0：播放栏玻璃卡与左/中/右三组不再预热——歌词页里直接 mount，主页播放栏也是启动时直接 mount。
  // 只保留右上 win-lyric 与流体背景的热缓存（静态/重活，热缓存仍有意义）。
  let at = delay || 0;
  tasks.forEach((fn, i) => {
    // v4.47.2：预热任务间隔 320ms → 60ms，启动后约 0.3s 全部就绪，首次打开歌词页也能四组同帧出场
    if (i > 0) at += 60;
    const id = setTimeout(() => {
      if (!active) return;
      try { fn(); } catch (e) {}
    }, at);
    lyricWarmTimers.push(id);
  });
}

/** v4.75.0：歌词页播放栏改为主页式直接 mount，删除出场闸（lyricRevealPending / lyricBottomHotReady /
 *  遮罩 opacity 轮询）。保留这个函数名只是兼容关闭/停用路径的调用，里面只停几何稳定循环。 */
function cancelLyricReveal() {
  try { stopLyricSettleLoop(); } catch (e) {}
}

/** 四组同一帧接管 + 同帧点火光效 + 同帧强制重测（不等动画/字体稳定，先把正确尺寸刷上）。 */
function lyricPokeAll() {
  if (!active || !isLyricPageOpen()) return;
  document.querySelectorAll('.lyric-page .egg-gbg[data-glass-host], .lyric-page .egg-lyric-bar-glass[data-glass-host], .lyric-page .egg-bar-glass[data-glass-host]').forEach((h) => {
    if (h.hasAttribute('data-glass-paused')) return;
    try { h.dispatchEvent(new Event('glass-measure')); } catch (e) {}
  });
  try { window.dispatchEvent(new Event('resize')); } catch (e) {}
}
/** v4.47.4：入场后持续刷新歌词页玻璃组几何（overlay 中心按原生按钮实时重算、宽度重测），
 *  直到三组宿主宽度连续 3 帧不变（或满 45 帧）。错位根因：adopt 时宿主按钮/过渡动画还没落定，
 *  overlay 中心算在旧位置，之后没人重算。这里每帧调 handle.refresh() + 必要时 glass-measure。 */
let lyricSettleRaf = 0;
let lyricSettleGen = 0;
function stopLyricSettleLoop() {
  lyricSettleGen++;
  if (lyricSettleRaf) {
    try {
      const c = (window.__eggGate && typeof window.__eggGate.nativeCancel === 'function') ? window.__eggGate.nativeCancel : window.cancelAnimationFrame;
      c(lyricSettleRaf);
    } catch (e) {}
  }
  lyricSettleRaf = 0;
}
/** v4.47.13：全站组玻璃 gap 同步（根因修复，不碰位置）：上游 .egg-gbg 没有 gap（normal），
 *  宿主原生按钮带 flex gap（4/6px），克隆按钮每颗挤 4~6px、整组宽度缩水后居中点也偏。
 *  把每个宿主 computed columnGap 写到对应 .egg-gbg 的 gap，克隆按钮与原生按钮逐像素对齐。
 *  覆盖：歌词页底栏三组 + 右上窗口控制 + 主页播放栏三组 + 主页右上两组。 */
function syncGroupGaps() {
  document.querySelectorAll('.egg-gbg-overlay').forEach((ov) => {
    const gbg = ov.querySelector('.egg-gbg');
    if (!gbg) return;
    const holder = ov.closest('.egg-gbg-holder');
    const host = (holder && holder.parentElement) || ov.parentElement;
    if (!host) return;
    try {
      const hcs = getComputedStyle(host);
      const gap = hcs.columnGap && hcs.columnGap !== 'normal' ? hcs.columnGap : (parseFloat(hcs.gap) ? hcs.gap : '');
      if (gap && gbg.style.gap !== gap) gbg.style.gap = gap;
    } catch (e) {}
  });
}
function startLyricSettleLoop() {
  stopLyricSettleLoop();
  const raf = (window.__eggGate && typeof window.__eggGate.nativeRAF === 'function') ? window.__eggGate.nativeRAF : (cb) => requestAnimationFrame(cb);
  const gen = lyricSettleGen;
  let frames = 0, stable = 0, lastKey = '', toggle = false;
  const SEL = '.lyric-page .lyric-bar .bar-song-actions, .lyric-page .lyric-bar .bar-controls, .lyric-page .lyric-bar .bar-right, .lyric-page .window-actions';
  // v4.47.12：只修根因（gap），不碰玻璃位置——overlay 的 left/top 由上游按原生按钮 rect 自己算。
  // 上游 .egg-gbg 没有 gap（normal），宿主原生按钮带 flex gap（4/6px），克隆按钮每颗挤 4~6px，
  // 越靠右偏得越多、整组宽度缩水后居中点也偏；把宿主 computed columnGap 同步给 .egg-gbg 即逐像素对齐。
  const syncGap = () => {
    try { syncGroupGaps(); } catch (e) {}
    let key = '';
    document.querySelectorAll(SEL).forEach((host) => {
      const overlay = host.querySelector('.egg-gbg-overlay');
      const gbg = overlay && overlay.querySelector('.egg-gbg');
      if (!gbg) return;
      try {
        const gr = gbg.getBoundingClientRect();
        key += Math.round(gr.left) + ',' + Math.round(gr.width) + '|';
      } catch (e) {}
    });
    return key;
  };
  const step = () => {
    lyricSettleRaf = 0;
    if (gen !== lyricSettleGen || !active || !isLyricPageOpen()) return;
    frames++;
    toggle = !toggle;
    // 1) 触发组内重新收集原生按钮（class toggle 命中其 MutationObserver 的 attributeFilter）
    try {
      document.querySelectorAll(SEL).forEach((h) => { try { h.classList.toggle('egg-gbg-poke', toggle); } catch (e) {} });
    } catch (e) {}
    // 2) 句柄 refresh（让上游自己重算 overlay 中心）+ 每 3 帧 glass-measure
    try {
      for (const [host, it] of glassGroups) {
        if (!it || !it.handle || !host.closest || !host.closest('.lyric-page')) continue;
        try { it.handle.refresh && it.handle.refresh(); } catch (e) {}
      }
    } catch (e) {}
    if (frames % 3 === 0) { try { lyricPokeAll(); } catch (e) {} }
    // 3) 同步 gap，按玻璃几何连续不变判定落定
    let key = '';
    try { key = syncGap(); } catch (e) {}
    if (key && key === lastKey) stable++; else { stable = 0; lastKey = key; }
    if ((frames >= 45 && stable >= 20) || frames >= 120) {
      try { document.querySelectorAll('.egg-gbg-poke').forEach((h) => h.classList.remove('egg-gbg-poke')); } catch (e) {}
      return;
    }
    lyricSettleRaf = raf(step);
  };
  lyricSettleRaf = raf(step);
}

/* v4.83.0：歌词页玻璃不再等入场动画结束，也不在 Vue 建页的同一个同步任务里一次全挂：
 *  lyricStage 1 = 刚出现（全部歌词页玻璃暂缓）→ 下一个原生 rAF 设 2：挂底栏玻璃卡 + 底栏三组（可视主体）→
 *  再下一个原生 rAF 设 4：挂右上窗口组、关闭歌词页按钮、流体背景、其余歌词页按钮。
 *  不再等整段入场动画（实测：原生底栏 t≈170ms 出现，底栏三组 t≈385ms 挂载、t≈777ms 就绪、右上组 t≈834ms 就绪，
 *  都在 t≈1.1s 入场动画结束之前）；分帧是为了避免把两批挂载压进 Vue 建页的同一个同步任务。 */
let lyricStage = 0;
let lyricStageEl = null;
let lyricStageRaf = 0;
function lyricNativeRaf(cb) {
  return (window.__eggGate && typeof window.__eggGate.nativeRAF === 'function') ? window.__eggGate.nativeRAF(cb) : requestAnimationFrame(cb);
}
function cancelLyricGlassStaging() {
  if (lyricStageRaf) {
    try {
      if (window.__eggGate && typeof window.__eggGate.nativeCancel === 'function') window.__eggGate.nativeCancel(lyricStageRaf);
      else cancelAnimationFrame(lyricStageRaf);
    } catch (e) {}
    lyricStageRaf = 0;
  }
  lyricStage = 0;
  lyricStageEl = null;
  barGlowEnterEl = null; // v4.88.0：入场被打断/取消，关闭入场光效窗口（排队项由 park/drop 清理）
}
function armLyricGlassStaging() {
  if (!active) return;
  const lp = document.querySelector('.lyric-page');
  if (!lp) return;
  if (lyricStageEl === lp && lyricStage > 0) return; // 同一页面已启动
  cancelLyricGlassStaging();
  lyricStageEl = lp;
  lyricStage = 1;
  barGlowEnterEl = lp; // v4.88.0：本次入场期间挂载/接管的歌词页玻璃排队等入场结束再点亮
  // v4.86.0：热玻璃已在停放区时，歌词页出现当批就搬回新宿主（不等下一个 rAF，尽量贴住宿主按钮）
  try { adoptParkedLyricBarNow(lp); } catch (e) {}
  // v4.90.0：同批提前——右上 win-lyric 热组当批搬回、左上关闭歌词页按钮当批挂玻璃（贴原生按钮出现帧）
  try { adoptWinLyricHot(); } catch (e) {}
  try { mountCloseLyricButtonNow(); } catch (e) {}
  lyricStageRaf = lyricNativeRaf(() => {
    lyricStageRaf = 0;
    if (!active || !isLyricPageOpen() || lyricStageEl !== lp || !lp.isConnected) { cancelLyricGlassStaging(); return; }
    lyricStage = 2;
    // v4.90.0：第 1 帧顶部先兜底左上/右上（stage 1 当批按钮还没尺寸或热组未就位时），再挂底栏重活
    try { adoptWinLyricHot(); } catch (e) {}
    try { ensureWinLyricGlassNow(); } catch (e) {}
    try { mountCloseLyricButtonNow(); } catch (e) {}
    // 第 1 帧：底栏玻璃卡 + 底栏三组
    try { syncLyricBarCard(); } catch (e) {}
    try { syncPlayerBarGlass(); } catch (e) {}
    lyricStageRaf = lyricNativeRaf(() => {
      lyricStageRaf = 0;
      if (!active || !isLyricPageOpen() || lyricStageEl !== lp) { cancelLyricGlassStaging(); return; }
      lyricStage = 4;
      // 第 2 帧：右上窗口组 / 关闭歌词页按钮 / 流体背景 / 其余歌词页按钮
      try { syncLyricBackground(); } catch (e) {}
      try { adoptWinLyricHot(); } catch (e) {}
      try { ensureWinLyricGlassNow(); } catch (e) {}
      try { mountCloseLyricButtonNow(); } catch (e) {}
      try { adoptLyricHotOnOpen(false); } catch (e) {}
      try { syncGlassButtons(); } catch (e) {}
      try { syncPlayerBarGlass(); } catch (e) {}
      try { scheduleLyricTopGlow(); } catch (e) {}
      try { settleBarGlowEnterIfVisible(); } catch (e) {} // v4.88.0：入场动画已提前结束（或本就没有过渡）时结算底栏光效
      try { lyricPokeAll(); } catch (e) {}
      try { startLyricSettleLoop(); } catch (e) {}
    });
  });
}
/** 该歌词页元素此刻是否被分帧挂载闸挡住：core=true 只在 stage1 挡（第 1 帧挂）；core=false 在 stage1~3 都挡（第 2 帧挂）。 */
function lyricMountHeld(el, core) {
  if (!lyricStageEl || lyricStage === 0 || lyricStage >= 4) return false;
  if (!el || !el.closest) return false;
  const lp = el.closest('.lyric-page');
  if (!lp || lp !== lyricStageEl) return false;
  return core ? lyricStage < 2 : true;
}

/* v4.83.0：删除 v4.82.0 的入场延后挂载（lyricEnterAnimating / lyricMountDeferred）：
 * 玻璃宿主与原生播放器按原生时序挂载（分两帧，见 armLyricGlassStaging），不再等动画跑完。 */
function showLyricTopButtonsOnEnter() {
  try { cancelLyricReveal(); } catch (e) {}
  try { armLyricGlassStaging(); } catch (e) {}
}

/** 优先把热缓存的 win-lyric 组 adopt 到当前歌词页窗口控制宿主；无缓存则什么都不做（由冷挂路径兜底）。 */
function adoptWinLyricHot() {
  const wa = document.querySelector('.lyric-page .window-actions');
  if (!wa || glassGroups.has(wa)) return;
  const hot = lyricHotGroups.get('win-lyric');
  if (!hot) return;
  lyricHotGroups.delete('win-lyric');
  try {
    hot.adopt(wa);
    glassGroups.set(wa, { sig: 'win-lyric', handle: hot });
  } catch (e) {
    try { hot.unmount && hot.unmount(); } catch (e2) {}
  }
}

/** v4.46.9：热组接管前校验——宿主原生按钮渲染齐了才 adopt，避免热组按 5 个按钮接管
 *  导致玻璃先小后大（实测 .bar-right 进入歌词页前 2 帧只有 5 个按钮，第 3 帧才补齐 8 个）。
 *  已知目标数（wantItems，关闭时记录）→ 直接比对；未知（首次）→ 要求按钮数连续 2 帧不变才接管。 */
/** v4.46.9：数宿主原生按钮（排除玻璃组 overlay 里克隆的按钮）。 */
function nativeBtnCount(host) {
  if (!host) return 0;
  let n = 0;
  const bs = host.querySelectorAll('button');
  for (let i = 0; i < bs.length; i++) {
    if (!bs[i].closest('.egg-gbg-overlay')) n++;
  }
  return n;
}
function adoptLyricHotOnOpen(force) {
  if (!active) return;
  try { syncLyricBackground(); } catch (e) {}
  if (!GROUP_READY) return;
  let specs;
  try { specs = groupSpecs(); } catch (e) { return; }
  for (let i = 0; i < specs.length; i++) {
    const spec = specs[i];
    // v4.75.0：播放栏三组不走热缓存，只有右上窗口控制继续 adopt。
    if (!spec || !LYRIC_PARK_SIGS.has(spec.sig)) continue;
    if (!spec.host || !spec.host.closest('.lyric-page')) continue;
    if (glassGroups.has(spec.host)) continue;
    const hot = lyricHotGroups.get(spec.sig);
    if (!hot) continue;
    lyricHotGroups.delete(spec.sig);
    try {
      hot.adopt(spec.host);
      // 记录本次接管时宿主按钮数，后续再开校验
      try { if (!hot.wantItems) hot.wantItems = nativeBtnCount(spec.host) || 0; } catch (e) {}
      glassGroups.set(spec.host, { sig: spec.sig, handle: hot });
    } catch (e) {
      try { hot.unmount && hot.unmount(); } catch (e2) {}
    }
  }
}

/** v4.41.0：右上窗口控制在 appeared 这批同步补挂（热缓存未就绪时），不走逐帧 scheduleGroupFill。
 *  直接 GLSGlassGroup.mount 到真实宿主（v4.82.0：原入场闸已删，这里只是 appeared 同批补挂）。
 *  opts 用 lyricGroupOpts（含 backdrop 固定托底）。已挂则跳过。 */
function ensureWinLyricGlassNow() {
  if (!active || !GROUP_READY) return;
  const host = document.querySelector('.lyric-page .window-actions');
  if (!host || !host.getClientRects().length) return;
  if (glassGroups.has(host)) return;
  const opts = lyricGroupOpts('win-lyric');
  if (!opts) return;
  try {
    const h = GLSGlassGroup.mount(host, opts);
    glassGroups.set(host, { sig: 'win-lyric', handle: h });
  } catch (e) {}
}


function parkLyricHotOnClose() {
  if (lyricBg && !lyricBg.parked) { try { parkLyricBackground(); } catch (e) {} }
  // v4.75.0：播放栏玻璃卡与三组按主页播放栏方式卸载，不再停放到 #egg-lyric-hotpark。
  try { parkLyricBarGlass(); } catch (e) {}
  if (lyricBarCard) { try { parkLyricBarCard(); } catch (e) {} }
  if (!glassGroups.size) return;
  Array.from(glassGroups.entries()).forEach(([host, it]) => {
    if (!it || !it.sig) return;
    // v4.89.0：根除误卸载——只有歌词页内的热停放组（win-lyric）才走停放；
    // 其它组（主页右上角 win-main / win-more 等）原样留在 glassGroups 里保持挂载 + data-glass-paused，
    // 切回主页由 setTitlebarWindowGroupsPaused(false) 解冻重测，不再 unmount 后重新 mount。
    if (!LYRIC_PARK_SIGS.has(it.sig)) return;
    const prev = lyricHotGroups.get(it.sig);
    if (prev && prev !== it.handle) { try { prev.unmount && prev.unmount(); } catch (e) {} }
    try {
      try { it.handle.wantItems = nativeBtnCount(host) || 0; } catch (e) {}
      it.handle.suspend(lyricParkRoot());
      lyricHotGroups.set(it.sig, it.handle);
    } catch (e) {
      try { it.handle.unmount && it.handle.unmount(); } catch (e2) {}
    }
    try { host.removeAttribute('data-egg-gbg'); } catch (e) {}
    glassGroups.delete(host);
  });
}

/* v4.81.1：播放栏左/中/右三组不走 GlassButtonGroup（克隆+藏原生，时序毛病），也不每颗各画一块独立玻璃；
 * 原生按钮按宿主时序出现，每组整体垫一块连通 GlassButton 玻璃（见 syncPlayerBarGlass）。 */
function groupSpecs() {
  const specs = [];
  // v4.31.14：改用 shouldHideMainBar —— 入场/退场过渡期间主页仍露在遮罩下，主栏与主栏按钮组保持原样；
  // 主栏按钮组在隐藏期间不卸载，而是保留挂载 + data-glass-paused 暂停重绘（退出时无需重新 mount）。
  const hideMain = shouldHideMainBar();
  // v4.20.0：用户明确要保留歌词页底栏三组的 GlassButtonGroup（很喜欢那个质感），
  // 只把右上窗口控制改纯 CSS（省 1 个帧循环）。底栏三组各吃约 7fps，是保留质感的代价。
  document.querySelectorAll('.window-actions').forEach((host) => {
    const inLyric = !!host.closest('.lyric-page');
    const overlayHeader = !!host.closest('.overlay-header');
    if (overlayHeader && !inLyric) return;
    // v4.36.2：主页两组窗口控制玻璃在歌词页期间保留挂载 + data-glass-paused（见 setTitlebarWindowGroupsPaused），
    // 已挂载的继续留在 specs 里避免被 syncGlassGroups 卸载、切回主页重挂；未挂过的隐藏期不新挂。
    if (!inLyric && hideMain && !glassGroups.has(host)) return;
    // v4.36.0：主页右上角不再把「更多」并进窗口控制组；更多应用单独一个玻璃组，其余 5 枚保持一组。
    // 玻璃参数（clear / tint .2 / item 34 / icon 16）两组保持一致，仅拆开外观并与歌词页同尺寸。
    specs.push({
      host,
      sig: inLyric ? 'win-lyric' : 'win-main',
      opts: inLyric
        ? lyricGroupOpts('win-lyric')
        : { size: 'sm', item: 34, icon: 16, hide: '.native-titlebar:not(.overlay-header) .titlebar-window-divider', ariaLabel: '窗口控制' },
    });
  });
  document.querySelectorAll('.native-titlebar:not(.overlay-header) .titlebar-tools').forEach((tools) => {
      if (hideMain && !glassGroups.has(tools)) return; // v4.36.2：同窗口控制组，歌词页期间保留挂载+暂停
      if (!tools.querySelector('button')) return;
      if (specs.some((sp) => sp.host === tools)) return;
      specs.push({
        host: tools,
        sig: 'win-more',
        opts: { size: 'sm', item: 34, icon: 16, ariaLabel: '更多应用', fixed: true },
      });
    });
/* v4.78.0：播放栏三组按参考版 v4.23.0 复制（主页三组仅在非歌词页挂载，歌词页三组直接挂） */
  // v4.81.1：播放栏六组改为组级连通玻璃（syncPlayerBarGlass），不再作为组挂载。
  // v4.36.4：歌单头部三枚工具按钮不再走整条 GlassButtonGroup，改为每颗独立 GlassButton
  // （见 glassButtonEligible / syncGlassButtons），与顶部「后退/前进/刷新」同一渲染方式。
  return specs;
}

function clearGlassGroups() {
  Array.from(glassGroups.entries()).forEach(([host, it]) => {
    try { it.handle && it.handle.unmount(); } catch (e) {}
    try { host.removeAttribute('data-egg-gbg'); } catch (e) {}
  });
  glassGroups.clear();
}

function scheduleGroupFill() {
  if (groupFillRaf) return;
  const raf = (window.__eggGate && typeof window.__eggGate.nativeRAF === 'function')
    ? window.__eggGate.nativeRAF
    : (cb) => requestAnimationFrame(cb);
  groupFillRaf = raf(() => {
    groupFillRaf = 0;
    if (!active || !GROUP_READY) return;
    if (sidebarFrozenNow() || sidebarDefer) return; // v4.35.7：侧栏过渡/补挂期间不挂组，收尾统一挂
    try { syncGlassGroups(); } catch (e) {}
  });
}

function syncGlassGroups() {
  if (!active || !GROUP_READY) return;
  const specs = groupSpecs();
  const want = new Set(specs.map((s) => s.host));
  // v4.17.2：当前不挂载的组（如歌词页打开时的主播放栏 live 组、主标题栏窗口控制）立即卸载，不在遮罩下空转采样
  Array.from(glassGroups.entries()).forEach(([host, it]) => {
    if (host.isConnected && want.has(host)) return;
    // v4.89.0：根除误卸载——右上角主页两组（win-main / win-more）只要宿主还在文档且不在歌词页，
    // 任何情况下都不卸载（不依赖本轮 specs 是否列出），显隐/重测由暂停/解冻管理、原节点直接复用。
    if (it && TITLEBAR_WINDOW_SIGS.has(it.sig) && host.isConnected && !host.closest('.lyric-page')) return;
    // v4.75.0：只有右上窗口控制继续停放保温；播放栏三组按主页播放栏方式直接卸载
    if (it && it.sig && LYRIC_PARK_SIGS.has(it.sig) && it.handle && it.handle.suspend) {
      try {
        const prev = lyricHotGroups.get(it.sig);
        if (prev && prev !== it.handle) { try { prev.unmount && prev.unmount(); } catch (e) {} }
        it.handle.suspend(lyricParkRoot());
        lyricHotGroups.set(it.sig, it.handle);
        try { host.removeAttribute('data-egg-gbg'); } catch (e) {}
        glassGroups.delete(host);
        return;
      } catch (e) {}
    }
    try { it.handle && it.handle.unmount(); } catch (e) {}
    try { host.removeAttribute('data-egg-gbg'); } catch (e) {}
    glassGroups.delete(host);
  });
  // v4.31.14：歌词页宿主在 DOM 时（进场/停留/退场），新按钮组一次最多挂 1 组；
  // 实测一波把 4 组同步 flushSync 进 DOM 会形成 200ms+ 长任务，把进场动画整段卡住；
  // 改为每帧 1 组自动续帧（续帧已排队时其它扫描先不抢挂），底栏玻璃卡仍同步先挂。
  const lyricBusy = !!lyricOverlayHostEl();
  // v4.82.0：删除 v4.31.16 lyricEnterBlock 入场闸（只挡 GLSGlassGroup 非 live 组；歌词页内只剩已绕开它的
  // win-lyric，播放栏也早已退出组路径，实际空转）。过渡期防黑画布改由 CSS 未就绪隐藏 + 暂停 live 采样承担。
  const budget = lyricBusy ? (groupFillRaf ? 0 : 1) : Infinity;
  let mounted = 0;
  let more = false;
  specs.forEach(({ host, sig, opts }) => {
    if (lyricMountHeld(host, false)) return; // v4.83.0：右上窗口组排到第 2 个分帧挂载帧
    // v4.41.0：右上 win-lyric 恒非 live，冷挂路径 backdrop 指祖先 .lyric-page；
    // v4.78.0：播放栏三组按参考版原始 opts，不再做 bfg 覆写。
    const inLyricHost = host.closest('.lyric-page');
    let finalOpts = opts;
    if (inLyricHost && sig === 'win-lyric') finalOpts = { ...opts, backdrop: '.lyric-page', tint: 0.10 };
    const cur = glassGroups.get(host);
    if (cur) {
      if (cur.sig === sig) return;
      try { cur.handle && cur.handle.unmount(); } catch (e) {}
      glassGroups.delete(host);
    }
    // v4.75.0：只有右上窗口控制走热缓存 adopt；播放栏三组已在 tryRevealLyricOnEnter 同帧直接 mount。
    if (LYRIC_PARK_SIGS.has(sig) && host.closest('.lyric-page')) {
      const hot = lyricHotGroups.get(sig);
      if (hot) {
        lyricHotGroups.delete(sig);
        try {
          hot.adopt(host);
          glassGroups.set(host, { sig, handle: hot });
          return;
        } catch (e) {
          try { hot.unmount && hot.unmount(); } catch (e2) {}
        }
      }
    }
    if (sidebarDefer && isInSidebar(host)) return; // v4.35.7：侧栏过渡/补挂期间不挂组，收尾统一挂
    // v4.81.1：播放栏六组走组级连通玻璃，不占普通组 budget
    if (mounted >= budget) { more = true; return; }
    try {
      const h = GLSGlassGroup.mount(host, finalOpts);
      glassGroups.set(host, { sig, handle: h });
      mounted++;
    } catch (e) {}
  });
  if (more) scheduleGroupFill();
}

function clearMoreSwitch() {
  if (moreHandle) { try { moreHandle.unmount(); } catch (e) {} }
  try { moreRow && moreRow.remove(); } catch (e) {}
  moreHandle = null; moreRow = null;
}

/* 「更多应用」菜单：在标题「更多应用 / 恢复默认」之下、列表之上插入「外观」快捷行 */
function syncMoreSwitch() {
  const menu = document.querySelector('.titlebar-more-menu');
  if (!menu) {
    if (moreRow) clearMoreSwitch();
    return;
  }
  if (moreRow && moreRow.isConnected && moreRow.parentNode === menu) return;
  clearMoreSwitch();
  const row = document.createElement('div');
  row.className = 'egg-more-theme';
  const label = document.createElement('span');
  label.className = 'egg-more-theme-label';
  label.textContent = '外观';
  const slotEl = document.createElement('div');
  slotEl.className = 'egg-more-theme-slot';
  row.appendChild(label);
  row.appendChild(slotEl);
  const heading = menu.querySelector('.titlebar-more-heading');
  const anchor = heading ? heading.nextSibling : menu.firstChild;
  menu.insertBefore(row, anchor);
  moreRow = row;
  if (READY && typeof GLSThemeToggle.mountSwitch === 'function') {
    try { moreHandle = GLSThemeToggle.mountSwitch(slotEl); } catch (e) {}
  }
}

function clearSearchBox() {
  if (searchHandle) { try { searchHandle.unmount(); } catch (e) {} }
  try { searchSlot && searchSlot.remove(); } catch (e) {}
  searchHandle = null; searchSlot = null;
  document.querySelectorAll('.tb-search-input-wrap[data-egg-hidden]').forEach((el) => {
    el.style.display = '';
    el.removeAttribute('data-egg-hidden');
  });
}

/* 顶部搜索框：.tb-search 里隐藏原生输入条，挂载上游 GlassSearch */
function syncSearchBox() {
  if (!active || !SEARCH_READY || !pluginCtx) return;
  const host = document.querySelector('.tb-search');
  if (!host) {
    if (searchSlot && !searchSlot.isConnected) clearSearchBox();
    return;
  }
  const native = host.querySelector('.tb-search-input-wrap');
  if (native && native.style.display !== 'none') {
    native.style.display = 'none';
    native.setAttribute('data-egg-hidden', '');
  }
  if (searchSlot && searchSlot.isConnected && searchSlot.parentNode === host) return;
  if (searchSlot) clearSearchBox();
  searchSlot = document.createElement('div');
  searchSlot.className = 'egg-gsearch-slot';
  host.appendChild(searchSlot);
  try { searchHandle = GLSGlassSearch.mount(searchSlot, pluginCtx); } catch (e) { clearSearchBox(); }
}

/* ===== v4.27.0 歌单页「搜索歌曲」：CSS 假玻璃换成上游 GlassButton（GlassLayer，tint 0.2） =====
 * input 是空元素装不了 canvas 子节点，宿主取它的外层 div.relative（208×36，含放大镜图标）；
 * 宿主仍是原生 input（聚焦/输入/清空逻辑不变），input 自身背景/描边/模糊清空，玻璃全交给上游。 */
function dropSongSearch(host, it) {
  try { it && it.handle && it.handle.unmount(); } catch (e) {}
  try {
    host.classList.remove('egg-gbtn', 'egg-song-search');
    host.removeAttribute('data-egg-gbtn');
  } catch (e) {}
  songSearches.delete(host);
}

function clearSongSearches() {
  Array.from(songSearches.entries()).forEach(([host, it]) => dropSongSearch(host, it));
  songSearches.clear();
}

function syncSongSearch() {
  if (!active || !BUTTON_READY) return;
  Array.from(songSearches.entries()).forEach(([host, it]) => {
    if (!host.isConnected || !it.input.isConnected || it.input.parentElement !== host) dropSongSearch(host, it);
  });
  document.querySelectorAll('.song-search-input').forEach((input) => {
    const host = input.parentElement;
    if (!host) return;
    const cur = songSearches.get(host);
    if (cur && cur.input === input) return;
    if (cur) dropSongSearch(host, cur);
    host.classList.add('egg-gbtn', 'egg-song-search');
    host.setAttribute('data-egg-gbtn', '1');
    let handle = null;
    try {
      handle = GLSGlassButton.mount(host, { tint: 0.2 });
    } catch (e) {
      host.classList.remove('egg-gbtn', 'egg-song-search');
      host.removeAttribute('data-egg-gbtn');
      return;
    }
    songSearches.set(host, { handle, input });
  });
}

function scheduleSwitchScan() {
  if (switchTimer || !SWITCH_READY) return;
  switchTimer = setTimeout(() => {
    switchTimer = 0;
    if (!active) return;
    if (glassHushedNow()) { scheduleSwitchScan(); return; }
    if (sidebarFrozenNow() || sidebarDefer) { scheduleSwitchScan(); return; }
    try { GLSGlassSwitch.scan(document); } catch (e) {}
  }, 80);
}

function scheduleScan() {
  if (scanTimer) return;
  scanTimer = setTimeout(() => {
    scanTimer = 0;
    if (glassHushedNow()) { scheduleScan(); return; }
    if (sidebarFrozenNow() || sidebarDefer) { scheduleScan(); return; }
    syncThemeControl();
  }, 60);
}

/* ===== v4.37.0 侧栏收放 · 标题栏按钮光效 =====
 * 方案4：rAF 冻结已删（引擎全程逐帧）。点击折叠/展开侧栏时，给标题栏那几个玻璃按钮
 * （后退/前进/刷新/一起听/刷歌/插件管理）触发引擎原生 GLOW——不亮→亮→渐暗，约 0.5s，
 * 与 0.61s 侧栏移动对齐。lightGlass 只标 view.dirty + engine.wake，不重采 DOM，不额外卡。 */
let sidebarGlowBound = false;
/* ===== v4.91.1 侧栏收放：引擎挂起重绘 + 过渡结束后分片补画 =====
 * 实测：0.61s 宽度过渡里面板/播放栏随侧栏变宽变窄，ResizeObserver 每帧标脏一批玻璃，引擎每帧整页快照
 * 重绘 25~60ms → 帧间隔 50~67ms。现在点击折叠/展开时调用 engine.suspend()：过渡期间引擎照常逐帧
 * 推进光效/弹簧（复用旧纹理，不拍整页快照），被标脏的视图记下来；.sidebar-wrapper 的 width transitionend
 * 时 engine.resume()，随后每帧分片补画 1~2 个视图直到补齐。引擎不支持 suspend/resume 时自动降级为旧行为。 */
let sideSuspendOn = false;
let sideSuspendEl = null;
let sideSuspendTimer = 0;
function getGlassEngineSafe() {
  try {
    const rt = window.__GLS_RT;
    if (!rt || !rt.engine || typeof rt.engine.getGlassEngine !== 'function') return null;
    return rt.engine.getGlassEngine();
  } catch (e) { return null; }
}
function onSideTransitionEnd(e) {
  if (!sideSuspendOn || e.target !== sideSuspendEl) return;
  if (e.propertyName !== 'width') return;
  resumeSideEngine();
}
function suspendSideEngine() {
  if (sideSuspendOn) {
    // 过渡中再次点击：续期兜底计时，等最后一次 width transitionend 再恢复
    if (sideSuspendTimer) clearTimeout(sideSuspendTimer);
    sideSuspendTimer = setTimeout(resumeSideEngine, 900);
    return;
  }
  const eng = getGlassEngineSafe();
  if (!eng || typeof eng.suspend !== 'function') return; // 旧引擎：不挂起，保持原行为
  sideSuspendOn = true;
  try { eng.suspend(); } catch (e) {}
  const wrap = document.querySelector('.sidebar-wrapper');
  if (wrap) {
    sideSuspendEl = wrap;
    wrap.addEventListener('transitionend', onSideTransitionEnd, true);
  }
  // 兜底：宽度过渡 0.61s，900ms 没等到 transitionend 也强制恢复，避免引擎一直挂起不重绘
  sideSuspendTimer = setTimeout(resumeSideEngine, 900);
}
function resumeSideEngine() {
  if (!sideSuspendOn) return;
  sideSuspendOn = false;
  if (sideSuspendTimer) { clearTimeout(sideSuspendTimer); sideSuspendTimer = 0; }
  if (sideSuspendEl) {
    try { sideSuspendEl.removeEventListener('transitionend', onSideTransitionEnd, true); } catch (e) {}
    sideSuspendEl = null;
  }
  const eng = getGlassEngineSafe();
  if (eng && typeof eng.resume === 'function') { try { eng.resume(); } catch (e) {} }
}
function onSidebarToggleGlow(e) {
  if (!active) return;
  const t = e.target;
  if (!t || !t.closest || !t.closest('[aria-label="折叠侧栏"], [aria-label="展开侧栏"]')) return;
  // v4.91.1：点击即挂起引擎重绘，过渡结束后分片补画（放在光效之前：光效照常登记，挂起期间逐帧推进）
  try { suspendSideEngine(); } catch (err) {}
  const gl = (window.__GLS_RT && window.__GLS_RT.glassLayer) || null;
  if (!gl || typeof gl.lightGlass !== 'function') return;
  // v4.47.0：顶部搜索框（.egg-gsearch-slot 里的 GlassSearch 宿主）和两侧标题栏按钮一起点亮
  const hosts = document.querySelectorAll('.titlebar-nav > button[data-glass-host], .titlebar-primary-actions button[data-glass-host], .egg-gsearch-slot [data-glass-host]');
  for (let i = 0; i < hosts.length; i++) {
    try { gl.lightGlass(hosts[i]); } catch (err) {}
  }
  // v4.38.4：折叠瞬间 full 面板还在——给红框三组（常用功能标题/加号、歌单工具三枚、底栏四枚）
  // 也点一次原生 GLOW，用不亮→亮→渐暗盖住过渡期玻璃采错的背景；光效结束正好显示正确背景。
  glowFullChromeButtons();
  // v4.46.0：侧栏切换时也给推荐歌单吸顶头部 4 个按钮（播放/批量/搜索框/定位）点一次 GLOW
  glowSonglistTopButtons();
  // v4.85.0：主页播放栏左/中/右三组整组玻璃也点一次 GLOW，盖住侧栏收放引起的背景重采空档
  try { glowPlayerBarGlasses(false); } catch (err) {}
}
/* ===== v4.46.0 推荐歌单吸顶头部 4 个按钮光效（播放/批量/搜索框/定位当前播放） =====
 * 老大圈图：这 4 个按钮在滑动滚动条时和侧栏切换时加光效。用引擎原生 GLOW（不亮→亮→渐暗），
 * 盖住过渡期玻璃采错的背景。滚动时节流触发（滚动期间持续有反应，停止后自然渐暗）。 */
function glowSonglistTopButtons() {
  const gl = (window.__GLS_RT && window.__GLS_RT.glassLayer) || null;
  if (!gl || typeof gl.lightGlass !== 'function') return 0;
  // 播放/批量在 .sliver-header-root 内；搜索框(.egg-song-search) 与 定位按钮在 .song-list-sticky 内，
  // 不在同一容器——直接全局按选择器取并集。
  const hosts = document.querySelectorAll('.action-row-wrap button[data-glass-host], .egg-song-search[data-glass-host], button[aria-label="定位当前播放"][data-glass-host]');
  let n = 0;
  for (let i = 0; i < hosts.length; i++) {
    if (!hosts[i].hasAttribute('data-glass-ready')) continue;
    try { gl.lightGlass(hosts[i]); n++; } catch (e) {}
  }
  return n;
}
let songlistScrollLast = 0;
let songlistScrollTimer = 0;
function onSonglistScroll(e) {
  if (!active) return;
  const t = e.target;
  // v4.46.1：真实滚动容器是 .scrollbar-wrap（宿主把滚动交给它，.page-scroll-container 的 overflow 是 visible）；
  // 兼容 .page-scroll-container。滚动时 4 个吸顶按钮（播放/批量/搜索框/定位）都点一次 GLOW。
  if (!t || !t.classList || (!t.classList.contains('scrollbar-wrap') && !t.classList.contains('page-scroll-container'))) return;
  // 节流 ~140ms：滚动持续期间反复点亮，停止后光效自然渐暗
  const now = performance.now();
  const gap = 140;
  if (now - songlistScrollLast >= gap) {
    songlistScrollLast = now;
    try { glowSonglistTopButtons(); } catch (err) {}
    return;
  }
  if (songlistScrollTimer) return;
  songlistScrollTimer = setTimeout(() => {
    songlistScrollTimer = 0;
    if (!active) return;
    songlistScrollLast = performance.now();
    try { glowSonglistTopButtons(); } catch (err) {}
  }, gap - (now - songlistScrollLast));
}
function bindSidebarGlow() {
  if (sidebarGlowBound) return;
  document.addEventListener('click', onSidebarToggleGlow, true);
  document.addEventListener('scroll', onSonglistScroll, true);
  sidebarGlowBound = true;
}
function unbindSidebarGlow() {
  if (!sidebarGlowBound) return;
  document.removeEventListener('click', onSidebarToggleGlow, true);
  document.removeEventListener('scroll', onSonglistScroll, true);
  if (songlistScrollTimer) { clearTimeout(songlistScrollTimer); songlistScrollTimer = 0; }
  sidebarGlowBound = false;
}
/** v4.38.1：给侧栏面板里的玻璃按钮触发引擎原生 GLOW（收回时 rail 按钮出现后调用）。
 * 光效约 0.5s，与侧栏 0.61s 移动对齐；结束后按钮已是正确背景的玻璃。 */
function glowSidebarPanelButtons(which) {
  const gl = (window.__GLS_RT && window.__GLS_RT.glassLayer) || null;
  if (!gl || typeof gl.lightGlass !== 'function') return;
  const panel = document.querySelector(which === 'rail' ? '.sidebar-rail' : '.sidebar-full-panel');
  if (!panel) return;
  const hosts = panel.querySelectorAll('button[data-glass-host]');
  for (let i = 0; i < hosts.length; i++) {
    try { gl.lightGlass(hosts[i]); } catch (e) {}
  }
}
/** v4.38.4：红框三组 full 面板按钮加光效，缓解侧栏切换时玻璃里背景图不正确。
 * 只点 data-glass-ready 的宿主（尚未挂好玻璃的跳过，等回放/重采后由后续触发补上）。
 * 三组：① 常用功能标题/加号 ② 歌单工具三枚（调整顺序/刷新/添加） ③ 底栏四枚（折叠/编辑/设置/主题）。 */
function glowFullChromeButtons() {
  const gl = (window.__GLS_RT && window.__GLS_RT.glassLayer) || null;
  if (!gl || typeof gl.lightGlass !== 'function') return;
  const panel = document.querySelector('.sidebar-full-panel');
  if (!panel) return;
  const sels = [
    '.shortcut-header-toggle[data-glass-host], .shortcut-add-btn[data-glass-host]',
    '.sidebar-playlist-header button[data-glass-host]',
    '.sidebar-layout-toolbar button[data-glass-host]'
  ];
  const hosts = panel.querySelectorAll(sels.join(','));
  let n = 0;
  for (let i = 0; i < hosts.length; i++) {
    if (!hosts[i].hasAttribute('data-glass-ready')) continue;
    try { gl.lightGlass(hosts[i]); n++; } catch (e) {}
  }
  return n;
}
/** v4.39.0：切到歌词页时给顶部两组按钮加引擎原生 GLOW——左上「关闭歌词页」独立按钮 +
 * 右上窗口控制组（win-lyric 玻璃组），用不亮→亮→渐暗盖住切换瞬间的背景采样过渡。 */
function glowLyricTopButtons() {
  const gl = (window.__GLS_RT && window.__GLS_RT.glassLayer) || null;
  if (!gl || typeof gl.lightGlass !== 'function') return;
  const lyric = document.querySelector('.lyric-page');
  if (!lyric) return;
  const sels = [
    'button[aria-label="关闭歌词页"][data-glass-host]',
    '[aria-label="窗口控制"][data-glass-host]'
  ];
  const hosts = lyric.querySelectorAll(sels.join(','));
  let n = 0;
  for (let i = 0; i < hosts.length; i++) {
    // v4.42.0：不再要求 data-glass-ready——左上刚 mount 的那一帧 ready 还没打上（引擎下一帧才标），
    // 但 canvas 已在、view 已注册，lightGlass 一样有效。要在玻璃出现的同一帧点亮，盖住遮罩
    // opacity=0 时采到的主页残留帧（实测 t4 残留 45.5、t5 重采才 103.8，光效原 rAF 晚一帧）。
    // 只要求有 canvas（玻璃已挂载）。
    if (!hosts[i].querySelector('canvas')) continue;
    try { gl.lightGlass(hosts[i]); n++; } catch (e) {}
  }
  return n;
}
/** v4.85.0：给播放栏整组玻璃（每组一块 .egg-bar-glass）点引擎原生 GLOW，用来盖住 live 采样/挂载空档。
 *  lyric=true 点亮歌词页底栏三组（左/中/右），否则点亮主页播放栏三组；只点已有 canvas 且未暂停的组玻璃。 */
function glowPlayerBarGlasses(lyric) {
  const gl = (window.__GLS_RT && window.__GLS_RT.glassLayer) || null;
  if (!gl || typeof gl.lightGlass !== 'function') return 0;
  const sel = lyric
    ? '.lyric-page .lyric-bar .bar-song-actions, .lyric-page .lyric-bar .bar-controls, .lyric-page .lyric-bar .bar-right'
    : '.main-player-panel .player-bar-left-actions, .main-player-panel .player-bar-action-strip:not(.player-bar-left-actions):not(.player-actions), .main-player-panel .player-actions';
  const hosts = document.querySelectorAll(sel);
  let n = 0;
  for (let i = 0; i < hosts.length; i++) {
    const gh = hosts[i].querySelector(':scope > .egg-bar-glass[data-glass-host]');
    if (!gh || !gh.querySelector('canvas')) continue;
    if (gh.hasAttribute('data-glass-paused')) continue;
    try { gl.lightGlass(gh); n++; } catch (e) {}
  }
  return n;
}
/* ===== v4.81.1 播放栏整组玻璃（每组一块连通的 GlassButton，原生按钮保持在上层） =====
 * 不再每颗按钮各画一块独立都需要（会变成一排分开的小圆）；也不克隆/隐藏原生按钮（GlassButtonGroup 的时序毛病）。
 * 做法：在六组宿主内插一个绝对定位空 div.egg-bar-glass，左右对齐到组内原生按钮外接框；
 * 只在它上面挂 GLSGlassButton（一块连续胶囊玻璃，live 采样背后的玻璃卡）。原生按钮仍按原生时序出现、在上层。
 * 悬停膨胀/按压光效由转发事件驱动：pointerenter/leave 与 pointerdown/up/cancel 从组宿主转发给玻璃宿主，
 * 引擎捕获阶段命中玻璃宿主后按落点打光。 */
const BAR_GROUP_SEL = '.main-player-panel .player-bar-left-actions, .main-player-panel .player-bar-action-strip:not(.player-bar-left-actions):not(.player-actions), .main-player-panel .player-actions, .lyric-page .lyric-bar .bar-song-actions, .lyric-page .lyric-bar .bar-controls, .lyric-page .lyric-bar .bar-right';
const barGlassGroups = new Map(); // 组宿主 -> { glassHost, handle, ro, off }
// v4.86.0：歌词页底栏三组玻璃热缓存（关闭停放、下次进歌词页原样搬回，保留 canvas/GL 纹理）
const barGlassPark = new Map(); // sig -> { gh, handle }
function lyricBarGlassSig(host) {
  if (!host || !host.closest || !host.closest('.lyric-page')) return '';
  if (host.classList.contains('bar-song-actions')) return 'lyric-left';
  if (host.classList.contains('bar-controls')) return 'lyric-mid';
  if (host.classList.contains('bar-right')) return 'lyric-right';
  return '';
}
function unparkBarGlassStyle(gh) {
  ['left', 'right', 'top', 'bottom', 'width', 'height'].forEach((k) => { try { gh.style.removeProperty(k); } catch (e) {} });
}
/* ===== v4.88.0 播放栏整组玻璃光效：只在歌词页进出过渡时排队，真正肉眼可见后再点亮 =====
 * 进场：armLyricGlassStaging 记 barGlowEnterEl；底栏三组挂载/接管时入队，等入场过渡结束（遮罩完全不透明、
 *   data-entering/data-motion 摘除）后由 settleBarGlowEnterIfVisible 同批点亮。
 * 退场：data-leaving 开始记 barGlowLeave；主页三组重挂时入队，等歌词页遮罩从 DOM 移除后由 flush 点亮。
 * 启动首挂、主题重挂等非过渡挂载一律不点亮；侧栏收放的显式触发（glowPlayerBarGlasses）保持原样。 */
let barGlowEnterEl = null;      // 正处入场过渡的 .lyric-page：其玻璃挂载时入队
let barGlowLeave = false;       // 歌词页退场中：主页玻璃重挂时入队
const pendingBarGlow = new Set(); // 排队等“真正可见”再点亮的 .egg-bar-glass
function barGlassGlowVisibleNow(gh) {
  if (!gh || !gh.isConnected) return false;
  const lp = gh.closest('.lyric-page');
  if (lp) {
    // 入场过渡未结算（含还没跑完 stage 4）前不算可见
    if (barGlowEnterEl && lp === barGlowEnterEl) return false;
    const oh = lp.closest('.lyric-overlay-host') || document.querySelector('.lyric-overlay-host');
    if (!oh) return false;
    return !oh.hasAttribute('data-entering') && !oh.hasAttribute('data-leaving') && !oh.hasAttribute('data-motion');
  }
  // 主页：歌词页遮罩（.lyric-page）彻底移出 DOM 后才算真正露出来
  return !isLyricPageOpen();
}
function disarmBarGlassGlow(gh) {
  if (!gh) return;
  try { gh.__eggGlowArmed = false; } catch (e) {}
  try { gh.__eggGlowObs && gh.__eggGlowObs.disconnect(); } catch (e) {}
  gh.__eggGlowObs = null;
  pendingBarGlow.delete(gh);
}
function tryLightBarGlassGlow(gh) {
  if (!active || !gh || !gh.isConnected || gh.__eggBarAlive === false) return false;
  if (gh.closest('#egg-lyric-hotpark')) return false;
  if (!gh.hasAttribute('data-glass-ready') || gh.hasAttribute('data-glass-paused')) return false;
  if (!gh.querySelector('canvas[aria-hidden]')) return false;
  if (!barGlassGlowVisibleNow(gh)) return false;
  const gl = (window.__GLS_RT && window.__GLS_RT.glassLayer) || null;
  if (!gl || typeof gl.lightGlass !== 'function') return false;
  try { gl.lightGlass(gh); } catch (e) { return false; }
  disarmBarGlassGlow(gh);
  return true;
}
function armBarGlassGlow(gh) {
  if (!gh || gh.__eggGlowArmed || pendingBarGlow.has(gh)) return;
  gh.__eggGlowArmed = true;
  pendingBarGlow.add(gh);
  if (tryLightBarGlassGlow(gh)) return;
  if (typeof MutationObserver !== 'function') return; // 保留在 pending，由后续 flush 兜底
  const obs = new MutationObserver(() => {
    if (gh.__eggBarAlive === false || !gh.isConnected || gh.closest('#egg-lyric-hotpark')) { disarmBarGlassGlow(gh); return; }
    tryLightBarGlassGlow(gh);
  });
  gh.__eggGlowObs = obs;
  try { obs.observe(gh, { attributes: true, attributeFilter: ['data-glass-ready', 'data-glass-paused'] }); } catch (e) {}
}
/** 过渡真正结束后补点排队中的玻璃。inLyric=true 只点歌词页内，false 只点主页，undefined 全点。 */
function flushBarGlassGlow(inLyric) {
  Array.from(pendingBarGlow).forEach((gh) => {
    if (!gh || !gh.isConnected) { disarmBarGlassGlow(gh); return; }
    if (inLyric !== undefined && (!!gh.closest('.lyric-page')) !== inLyric) return;
    tryLightBarGlassGlow(gh);
  });
}
/** 入场过渡已结束（遮罩不透明、无 data-entering/data-motion）后，结算入场光效并关闭入场窗口。 */
function settleBarGlowEnterIfVisible() {
  if (!barGlowEnterEl) return;
  const oh = barGlowEnterEl.closest('.lyric-overlay-host') || document.querySelector('.lyric-overlay-host');
  if (!oh || oh.hasAttribute('data-leaving')) return;
  if (oh.hasAttribute('data-entering') || oh.hasAttribute('data-motion')) return;
  barGlowEnterEl = null;
  flushBarGlassGlow(true);
}
function bindBarGlassEntry(host, gh, handle) {
  try { host.setAttribute('data-glass-skip', ''); } catch (e) {}
  const off0 = makeBarGlassForwarder(host, gh);
  const onWinResize = () => { try { fitBarGlass(host, gh); } catch (e) {} };
  try { window.addEventListener('resize', onWinResize); } catch (e) {}
  const off = () => { off0(); try { window.removeEventListener('resize', onWinResize); } catch (e) {} };
  let ro = null;
  try { ro = new ResizeObserver(() => fitBarGlass(host, gh)); ro.observe(host); } catch (e) {}
  gh.__eggBarAlive = true;
  barGlassGroups.set(host, { glassHost: gh, handle, ro, off });
  // v4.88.0：只有歌词页进出过渡引起的挂载/接管才排队光效；启动首挂、主题切换等普通挂载不点火
  try {
    let wantGlow = false;
    const lp = gh.closest('.lyric-page');
    if (lp) wantGlow = lp === barGlowEnterEl;
    else {
      const oh = document.querySelector('.lyric-overlay-host');
      wantGlow = barGlowLeave || (!!oh && oh.hasAttribute('data-leaving'));
    }
    if (wantGlow) armBarGlassGlow(gh);
  } catch (e) {}
  // 入场动画 / 歌词页宽度落定还会动几帧：前 1.2 秒逐帧贴合（只在 px 变化时写 style）
  let fitFrames = 0;
  const refit = () => {
    if (!gh.isConnected || !active || gh.__eggBarAlive === false) return;
    fitBarGlass(host, gh);
    if (++fitFrames < 72) requestAnimationFrame(refit);
  };
  requestAnimationFrame(refit);
}
/** 关闭歌词页时把底栏三组 .egg-bar-glass 连同已画好的画布/引擎视图挪进停放区保温。 */
function parkLyricBarGlass(onlyHost) {
  const entries = onlyHost
    ? (barGlassGroups.has(onlyHost) ? [[onlyHost, barGlassGroups.get(onlyHost)]] : [])
    : Array.from(barGlassGroups.entries());
  entries.forEach(([host, it]) => {
    const sig = lyricBarGlassSig(host);
    if (!sig || !it) return;
    barGlassGroups.delete(host);
    try { it.glassHost && (it.glassHost.__eggBarAlive = false); } catch (e) {}
    try { disarmBarGlassGlow(it.glassHost); } catch (e) {}
    try { it.off && it.off(); } catch (e) {}
    try { it.ro && it.ro.disconnect(); } catch (e) {}
    try { host.removeAttribute('data-glass-skip'); } catch (e) {}
    const gh = it.glassHost;
    // 还没画好（未就绪）的玻璃没有可复用的纹理，直接丢弃，下次冷挂
    if (!gh || !it.handle || !gh.hasAttribute('data-glass-ready') || !gh.querySelector('canvas[aria-hidden]')) {
      try { it.handle && it.handle.unmount(); } catch (e) {}
      try { gh && gh.remove(); } catch (e) {}
      return;
    }
    const old = barGlassPark.get(sig);
    if (old && old.gh !== gh) {
      try { old.handle && old.handle.unmount(); } catch (e) {}
      try { old.gh && old.gh.remove(); } catch (e) {}
    }
    try { gh.setAttribute('data-glass-paused', ''); } catch (e) {}
    const w = Math.max(1, Math.round(gh.__eggW || 200));
    const h = Math.max(1, Math.round(gh.__eggH || 40));
    try {
      // 停放区是 0×0 固定层：给玻璃一个与原宿主一致的布局盒，避免停放中测量塌成 0
      gh.style.left = '0px';
      gh.style.top = '0px';
      gh.style.right = 'auto';
      gh.style.bottom = 'auto';
      gh.style.width = w + 'px';
      gh.style.height = h + 'px';
      lyricParkRoot().appendChild(gh);
    } catch (e) {}
    barGlassPark.set(sig, { gh, handle: it.handle });
  });
}
/** v4.86.0：把停放区里已有的底栏热玻璃在歌词页出现当批搬回（只接管已存在的热玻璃，不冷挂）。 */
function adoptParkedLyricBarNow(root) {
  if (!root || !active || !BUTTON_READY) return;
  root.querySelectorAll('.lyric-bar .bar-song-actions, .lyric-bar .bar-controls, .lyric-bar .bar-right').forEach((host) => {
    const sig = lyricBarGlassSig(host);
    if (!sig || !barGlassPark.has(sig) || barGlassGroups.has(host)) return;
    if (!host.querySelector('button')) return;
    try { ensureBarGlass(host); } catch (e) {}
  });
}
/** 新歌词页宿主出现时，把停放区里同 sig 的热玻璃原样搬回来并解冻重测。 */
function adoptParkedBarGlass(host, sig) {
  const pk = barGlassPark.get(sig);
  if (!pk || !pk.gh || !pk.handle) return false;
  const gh = pk.gh;
  if (!gh.querySelector('canvas[aria-hidden]')) {
    barGlassPark.delete(sig);
    try { pk.handle.unmount(); } catch (e) {}
    try { gh.remove(); } catch (e) {}
    return false;
  }
  barGlassPark.delete(sig);
  try {
    host.appendChild(gh);
    unparkBarGlassStyle(gh);
    fitBarGlass(host, gh);
    gh.removeAttribute('data-glass-paused');
    try { gh.dispatchEvent(new Event('glass-measure')); } catch (e) {}
  } catch (e) {
    try { pk.handle.unmount(); } catch (e2) {}
    try { gh.remove(); } catch (e2) {}
    return false;
  }
  bindBarGlassEntry(host, gh, pk.handle);
  return true;
}

/** 把玻璃层的左右边界收到组内原生按钮外接框（宿主可能比按钮实际占位宽很多）。
 *  用 host 自身缩放比把视口坐标换回布局 px：歌词页入场缩放动画中量到的 rect 带 transform，
 *  直接当 left/right 会把玻璃撑偏。 */
function fitBarGlass(host, gh) {
  const hr = host.getBoundingClientRect();
  const hw = host.offsetWidth || 0;
  if (hr.width <= 0 || hw <= 0) return false;
  try { gh.__eggW = hw; gh.__eggH = host.offsetHeight || 0; } catch (e) {}
  const sx = hr.width / hw || 1;
  const bs = [...host.querySelectorAll('button')].filter((b) => !gh.contains(b));
  let x0 = Infinity, x1 = -Infinity;
  for (let i = 0; i < bs.length; i++) {
    const r = bs[i].getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    if (r.left < x0) x0 = r.left;
    if (r.right > x1) x1 = r.right;
  }
  if (!isFinite(x0) || x1 <= x0) return false;
  const pad = 3;
  // 允许负偏移：右侧组按钮会比宿主左边界多伸出几 px，夹到 0 会把整块玻璃向右推偏
  gh.style.left = ((x0 - hr.left) / sx - pad).toFixed(1) + 'px';
  gh.style.right = ((hr.right - x1) / sx - pad).toFixed(1) + 'px';
  return true;
}

function makeBarGlassForwarder(host, gh) {
  const fwd = (type, bubbles) => (e) => {
    if (e.target === gh || gh.contains(e.target)) return;
    try {
      gh.dispatchEvent(new PointerEvent(type, {
        bubbles, cancelable: false, composed: true,
        pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary,
        clientX: e.clientX, clientY: e.clientY, button: e.button, buttons: e.buttons,
      }));
    } catch (err) {}
  };
  const onEnter = fwd('pointerenter', false);
  const onLeave = fwd('pointerleave', false);
  const onDown = fwd('pointerdown', true);
  const onUp = fwd('pointerup', true);
  const onCancel = fwd('pointercancel', true);
  host.addEventListener('pointerenter', onEnter);
  host.addEventListener('pointerleave', onLeave);
  host.addEventListener('pointerdown', onDown);
  host.addEventListener('pointerup', onUp);
  host.addEventListener('pointercancel', onCancel);
  return () => {
    host.removeEventListener('pointerenter', onEnter);
    host.removeEventListener('pointerleave', onLeave);
    host.removeEventListener('pointerdown', onDown);
    host.removeEventListener('pointerup', onUp);
    host.removeEventListener('pointercancel', onCancel);
  };
}

function dropBarGlass(host) {
  const it = barGlassGroups.get(host);
  if (!it) return;
  try { it.glassHost && (it.glassHost.__eggBarAlive = false); } catch (e) {}
  try { disarmBarGlassGlow(it.glassHost); } catch (e) {}
  try { it.off && it.off(); } catch (e) {}
  try { it.ro && it.ro.disconnect(); } catch (e) {}
  try { it.handle && it.handle.unmount(); } catch (e) {}
  try { it.glassHost && it.glassHost.remove(); } catch (e) {}
  try { host.removeAttribute('data-glass-skip'); } catch (e) {}
  barGlassGroups.delete(host);
}

function clearPlayerBarGlass(inLyricOnly) {
  // v4.86.0：停放中的底栏三组热玻璃也只有歌词页来源，一并释放（切背景样式/停用插件）
  Array.from(barGlassPark.entries()).forEach(([sig, pk]) => {
    try { pk.handle && pk.handle.unmount(); } catch (e) {}
    try { pk.gh && pk.gh.remove(); } catch (e) {}
    barGlassPark.delete(sig);
  });
  Array.from(barGlassGroups.keys()).forEach((host) => {
    if (inLyricOnly && !host.closest('.lyric-page')) return;
    dropBarGlass(host);
  });
}

function ensureBarGlass(host) {
  if (!active || !BUTTON_READY || !host || !host.isConnected) return;
  const cur = barGlassGroups.get(host);
  if (cur && cur.glassHost.isConnected && cur.glassHost.querySelector('canvas[aria-hidden]')) {
    fitBarGlass(host, cur.glassHost);
    return;
  }
  if (cur) dropBarGlass(host);
  if (!host.querySelector('button')) return;
  // v4.86.0：歌词页底栏三组优先接管停放区里的热玻璃（保留 GL 纹理与上下文）
  const sig = lyricBarGlassSig(host);
  if (sig && adoptParkedBarGlass(host, sig)) return;
  const gh = document.createElement('div');
  gh.className = 'egg-bar-glass';
  gh.setAttribute('aria-hidden', 'true');
  host.appendChild(gh);
  if (!fitBarGlass(host, gh)) { gh.remove(); return; }
  const inLyric = !!host.closest('.lyric-page');
  // v4.83.0：歌词页内恒以 .lyric-page 为取景根（原先只有 bfg 时指定，其余回落 document.body，多遍历两倍多节点）
  // v4.87.1：歌词底栏与主页播放栏三组 tint 统一 0.2；v4.88.0 按老大要求一起改成 0.4
  const opts = inLyric
    ? { backdrop: '.lyric-page', live: true, tint: 0.4 }
    : { live: true, tint: 0.4 };
  let handle = null;
  try { handle = GLSGlassButton.mount(gh, opts); } catch (e) { gh.remove(); return; }
  bindBarGlassEntry(host, gh, handle);
}

/** 播放栏六组整组玻璃的同步挂载：新宿主/按钮进 DOM 当帧调用（不等 60ms 防抖扫描）。
 *  v4.82.0：歌词页完全盖住主页后（shouldHideMainBar 为真）卸掉主页三组 live 玻璃，退场一开始重挂。 */
function syncPlayerBarGlass() {
  if (!active || !BUTTON_READY) return;
  const hideHome = isLyricPageOpen() && shouldHideMainBar();
  Array.from(barGlassGroups.keys()).forEach((host) => {
    const it = barGlassGroups.get(host);
    if (!host.isConnected || !it || !it.glassHost.isConnected || (hideHome && !host.closest('.lyric-page'))) {
      // v4.86.0：歌词页底栏三组宿主消失时改为停放保温（未就绪的由 parkLyricBarGlass 内部丢弃）
      if (lyricBarGlassSig(host)) { try { parkLyricBarGlass(host); } catch (e) { dropBarGlass(host); } }
      else dropBarGlass(host);
    }
  });
  document.querySelectorAll(BAR_GROUP_SEL).forEach((host) => {
    const inLyric = !!host.closest('.lyric-page');
    if (hideHome && !inLyric) return;
    if (lyricMountHeld(host, true)) return; // v4.83.0：底栏三组排到第 1 个分帧挂载帧
    ensureBarGlass(host);
  });
}

/** 给玻璃宿主暂停/恢复：data-glass-paused 把视图移出引擎、画布保留末帧（不逐帧采样也不重绘）。 */
function setGlassHostPaused(host, paused) {
  if (!host) return;
  try {
    if (paused) {
      if (!host.hasAttribute('data-glass-paused')) host.setAttribute('data-glass-paused', '');
    } else if (host.hasAttribute('data-glass-paused')) {
      host.removeAttribute('data-glass-paused');
      try { host.dispatchEvent(new Event('glass-measure')); } catch (e) {}
    }
  } catch (e) {}
}

/** v4.82.0：原生切换动画期间按阶段暂停 live 玻璃，避免两页同时逐帧采样拖慢动画：
 *  进歌词页/停留 → 主页播放栏卡与三组按钮玻璃暂停（末帧随遮罩淡出）；退场开始 → 主页恢复、歌词页暂停（末帧随遮罩淡出）。 */
function syncTransitionGlassPause() {
  if (!active) return;
  const oh = lyricOverlayHostEl();
  const page = document.querySelector('.lyric-page');
  const leaving = !!oh && oh.hasAttribute('data-leaving');
  const pauseHome = !!page && !leaving;
  document.querySelectorAll('.main-player-panel > .egg-player-card-glass, .skin-player-panel > .egg-player-card-glass').forEach((h) => {
    setGlassHostPaused(h, pauseHome);
  });
  document.querySelectorAll('.lyric-page .lyric-bar > .egg-lyric-bar-glass').forEach((h) => {
    setGlassHostPaused(h, leaving);
  });
  barGlassGroups.forEach((it, host) => {
    const inLyric = !!host.closest('.lyric-page');
    setGlassHostPaused(it.glassHost, inLyric ? leaving : pauseHome);
  });
}

/** 调度歌词页顶部光效：v4.42.0 第一下同步点（盖住遮罩 opacity=0 时的主页残留帧），
 *  之后 rAF 兜底补点没点到/还没 canvas 的组。
 *  v4.87.0：底栏三组改由 armBarGlassGlow 在玻璃拿到 data-glass-ready（真正可见）那一刻点亮，
 *  这里只负责顶部两组（关闭歌词页 + 窗口控制）。 */
let lyricTopGlowRaf = 0;
function scheduleLyricTopGlow() {
  if (lyricTopGlowRaf) return;
  const raf = (window.__eggGate && typeof window.__eggGate.nativeRAF === 'function')
    ? window.__eggGate.nativeRAF : (cb) => requestAnimationFrame(cb);
  let topDone = glowLyricTopButtons() >= 2;
  if (topDone) return;
  let frames = 0;
  const step = () => {
    lyricTopGlowRaf = 0;
    frames++;
    if (!topDone) topDone = glowLyricTopButtons() >= 2;
    if (topDone || frames >= 20) return;
    lyricTopGlowRaf = raf(step);
  };
  lyricTopGlowRaf = raf(step);
}

/* ===== v4.38.0 侧栏玻璃热缓存实现 ===== */
/** 只有独立 GlassButton（BUTTON）能安全搬运：canvas/监听/纹理绑在按钮节点上，整节点摘走塞回即可。
 * DIV 宿主是 GlassTabs/Group——它们内部绑 Vue 响应式列表，full/rail 两态共用同一节点，
 * 搬运会破坏 Vue 绑定导致显示错误（收起态显示展开态列表、文字裁切）。DIV 交回 Vue 正常渲染 + 逐帧补挂。 */
function sideGlassStashable(el) {
  if (!el || el.tagName !== 'BUTTON' || !el.hasAttribute('data-glass-host')) return false;
  // v4.38.5：撤销 v4.38.3 对 shortcut-header-toggle/shortcut-add-btn 的排除。
  // 实测 rail 态这两个按钮根本不在 DOM（只在 full 面板），不存在把 full 宽玻璃塞进 rail 窄位的问题；
  // 改回和其他按钮一样参与热缓存回放（0 延迟），不再交给 Vue 自己重新挂载。
  return true;
}
/** 稳定身份：优先 aria-label，其次 class 第一段（不取 egg-gbtn 等插件后缀——挂载前后会变，导致 key 漂移）。 */
function sideGlassKey(el) {
  const label = el.getAttribute('aria-label');
  const cls = (typeof el.className === 'string' ? el.className : '').split(/\s+/)[0];
  return (label || cls || el.tagName) + '|' + el.tagName;
}
function getSidePark() {
  if (sideGlassPark && sideGlassPark.isConnected) return sideGlassPark;
  const park = document.createElement('div');
  park.setAttribute('data-egg-sidepark', '');
  park.style.cssText = 'position:fixed;left:-99999px;top:0;width:0;height:0;overflow:hidden;pointer-events:none';
  document.body.appendChild(park);
  sideGlassPark = park;
  return park;
}
/** 捕获阶段：点折叠/展开时，把当前态的玻璃宿主整节点摘进停放区存档。
 * 缓存节点循环复用：同一批节点切走时摘走、切回时塞回，绝不产生新节点。
 * 被换下的 Vue 新建原生节点不带缓存身份，不会被摘走，随 Vue 一起销毁。 */
function onSidebarToggleStash(e) {
  if (!active) return;
  const t = e.target;
  if (!t || !t.closest) return;
  const fold = t.closest('[aria-label="折叠侧栏"]');
  const unfold = t.closest('[aria-label="展开侧栏"]');
  if (!fold && !unfold) return;
  const from = fold ? 'full' : 'rail';
  const panel = document.querySelector(fold ? '.sidebar-full-panel' : '.sidebar-rail');
  if (!panel) return;
  const cache = sideGlassCache[from];
  const park = getSidePark();
  // v4.91.0：先一次性量完全部宿主尺寸（单次布局），再统一改 DOM/搬节点；
  // 旧版在循环里「读 rect → appendChild → 再读 rect」，每次 move 都把布局弄脏，N 个宿主触发 N 次强制同步布局（实测 9 次 63ms）。
  const hosts = [...panel.querySelectorAll('[data-glass-host]')].filter(sideGlassStashable);
  const measured = hosts.map((h) => { const r = h.getBoundingClientRect(); return { h, w: Math.round(r.width), hh: Math.round(r.height) }; });
  measured.forEach(({ h, w, hh }) => {
    const k = sideGlassKey(h);
    // 记录摘走时的真实尺寸，回放时按目标态尺寸校验（避免两态同名按钮混用）
    h.__stashW = w; h.__stashH = hh;
    // v4.38.9：标题按钮在折叠 CSS 过渡里会被压窄；摘走瞬间强制锁宽为当时的真实宽度，
    // 否则进停放区后引擎按中间态重采（canvas 123→43px），展开回放定格成竖排文字。
    // 回放时解锁（清掉 inline width），让宿主 CSS 恢复两态尺寸；settle 再重采正确背景。
    if (h.classList.contains('shortcut-header-toggle')) {
      h.setAttribute('data-glass-paused', '');
      h.style.width = w + 'px';
      h.style.minWidth = w + 'px';
      h.style.height = hh + 'px';
    }
    cache.set(k, h); // 覆盖：若同 key 已有旧节点，旧节点从缓存移除，只剩当前这个
    if (h.isConnected) park.appendChild(h);
  });
  // 停放区里不再被任何缓存引用的节点，直接清掉，杜绝泄漏
  const alive = new Set([...sideGlassCache.full.values(), ...sideGlassCache.rail.values()]);
  [...park.children].forEach((n) => { if (!alive.has(n)) park.removeChild(n); });
}
/** 把新面板里的原生节点按 key 换成缓存的玻璃节点；返回回放数量。
 * 缓存节点无论回放几次都是同一批，循环摘取/塞回，节点总数恒定。 */
function replaySidebar(target) {
  const panel = document.querySelector(target === 'full' ? '.sidebar-full-panel' : '.sidebar-rail');
  if (!panel) return 0;
  const cache = sideGlassCache[target];
  if (!cache.size) return 0;
  let swapped = 0;
  const used = new Set();
  // v4.91.0：先一次预扫（候选节点的 key + 宽度在同一趟读完，单次布局），再做纯写入的回放替换；
  // 旧版每个缓存 key 都重新 querySelectorAll 全部按钮、逐个读 rect（同节点读两次）且与 replaceChild 交替，
  // 每次替换后布局失效 → 下一次读又强制重排（实测 8~9 次 52~95ms）。
  const cands = [...panel.querySelectorAll('button[aria-label], button[class]')];
  const candW = cands.map((c) => c.getBoundingClientRect().width);
  const byKey = new Map();
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i];
    const ck = sideGlassKey(c);
    let arr = byKey.get(ck);
    if (!arr) { arr = []; byKey.set(ck, arr); }
    arr.push({ c, w: candW[i] });
  }
  cache.forEach((old, k) => {
    if (!old) return;
    // 已在目标面板里（上次回放过、这次没被摘走）就跳过
    if (old.parentNode === panel || (old.closest && old.closest('.sidebar-full-panel, .sidebar-rail'))) return;
    const list = byKey.get(k);
    if (!list) return;
    let match = null;
    // 尺寸校验：缓存节点摘走时记录的尺寸，与新候选尺寸接近才回放（两态同名按钮尺寸不同，如常用功能标题 full 82 / rail 18）
    const ow = old.__stashW || 0;
    const isHead = old.classList.contains('shortcut-header-toggle');
    for (let i = 0; i < list.length; i++) {
      const it = list[i];
      const c = it.c;
      if (used.has(c) || c === old) continue;
      if (ow && it.w && Math.abs(it.w - ow) > 12 && !isHead) continue; // 尺寸差太大，不是同一态（标题按钮不跨态，rail 无此按钮，跳过校验）
      match = c;
      break;
    }
    if (match && match.parentNode) {
      // 换下的 Vue 新建节点若已被逐帧补挂了玻璃，先卸掉 handle，避免 WebGL 视图泄漏
      try {
        const bit = glassButtons.get(match);
        if (bit) dropGlassButton(match, bit);
      } catch (e) {}
      try {
        const tit = glassTabs.get(match);
        if (tit && tit.handle) { tit.handle.unmount(); glassTabs.delete(match); }
      } catch (e) {}
      // v4.46.6：回放时重挂 Vue 监听前，必须先移除 old 上【所有】旧监听器（含 old 自己旧 _vei 上
      // Vue 最初挂的那个 invoker）——否则同一 click 触发两次 toggle（实测折叠按钮 3→4 个监听器，
      // 点一次派发 2 次 echo:toggle-sidebar = 折叠重复操作/看似失效）。
      try {
        // 1) 移除 old 旧 _vei 上的监听器（Vue 最初挂的，节点被 park 后 Vue 没摘掉它）
        const oldSyms = Object.getOwnPropertySymbols(old);
        for (let oi = 0; oi < oldSyms.length; oi++) {
          const osym = oldSyms[oi];
          if (String(osym).indexOf('_vei') === -1) continue;
          const ovei = old[osym];
          if (!ovei) continue;
          for (const ok in ovei) {
            const oinv = ovei[ok];
            if (typeof oinv !== 'function') continue;
            const oev = ok.replace(/^on/, '').toLowerCase();
            if (oev) { try { old.removeEventListener(oev, oinv); } catch (e) {} }
          }
        }
        // 2) 移除上一次回放我们自己挂的
        if (old.__eggAttachedInvokers && old.__eggAttachedInvokers.length) {
          for (let ai = 0; ai < old.__eggAttachedInvokers.length; ai++) {
            const a = old.__eggAttachedInvokers[ai];
            try { old.removeEventListener(a.ev, a.inv); } catch (e) {}
          }
        }
        // 3) 挂 match 的新 invoker
        const attached = [];
        const syms = Object.getOwnPropertySymbols(match);
        for (let si = 0; si < syms.length; si++) {
          const sym = syms[si];
          if (String(sym).indexOf('_vei') === -1) continue;
          const vei = match[sym];
          if (!vei) continue;
          for (const key in vei) {
            const inv = vei[key];
            if (typeof inv !== 'function') continue;
            const evName = key.replace(/^on/, '').toLowerCase();
            if (evName) {
              try { old.addEventListener(evName, inv); attached.push({ ev: evName, inv }); } catch (e) {}
            }
          }
          old[sym] = vei;
        }
        old.__eggAttachedInvokers = attached;
      } catch (e) {}
      match.parentNode.replaceChild(old, match);
      used.add(old);
      swapped++;
      // v4.46.2：标题按钮回放时【摘掉 paused】——paused 视图被引擎 park 掉（Gt/Ie 删除），
      // lightGlass 对其完全无效（实测亮度不变），光效要等 650ms settle 摘 paused 后才能生效 → 不是 0 帧。
      // 改：回放即摘 paused（让 glow 能渲染），但【保持锁宽】为折叠前的宽态宽度（82px），
      // 保证引擎重采时是宽态不会采成竖排；settle 再解锁宽度恢复宿主 CSS 两态过渡。
      if (old.classList.contains('shortcut-header-toggle')) {
        old.removeAttribute('data-glass-paused');
        old.__stashPaused = false;
        // 保持锁宽（不 style.width='' ），直到 settle 解锁
      } else if (old.hasAttribute('data-glass-paused')) {
        old.removeAttribute('data-glass-paused');
      }
      try { old.dispatchEvent(new Event('glass-measure', { bubbles: true })); } catch (e) {}
    }
  });
  return swapped;
}
/** 当前面板挂好后，把它的玻璃节点收入缓存（首次冷挂后调用）。覆盖式 set，不累积。 */
function harvestSidebar(target) {
  const panel = document.querySelector(target === 'full' ? '.sidebar-full-panel' : '.sidebar-rail');
  if (!panel) return;
  const cache = sideGlassCache[target];
  [...panel.querySelectorAll('[data-glass-host]')].filter(sideGlassStashable).forEach((h) => {
    cache.set(sideGlassKey(h), h); // 覆盖式：同一 key 只保留当前面板这个节点
  });
}
/** 背景失效（主题/壁纸/布局变）：清缓存，让下次切换重新真机采样，避免旧背景残留。 */
function invalidateSideGlassCache() {
  sideGlassCache.full.clear();
  sideGlassCache.rail.clear();
  if (sideGlassPark) {
    try { sideGlassPark.remove(); } catch (e) {}
    sideGlassPark = null;
  }
}
/** 调度回放：新面板插入后延时几帧，等 Vue 填完按钮，但早于逐帧补挂。 */
function scheduleSideGlassReplay(target) {
  if (sideGlassReplayRaf) return;
  const raf = (window.__eggGate && typeof window.__eggGate.nativeRAF === 'function')
    ? window.__eggGate.nativeRAF : (cb) => requestAnimationFrame(cb);
  let frames = 0;
  const step = () => {
    sideGlassReplayRaf = 0;
    // v4.38.8：标题按钮缓存节点（折叠时已 paused 冻结 82px 末帧）立即回放，不等按钮涨到 78px。
    // 这样窄态显示的是冻结的正确宽态玻璃（按钮 CSS 压窄但 canvas 内容正确），不会定格成竖排文字。
    const swapped = replaySidebar(target);
    frames++;
    // 最多等 4 帧让按钮填全；之后 harvest 首次冷挂结果
    if (swapped === 0 && frames < 4) {
      sideGlassReplayRaf = raf(step);
      return;
    }
    harvestSidebar(target);
    // v4.38.1：收回（rail）时给图3/图4 那批侧栏按钮加引擎原生 GLOW——
    // 不亮→亮→渐暗约 0.5s，与 0.61s 侧栏移动对齐；光效结束后按钮已是正确背景的玻璃。
    if (target === 'rail') {
      try { glowSidebarPanelButtons('rail'); } catch (e) {}
    }
    // v4.38.4：展开（full）回放完成后，给红框三组按钮补一次光效——
    // 点展开瞬间 full 面板尚未插入，捕获阶段那次点不到，这里回放就位后再点；
    // 光效盖住过渡期残留背景，渐暗结束正好是重采后的正确背景。
    if (target === 'full') {
      try { glowFullChromeButtons(); } catch (e) {}
    }
  };
  sideGlassReplayRaf = raf(step);
}
/** v4.38.2：侧栏过渡结束后，对「常用功能标题/加号」强制重采玻璃。
 * 这两个按钮是 Vue 过渡动画的一部分，折叠/展开时位置尺寸都变；过渡期采的玻璃会定格成残留。
 * 过渡结束后（~650ms）按钮到位，此时 dispatch glass-measure 让 GlassLayer 重采正确背景。 */
function scheduleShortcutHeadSettle() {
  if (sideGlassSettleTimer) clearTimeout(sideGlassSettleTimer);
  sideGlassSettleTimer = setTimeout(() => {
    sideGlassSettleTimer = 0;
    if (!active) return;
    sidebarShortcutHeadEls().forEach((el) => {
      if (!el.isConnected || !el.hasAttribute('data-glass-host')) return;
      // 确保玻璃已挂（宽度到位后逐帧补挂可能还没轮到），再强制重采
      if (!glassButtons.has(el)) {
        try { mountShortcutHead(el); } catch (e) {}
      }
      // v4.38.8：过渡结束、按钮已到位——摘掉停放期冻结的 paused，让引擎恢复采样，再重采正确背景。
      if (el.hasAttribute('data-glass-paused') || el.__stashPaused) {
        el.removeAttribute('data-glass-paused');
        el.__stashPaused = false;
      }
      // v4.46.2：回放时保持了锁宽（82px）防窄态重采；过渡结束这里解锁，让宿主 CSS 恢复两态宽度。
      if (el.classList.contains('shortcut-header-toggle') && el.style.width) {
        el.style.width = ''; el.style.minWidth = ''; el.style.height = '';
      }
      try { el.dispatchEvent(new Event('glass-measure', { bubbles: true })); } catch (e) {}
    });
  }, 650);
}
function bindSideGlassCache() {
  if (sideGlassBound) return;
  document.addEventListener('click', onSidebarToggleStash, true);
  sideGlassBound = true;
}
function unbindSideGlassCache() {
  if (!sideGlassBound) return;
  document.removeEventListener('click', onSidebarToggleStash, true);
  sideGlassBound = false;
  if (sideGlassSettleTimer) { clearTimeout(sideGlassSettleTimer); sideGlassSettleTimer = 0; }
  invalidateSideGlassCache();
}

export function activate(ctx) {
  if (active) return;
  pluginCtx = ctx || pluginCtx;
  active = true;

  try { document.documentElement.setAttribute(ROOT_ATTR, ''); } catch (e) {}
  applyMaterialState(materialMode());
  obs = new MutationObserver((muts) => {
    // v4.21.10：宿主「回到顶部」按钮随滚动动态增删 / 页面容器切换时，立即同步我们的常驻玻璃按钮显隐
    // v4.21.11：侧栏折叠/展开时 Vue 会整块重建 .sidebar-rail / .sidebar-full-panel，里面的玻璃按钮与 GlassTabs
    // 全部要重挂。原逻辑只靠 60ms 防抖扫描，且容易被同帧长任务推后（实测新侧栏 ~20ms 进 DOM，玻璃到 ~360ms
    // 才挂上，肉眼就是先露原生图标再变玻璃）。检测到侧栏换面板后当场同步一次，玻璃随侧栏一起出现。
    // 同时跳过 SVG 节点（侧栏重渲染一次会新增几百个 path/g，逐个 querySelector 只是白烧主线程）。
    let touchTop = false;
    let touchSide = false;
    let touchSongSearch = false;
    let touchBar = false;
    let touchLyricPage = false;
    for (let i = 0; i < muts.length; i++) {
      const a = muts[i].addedNodes, r = muts[i].removedNodes;
      for (let pass = 0; pass < 2; pass++) {
        const list = pass ? r : a;
        if (!list) continue;
        for (let j = 0; j < list.length; j++) {
          const n = list[j];
          if (n.nodeType !== 1) continue;
          if (n.namespaceURI && n.namespaceURI !== 'http://www.w3.org/1999/xhtml') continue;
          if (!touchSide && ((n.matches && n.matches('.sidebar-rail, .sidebar-full-panel')) ||
              (n.querySelector && n.querySelector('.sidebar-rail, .sidebar-full-panel')))) touchSide = true;
          if (!touchTop && ((n.matches && (n.matches('button[aria-label="回到顶部"]') || n.matches('.page-scroll-container'))) ||
              (n.querySelector && (n.querySelector('button[aria-label="回到顶部"]') || n.querySelector('.page-scroll-container'))))) touchTop = true;
          if (!touchSongSearch && ((n.matches && n.matches('.song-search-input')) ||
              (n.querySelector && n.querySelector('.song-search-input')))) touchSongSearch = true;
          // v4.81.1：播放栏/歌词底栏宿主或按钮进 DOM（或移除）当帧同步整组玻璃，不等 60ms 防抖
          if (!touchBar && ((n.matches && n.matches('.player-bar-left-actions, .player-bar-action-strip, .player-actions, .lyric-bar, .bar-song-actions, .bar-controls, .bar-right')) ||
              (n.querySelector && n.querySelector('.player-bar-left-actions, .lyric-bar')))) touchBar = true;
          // v4.83.0：歌词页出现当帧先拉起分帧挂载闸（本观察器比歌词页观察器先注册，必须先于 touchBar 同步）
          if (!touchLyricPage && ((n.matches && n.matches('.lyric-page')) ||
              (n.querySelector && n.querySelector('.lyric-page')))) touchLyricPage = true;
        }
      }
      if (touchTop && touchSide && touchSongSearch && touchBar && touchLyricPage) break;
    }
    if (touchLyricPage && active) { try { armLyricGlassStaging(); } catch (e) {} }
    if (touchSongSearch && active && !glassHushedNow()) { try { syncSongSearch(); } catch (e) {} }
    if (touchBar && active && !glassHushedNow()) { try { syncPlayerBarGlass(); } catch (e) {} }
    if (touchTop && active) { try { syncTopFloats(); } catch (e) {} }
    if (touchSide && active && !glassHushedNow()) {
      // v4.38.0：侧栏面板刚被 Vue 重建——先从热缓存回放上一态的玻璃节点（0 延迟、纹理/背景复用）。
      // 回放失败（首次进该态、缓存空）时 scheduleSideGlassReplay 内部会 harvest 冷挂结果供下次回放。
      try {
        const tgt = document.querySelector('.sidebar-full-panel') ? 'full' : (document.querySelector('.sidebar-rail') ? 'rail' : null);
        if (tgt) scheduleSideGlassReplay(tgt);
        // v4.38.2：过渡结束后对快捷头按钮强制重采，避免采到中间态背景定格成残留
        scheduleShortcutHeadSettle();
      } catch (e) {}
      // v4.35.7：侧栏过渡期间（闸门冻结）或正在逐帧补挂时不在这里同步挂玻璃——
      // 实测同步挂 130~260ms 会把宽度过渡起步直接卡住；改为登记延后，过渡结束逐帧补。
      // v4.91.1：两条路都走 beginSidebarDefer(true)——不再在点击同批回调里同步跑 syncThemeControl
      //（实测点击首帧 120~150ms 长任务主来源：同步挂 2 个 GlassTabs + 按钮逐个 flushSync 强制布局）。
      // 热缓存回放（上面已登记 scheduleSideGlassReplay）负责把旧玻璃节点整颗换回；剩余零头由逐帧补挂完成。
      beginSidebarDefer();
    }
    // 侧栏面板刚插入时偶尔还在过渡态（尺寸未落定），保留一次 60ms 后的兜底扫描
    scheduleScan();
    // 只有新增节点才需要重新扫描开关（状态变化由每个开关自己的 MutationObserver 同步）
    for (let i = 0; i < muts.length; i++) {
      if (muts[i].addedNodes && muts[i].addedNodes.length) { scheduleSwitchScan(); scheduleSliderScan(); break; }
    }
  });
  if (document.body) obs.observe(document.body, { childList: true, subtree: true });
  startLyricWatch();
  startLyricBgColorWatch();
  watchThemeForMarquee();
  bindTunnelKeys();
  bindSidebarGlow();
  bindSideGlassCache();
  syncThemeControl();
  scheduleSwitchScan();
  // Warm the band shader once the app is idle (first draw compiles it; without this the first
  // theme switch stalls ~1 s inside the press).
  if (warmTimer) clearTimeout(warmTimer);
  warmTimer = setTimeout(() => {
    warmTimer = 0;
    if (!active) return;
    try { GLSThemeToggle.warm?.(); } catch (e) {}
  }, 2500);
  // v4.33.0：启动后空闲预热歌词页玻璃热缓存（动态背景 / 底栏玻璃卡 / 底栏四组按钮玻璃），
  // 首次打开歌词页也能直接热切换到已就绪的玻璃与动态背景，不再先露白底与彩色胶囊。
  // v4.41.0：启动预热提前到 600ms（win-lyric 在其中排最前≈0ms），冷启动首次打开歌词页右上也能 0 帧 adopt
  scheduleLyricHotWarm(600);
  startMemWatch();
}

export function deactivate() {
  if (!active) return;
  active = false;
  stopMemWatch();
  stopLyricWatch();
  stopLyricBgColorWatch();
  unbindSidebarGlow();
  unbindSideGlassCache();
  if (lyricTopGlowRaf) { lyricTopGlowRaf = 0; } // v4.39.0：歌词页顶部光效 raf 停止（step 内会自清）
  try { cancelLyricReveal(); } catch (e) {} // v4.47.2：停用插件时取消出场闸 rAF
  try { cancelLyricGlassStaging(); } catch (e) {} // v4.83.0：停用插件时停分帧挂载
  try { stopLyricSettleLoop(); } catch (e) {} // v4.47.4：停几何稳定循环
  if (obs) { obs.disconnect(); obs = null; }
  if (themeWatchObs) { themeWatchObs.disconnect(); themeWatchObs = null; }
  if (themeResumeTimer) { clearTimeout(themeResumeTimer); themeResumeTimer = 0; }
  if (marqueeGuardTimer) { clearInterval(marqueeGuardTimer); marqueeGuardTimer = 0; }
  if (scanTimer) { clearTimeout(scanTimer); scanTimer = 0; }
  if (warmTimer) { clearTimeout(warmTimer); warmTimer = 0; }
  if (switchTimer) { clearTimeout(switchTimer); switchTimer = 0; }
  if (sliderTimer) { clearTimeout(sliderTimer); sliderTimer = 0; }
  if (SLIDER_READY) { try { GLSGlassSlider.disposeAll(); } catch (e) {} }
  if (SWITCH_READY) { try { GLSGlassSwitch.disposeAll(); } catch (e) {} }
  clearSearchBox();
  clearSongSearches();
  clearGlassButtons();
  clearPlayerBarGlass(false);
  clearTopFloats();
  clearGlassTabs();
  clearGlassGroups();
  clearPlayerCard();
  clearLyricBarCard();
  clearLyricBackground();
  // v4.33.0：释放热缓存（停放中的底栏按钮组、停放区节点与预热定时器）
  clearLyricWarmTimers();
  Array.from(lyricHotGroups.entries()).forEach(([sig, h]) => { try { h && h.unmount && h.unmount(); } catch (e) {} });
  lyricHotGroups.clear();
  if (lyricParkEl) { try { lyricParkEl.remove(); } catch (e) {} lyricParkEl = null; }
  if (tunnelPrewarmTimer) { clearTimeout(tunnelPrewarmTimer); tunnelPrewarmTimer = 0; }
  tunnelPrewarmToken++;
  tunnelPrewarm = null;
  closeTunnel();
  releaseTunnelPool();
  try {
    const lp = document.querySelector('.lyric-page');
    if (lp) lp.style.removeProperty('--glass-tint');
  } catch (e) {}
  wallpaperTone = { src: '', color: '' };
  if (slot) {
    try { handle && handle.unmount(); } catch (e) {}
    try { slot.remove(); } catch (e) {}
  }
  handle = null; slot = null;
  clearMoreSwitch();
  document.querySelectorAll('[aria-label="深浅色模式"][data-egg-hidden]').forEach((el) => {
    el.style.display = '';
    el.removeAttribute('data-egg-hidden');
  });
  try { document.documentElement.removeAttribute(ROOT_ATTR); } catch (e) {}
  document.querySelectorAll('.egg-material-more, .egg-material-row').forEach((el) => { try { el.remove(); } catch (e) {} });
  try { document.documentElement.removeAttribute('data-egg-material'); } catch (e) {}
  try { delete window.__EGG_MATERIAL_MODE; } catch (e) {}
}

/* ===== v4.31.19 插件内存管家 EggMemGuard：把插件自己占的内存管住、按需归还 =====
 * 实测结论（2026-12-19，队列 19 首，分进程 WS/Private + GPU 显存）：
 *   · 插件自身常驻大头只有一块：歌词页打开时预热的隧道像素池 76MB（19×4MB），关歌词页立即 transfer(0) 归还；
 *     隧道打开时 GPU 数组纹理/合成缓冲约 +190MB 显存，关隧道随 WebGL 上下文释放——都是有界、可归还的缓存。
 *   · 每次开关歌词页 JS 堆 +~3MB 是宿主 EchoMusic 自己的泄漏：把插件整个移出 plugins 目录后对照实测
 *     同样 +2.8~3.7MB/轮，快照里残留的是宿主 span.lyric-yrc-char / Vue vnode；插件侧只多 ~0.2MB/轮，无法替宿主释放。
 *   · 宿主主进程以 --js-flags=--expose-gc 启动 → 渲染进程里有 window.gc()，插件可以主动触发全量 GC
 *     （v4.31.2 注释里“没有 GC 入口”的判断有误，已实测可用；没有该入口时静默跳过）。
 * 本模块只做三件事，全部不改画面：
 *   ① 后台自动归还：窗口隐藏/最小化 ≥45s 且隧道未开 → 释放 76MB 像素池并暂缓预热；回到前台或点封面进隧道时自动重建；
 *   ② 高内存降级：渲染进程 RSS ≥1100MB 且歌词页开着（隧道没开）→ 先放掉像素池，回落到 <950MB 再恢复预热；
 *   ③ 时机化 GC：关隧道 / 关歌词页释放大缓冲后，在空闲里调一次 window.gc() 把不可达垃圾当场回收。
 * 排查入口：window.__eggMemGuard.report()（返回 JSON 字符串）；window.__eggMemGuard.gc() 手动触发一次。 */
const MEM_POLL_MS = 30 * 1000;
const MEM_NOTE_MB = 700;            // 超过在控制台记一条（限频 10 分钟）
const MEM_DEGRADE_MB = 1100;        // 高内存降级阈值
const MEM_RESUME_MB = 950;          // 回落恢复阈值（滞回）
const MEM_HIDE_RELEASE_MS = 45 * 1000;
const MEM_LOG_GAP_MS = 10 * 60 * 1000;

let memTimer = 0;
let memLastNote = 0;
let memBaseRss = 0;
let memPeakRss = 0;
let memHistory = [];
let hiddenPoolTimer = 0;
let gcTimer = 0;
let poolDeferred = false;   // true = 像素池已主动释放、暂缓预热（等回前台 / 点开隧道 / 内存回落）

async function readRendererMb() {
  try {
    const api = pluginCtx && pluginCtx.electron && pluginCtx.electron.diagnostics;
    if (api && typeof api.getMemory === 'function') {
      const m = await api.getMemory();
      const rss = m && m.renderer && m.renderer.residentSetMb;
      if (typeof rss === 'number' && rss > 0) return rss;
    }
  } catch (e) {}
  return 0;
}

function memSummary() {
  let prewarm = '-';
  if (poolDeferred) prewarm = 'deferred';
  else if (tunnelPrewarm) prewarm = tunnelPrewarm.data ? 'ready' : 'building';
  // v4.35.0: 带上玻璃引擎的视图/纹理/快照池计数，便于验证内存是否受控。
  const es = (typeof window !== 'undefined' && window.__eggEngineStats) || {};
  return JSON.stringify({
    rssMb: memHistory.length ? memHistory[memHistory.length - 1].mb : 0,
    baseMb: Math.round(memBaseRss), peakMb: Math.round(memPeakRss),
    lyric: typeof isLyricPageOpen === 'function' ? isLyricPageOpen() : false,
    tunnel: tunnelOpen, hidden: !!document.hidden,
    prewarm: prewarm,
    poolMb: tunnelPoolBuf ? Math.round(tunnelPoolBuf.byteLength / 1048576) : 0,
    deferred: poolDeferred,
    gc: typeof window.gc === 'function',
    glass: { views: es.views || 0, parked: es.parked || 0, painted: es.painted || 0, mirrored: es.mirrored || 0, layerSizes: es.layerSizes || 0, glTextures: es.glTextures || 0 },
  });
}

/** 空闲时触发一次全量 GC（window.gc 由宿主 --expose-gc 提供；缺失则静默跳过）。 */
function runGcSoon(delay) {
  if (gcTimer) return;
  gcTimer = window.setTimeout(() => {
    gcTimer = 0;
    if (!active) return;
    if (typeof window.gc === 'function') { try { window.gc(); } catch (e) {} }
  }, delay == null ? 1200 : delay);
}

function cancelHiddenRelease() {
  if (hiddenPoolTimer) { clearTimeout(hiddenPoolTimer); hiddenPoolTimer = 0; }
}

/** 后台/高内存时释放像素池并暂缓预热。隧道开着时不释放（它的 DataArrayTexture 仍引用池的 backing）。 */
function releasePoolForMemory(reason) {
  if (!active || tunnelOpen) return false;
  if (!tunnelPoolBuf && !tunnelPrewarm) return false;
  releaseTunnelPool();
  poolDeferred = true;
  try { document.documentElement.setAttribute('data-egg-tunnel-prewarm', 'deferred'); } catch (e) {}
  try { console.info('[egg-mem] 释放隧道预热点像素池（' + reason + '）：' + memSummary()); } catch (e) {}
  runGcSoon(600);
  return true;
}

/** 恢复预热（回到前台 / 用户点开隧道 / 内存回落）。 */
function restorePoolForMemory() {
  if (!poolDeferred) return;
  poolDeferred = false;
  try { document.documentElement.removeAttribute('data-egg-tunnel-prewarm'); } catch (e) {}
  // v4.35.0：回前台/内存回落只解除暂缓标记，不主动重建 76MB 池；等 hover/点击封面再按需起跑。
}

function scheduleHiddenRelease(delay) {
  if (hiddenPoolTimer) return;
  if (!isLyricPageOpen() || tunnelOpen) return;
  if (!tunnelPoolBuf && !tunnelPrewarm) return;
  hiddenPoolTimer = window.setTimeout(() => {
    hiddenPoolTimer = 0;
    if (!active || !document.hidden || !isLyricPageOpen() || tunnelOpen) return;
    releasePoolForMemory('hidden ' + Math.round(MEM_HIDE_RELEASE_MS / 1000) + 's');
  }, delay == null ? MEM_HIDE_RELEASE_MS : delay);
}

function onVisibilityForPool() {
  if (!active) return;
  if (document.hidden) {
    scheduleHiddenRelease();
  } else {
    cancelHiddenRelease();
    restorePoolForMemory();
    // 后台期间可能错过了歌词页关闭清理，回前台补一次状态对账
    memTick().catch(() => {});
  }
}

async function memTick() {
  if (!active) return;
  const mb = await readRendererMb();
  const now = Date.now();
  if (mb > 0) {
    if (!memBaseRss) memBaseRss = mb;
    if (mb > memPeakRss) memPeakRss = mb;
    memHistory.push({ t: now, mb: Math.round(mb) });
    if (memHistory.length > 20) memHistory.shift();
    // ② 高内存降级（滞回）
    if (mb >= MEM_DEGRADE_MB) {
      if (!document.hidden && !tunnelOpen && !poolDeferred && isLyricPageOpen()) {
        releasePoolForMemory('rss ' + Math.round(mb) + 'MB');
      }
    } else if (poolDeferred && mb < MEM_RESUME_MB && !document.hidden) {
      restorePoolForMemory();
    }
    // ① 仅记录（限频）
    if (mb >= MEM_NOTE_MB && now - memLastNote > MEM_LOG_GAP_MS) {
      memLastNote = now;
      try { console.warn('[egg-mem] ' + memSummary()); } catch (e) {}
    }
  }
  // 隐藏态兜底：某些最小化/遮挡场景 visibilitychange 不可靠，轮询时补一次判断
  if (document.hidden) scheduleHiddenRelease();
}

function startMemWatch() {
  if (memTimer) return;
  memBaseRss = 0; memPeakRss = 0; memHistory = []; memLastNote = 0;
  document.addEventListener('visibilitychange', onVisibilityForPool);
  try {
    window.__eggMemGuard = {
      report: () => memSummary(),
      gc: () => { runGcSoon(0); return 'scheduled'; },
    };
  } catch (e) {}
  memTick().catch(() => {});
  memTimer = window.setInterval(() => { memTick().catch(() => {}); }, MEM_POLL_MS);
}

function stopMemWatch() {
  if (memTimer) { clearInterval(memTimer); memTimer = 0; }
  cancelHiddenRelease();
  if (gcTimer) { clearTimeout(gcTimer); gcTimer = 0; }
  document.removeEventListener('visibilitychange', onVisibilityForPool);
  try { delete window.__eggMemGuard; } catch (e) { window.__eggMemGuard = undefined; }
  memLastNote = 0; memBaseRss = 0; memPeakRss = 0; memHistory = [];
  poolDeferred = false;
}

/* ===== v4.21.0 歌词页封面 → AlbumCoverTunnel 隧道转场 =====
 * 上游 leibox AlbumCoverTunnel（three.js 封面隧道）原样打包成 GLSAlbumTunnel，
 * 这里只做：点击歌词页封面 → 丝滑转场进入全屏隧道 → 点击封面选中回到歌词页（或 Esc 关闭）。
 * 歌单名单取当前播放队列 .queue-drawer .queue-row img 的封面；把当前歌曲封面放在 active 位。 */
const TUNNEL_READY = typeof GLSAlbumTunnel !== 'undefined' && typeof GLSAlbumTunnel.mountAlbumCoverTunnel === 'function';
let tunnelOpen = false;
let tunnelCtrl = null;
let tunnelHost = null;
let tunnelPrevFocus = null;
let tunnelRowMap = [];

/** 酷狗封面 URL 升到 1024（1080p 清晰度；原队列用 400 会糊）。非酷狗 URL 原样返回。 */
function upgradeCoverUrl(src) {
  if (!src) return src;
  return src.replace(/(imge\.kugou\.com\/stdmusic\/)(\d+)(\/)/, '$11024$3');
}

/** 收集歌单封面：返回 { images, rows }，images[i] 对应 rows[i]（队列行元素）。 */
function collectQueueCovers() {
  const rows = [...document.querySelectorAll('.queue-drawer .queue-row')];
  const seen = new Set();
  const images = [];
  const rowEls = [];
  for (const row of rows) {
    const im = row.querySelector('img');
    if (!im) continue;
    const raw = im.currentSrc || im.src || '';
    if (!raw || raw.indexOf('data:') === 0) continue;
    const key = raw.replace(/(imge\.kugou\.com\/stdmusic\/)\d+(\/)/, '$1$2'); // 去尺寸后去重
    if (seen.has(key)) continue;
    seen.add(key);
    images.push({ src: upgradeCoverUrl(raw), alt: (row.textContent || '').trim().slice(0, 40) || ('封面 ' + (images.length + 1)) });
    rowEls.push(row);
  }
  // 当前歌词页封面放最前，保证 active 指向它。
  // 注意：images 与 rows 必须严格同序（之前用 [...seen].indexOf 得到的是 key 集合顺序，
  // 与 images 顺序可能不同，导致选中后点错队列行）。
  const cur = document.querySelector('.lyric-page .cover-wrapper img');
  const curSrc = cur ? (cur.currentSrc || cur.src || '') : '';
  if (curSrc) {
    const curKey = curSrc.replace(/(imge\.kugou\.com\/stdmusic\/)\d+(\/)/, '$1$2');
    let idx = -1;
    for (let i = 0; i < images.length; i++) {
      const k = images[i].src.replace(/(imge\.kugou\.com\/stdmusic\/)\d+(\/)/, '$1$2');
      if (k === curKey) { idx = i; break; }
    }
    if (idx >= 0) {
      const img = images.splice(idx, 1)[0];
      const row = rowEls.splice(idx, 1)[0];
      images.unshift(img); rowEls.unshift(row);
    } else {
      images.unshift({ src: upgradeCoverUrl(curSrc), alt: '当前播放' });
      rowEls.unshift(null);
    }
  }
  return { images: images.slice(0, 96), rows: rowEls.slice(0, 96) };
}

/* ===== v4.21.2 隧道预热：歌词页打开后空闲时提前把封面解码并抽成 1024 像素层 =====
 * 点封面进隧道时引擎直接复用这份像素（跳过下载/解码/抽像素），首帧从 ~1.5s 降到 ~0.3s。
 * 缓存按封面名单签名失效（换歌单/切歌会重建）。
 * v4.30.0 内存：旧实现每开一次歌词页 new Uint8Array(152MB) + 每张封面 getImageData 再产生
 * 4MB 临时数组（38 首 ≈ 300MB/次），且 JS 堆稳态只有 77MB，V8 不主动 GC 堆外 ArrayBuffer，
 * 于是渲染进程只涨不降。现改为：
 *   ① 全局唯一像素池（按需扩容，反复开关歌词页/换歌只覆盖同一块内存，不重复分配）；
 *   ② 抽像素用临时 WebGL2：2D 画布 drawImage 后 texImage2D + readPixels 直接写进池的子视图，
 *      与 getImageData 逐字节一致（已比对），不再产生 4MB×N 的临时数组垃圾；
 *   ③ 每张解码抽取后立刻 img.src='' 释放位图；构建串行，隧道打开期间不重建。 */
const TUNNEL_TS = 512;   // v4.47.2: 1024→512，像素池/显存 1/4（42 首 168MB→42MB）；必须与隧道引擎 Q 同步
const TUNNEL_CHUNK = TUNNEL_TS * TUNNEL_TS * 4;
let tunnelPoolBuf = null;       // 唯一像素池（最大 96 首）
let tunnelExtractCv = null;     // 复用的 1024 2D 抽取画布
let tunnelPrewarm = null;       // { sig, promise, data: Uint8Array|null }
let tunnelPrewarmTimer = 0;
let tunnelPrewarmToken = 0;
let tunnelBuildChain = Promise.resolve();

function tunnelCoversSig(covers) {
  return covers.length + '|' + covers.map((c) => c.src).join('|');
}

/** 从唯一像素池切出 count 首的视图（长度严格 = count*CHUNK，供引擎校验）；不够才扩容。 */
function tunnelPoolView(count) {
  const need = count * TUNNEL_CHUNK;
  if (!tunnelPoolBuf || tunnelPoolBuf.byteLength < need) {
    // v4.31.17：按实际首数紧凑分配（旧版按 8 首对齐、上限 96 首：18 首队列也要 24×4MB=96MB，
    // 白占 24MB；现在 18 首=72MB、19 首=76MB，不浪费槽位，也不改变像素尺寸/显示效果）。
    tunnelPoolBuf = new ArrayBuffer(need);
  }
  return new Uint8Array(tunnelPoolBuf, 0, need);
}

/* ===== v4.31.12 隧道像素抽取器（WebGL2 缩放 blit → readPixels 直写像素池） =====
 * v4.30.0 的 WebGL 抽取分支从未真正执行：它在 texImage2D 给纹理分配存储之前就检查
 * checkFramebufferStatus，FBO 必然 INCOMPLETE → gl 恒为 null → 每张都退回 getImageData
 * （每首 4MB 临时数组 × 42 首 = ~170MB 垃圾，正是内存只涨不降的来源；且每 16 首的巨块
 * 在进歌词页后 ~1s 集中炸开，实测单次长任务 78～129ms，把玻璃挂载/首帧全压在后面）。
 * 现在：解码后的封面直接上传为纹理 → 画进 1024² FBO（一处缩放，还顺带比 2D drawImage 少一次
 * 中转）→ readPixels 写进池子切片，0 临时大数组；失败才退回 2D getImageData。 */
let tunnelGl = null;
function getTunnelGl() {
  if (tunnelGl && !tunnelGl.lost) return tunnelGl;
  try {
    // 用离屏 HTMLCanvasElement 而不是 OffscreenCanvas：实测本机 OffscreenCanvas.getContext('webgl2')
    // 恒返回 null（OffscreenCanvas 的 webgl1/2d 正常），用它会导致 GL 分支永远走不到。
    const cv = document.createElement('canvas');
    cv.width = TUNNEL_TS; cv.height = TUNNEL_TS;
    const gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    if (!gl) return null;
    const sh = (type, src) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src); gl.compileShader(s);
      return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
    };
    const vs = sh(gl.VERTEX_SHADER, '#version 300 es\nin vec2 p;out vec2 v;void main(){v=p*0.5+0.5;gl_Position=vec4(p,0.,1.);}');
    const fs = sh(gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;in vec2 v;uniform sampler2D t;out vec4 o;void main(){o=texture(t,v);}');
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    gl.useProgram(prog);
    const quad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    const src = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(prog, 't'), 0);
    const rt = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, rt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, TUNNEL_TS, TUNNEL_TS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return null;
    gl.viewport(0, 0, TUNNEL_TS, TUNNEL_TS);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); // 抽取时再绑回，避免其他代码误用
    tunnelGl = { gl, cv, srcTex: src, fbo, lost: false };
    return tunnelGl;
  } catch (e) { return null; }
}
/** 把一张已解码的封面画进 1024² 并读出 RGBA 写入 out。成功返回 true。 */
function tunnelGlExtract(kit, img, out) {
  try {
    const gl = kit.gl;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, kit.srcTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
    if (gl.getError() !== gl.NO_ERROR) return false;
    gl.bindFramebuffer(gl.FRAMEBUFFER, kit.fbo);
    gl.viewport(0, 0, TUNNEL_TS, TUNNEL_TS);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.readPixels(0, 0, TUNNEL_TS, TUNNEL_TS, gl.RGBA, gl.UNSIGNED_BYTE, out);
    const err = gl.getError();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return err === gl.NO_ERROR;
  } catch (e) { return false; }
}
function disposeTunnelGl() {
  const kit = tunnelGl;
  tunnelGl = null;
  if (!kit) return;
  try {
    const gl = kit.gl;
    gl.deleteFramebuffer(kit.fbo);
    gl.deleteTexture(kit.srcTex);
    const ext = gl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
    if (kit.cv) { kit.cv.width = 0; kit.cv.height = 0; }
  } catch (e) {}
}
/** 让出主线程一拍（MessageChannel 不受 setTimeout 嵌套 4ms 钳制）。 */
const tunnelYield = (() => {
  try {
    const mc = new MessageChannel();
    const q = [];
    mc.port1.onmessage = () => { const r = q.shift(); if (r) r(); };
    return () => new Promise((r) => { q.push(r); mc.port2.postMessage(0); });
  } catch (e) { return () => new Promise((r) => setTimeout(r, 0)); }
})();

/* ===== v4.31.13 隧道预热的 Worker 抽取 =====
 * 主线程版（GL 或 2D）每张封面要 19~25ms，而歌词页稳态下引擎帧本身占 30~60ms/帧：
 * 主线程时间片版每张之间必然让出一整帧（实测 22 首 = 2.1s 才预热完），用户在预热完成前点封面
 * 就要面对 ~1~2s 的空白隧道；不分片又会把 80~130ms 长任务砸在入场玻璃上。
 * 现在整段「下载 → createImageBitmap 缩到 1024 → OffscreenCanvas WebGL 抽取 → readPixels 写进
 * 移交过来的缓冲」都在 Blob Worker 里做（主线程 0 计算），每张回来主线程只做一次 ~1ms 的整块拷贝，
 * 然后把同一块 4MB 缓冲移交回 Worker 复用（0 新增大数组垃圾）。
 * Worker 不可用/初始化失败时返回 'fallback'，退回下面的主线程路径（GL → 2D 兜底，按 ≤14ms 时间片）。 */
const TUNNEL_WORKER_SRC = `
var TS = 512, gl = null, tex = null, rt = null, fbo = null, prog = null, quad = null, cv = null, status = null;
var pool = [], waiters = [];
function release(buf) { if (waiters.length) waiters.shift()(buf); else pool.push(buf); }
function take() { return pool.length ? Promise.resolve(pool.shift()) : new Promise(function (r) { waiters.push(r); }); }
function init() {
  try {
    cv = new OffscreenCanvas(TS, TS);
    gl = cv.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false });
    if (!gl) return 'no-gl';
    function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null; }
    var vs = sh(gl.VERTEX_SHADER, 'attribute vec2 p; varying vec2 v; void main(){ v = p*0.5+0.5; gl_Position = vec4(p,0.,1.); }');
    var fs = sh(gl.FRAGMENT_SHADER, 'precision mediump float; varying vec2 v; uniform sampler2D t; void main(){ gl_FragColor = texture2D(t, v); }');
    if (!vs || !fs) return 'shader';
    prog = gl.createProgram(); gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return 'link';
    gl.useProgram(prog);
    quad = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    tex = gl.createTexture(); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(gl.getUniformLocation(prog, 't'), 0);
    rt = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, rt);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, TS, TS, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    fbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, rt, 0);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) return 'fbo';
    gl.viewport(0, 0, TS, TS);
    return 'ok';
  } catch (e) { return 'init'; }
}
self.onmessage = function (e) {
  var m = e.data;
  if (m.k === 'buf') { release(m.buf); return; }
  if (m.k !== 'job') return;
  if (!status) status = init();
  if (status !== 'ok') { self.postMessage({ k: 'fail' }); return; }
  (async function () {
    // 所有封面同时发起下载/取回（与主线程版一致；逐张 await 会把 22 次网络往返串行化，实测多花 2s+）
    var blobs = m.urls.map(function (u) {
      return fetch(u, { mode: 'cors' }).then(function (r) { if (!r.ok) throw new Error('http'); return r.blob(); }).catch(function () { return null; });
    });
    for (var i = 0; i < blobs.length; i++) {
      var buf = await take();
      var blob = null;
      try { blob = await blobs[i]; } catch (err) { blob = null; }
      if (!blob) { self.postMessage({ k: 'skip', i: i, buf: buf }, [buf]); continue; }
      try {
        var bmp = await createImageBitmap(blob, { resizeWidth: TS, resizeHeight: TS, resizeQuality: 'low' });
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
        bmp.close();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        gl.readPixels(0, 0, TS, TS, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(buf));
        if (gl.getError() !== gl.NO_ERROR) throw new Error('gl');
        self.postMessage({ k: 'chunk', i: i, buf: buf }, [buf]);
      } catch (err) {
        self.postMessage({ k: 'skip', i: i, buf: buf }, [buf]);
      }
    }
    self.postMessage({ k: 'done' });
  })();
};
`;
let tunnelWorker = null;      // { w, url }
let tunnelWorkerAbort = null; // 当前 worker 构建任务的取消句柄

function disposeTunnelWorker() {
  const tw = tunnelWorker;
  tunnelWorker = null;
  const abort = tunnelWorkerAbort;
  tunnelWorkerAbort = null;
  if (tw) {
    try { tw.w.terminate(); } catch (e) {}
    try { URL.revokeObjectURL(tw.url); } catch (e) {}
  }
  if (abort) abort();
}

/** Worker 抽取版；返回 {ts,count,data}（成功）/ null（已取消/过期）/ 'fallback'（Worker 不可用，走主线程路径）。 */
function tunnelWorkerBuild(covers, token, data) {
  return new Promise((resolve) => {
    let tw = null;
    try {
      if (typeof Worker !== 'function' || typeof Blob !== 'function' || typeof URL.createObjectURL !== 'function') { resolve('fallback'); return; }
      const url = URL.createObjectURL(new Blob([TUNNEL_WORKER_SRC], { type: 'text/javascript' }));
      tw = { w: new Worker(url), url };
    } catch (e) { resolve('fallback'); return; }
    if (tunnelWorker) disposeTunnelWorker();
    tunnelWorker = tw;
    const { w } = tw;
    const count = covers.length, CHUNK = TUNNEL_CHUNK;
    let finished = false;
    const abort = () => finish(null);
    const finish = (result) => {
      if (finished) return;
      finished = true;
      if (tunnelWorker === tw) tunnelWorker = null;
      if (tunnelWorkerAbort === abort) tunnelWorkerAbort = null;
      try { w.terminate(); } catch (e) {}
      try { URL.revokeObjectURL(tw.url); } catch (e) {}
      resolve(result);
    };
    tunnelWorkerAbort = abort;
    w.onmessage = (e) => {
      if (finished) return;
      const m = e.data;
      if (m.k === 'chunk' || m.k === 'skip') {
        if (m.k === 'chunk') { try { data.set(new Uint8Array(m.buf, 0, CHUNK), m.i * CHUNK); } catch (err) {} }
        try { w.postMessage({ k: 'buf', buf: m.buf }, [m.buf]); } catch (err) {}
      } else if (m.k === 'done') {
        finish(token === tunnelPrewarmToken ? { ts: TUNNEL_TS, count, data } : null);
      } else if (m.k === 'fail') {
        finish('fallback');
      }
    };
    w.onerror = () => finish('fallback');
    for (let i = 0; i < 3; i++) { const b = new ArrayBuffer(CHUNK); w.postMessage({ k: 'buf', buf: b }, [b]); }
    w.postMessage({ k: 'job', urls: covers.map((c) => c.src) });
  });
}

/** 预取全部封面（一次性并行发起下载）+ 逐张解码抽像素写入池视图（优先 Worker，失败退回主线程时间片）。 */
async function buildTunnelPixels(covers, token) {
  const TS = TUNNEL_TS, CHUNK = TUNNEL_CHUNK, count = covers.length;
  const data = tunnelPoolView(count);
  if (!data) return null;
  // v4.31.13：优先 Worker 抽取（主线程 0 计算，预热 ~0.5s 完成）；返回 'fallback' 才走下面的主线程路径
  try {
    const wr = await tunnelWorkerBuild(covers, token, data);
    if (wr !== 'fallback') return wr;
  } catch (e) {}
  // 复用的 2D 抽取画布（只此一块，不再每次新建）
  let cv2 = tunnelExtractCv;
  try {
    if (!cv2) cv2 = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(TS, TS) : document.createElement('canvas');
    if (cv2.width !== TS || cv2.height !== TS) { cv2.width = TS; cv2.height = TS; }
    tunnelExtractCv = cv2;
  } catch (e) { cv2 = document.createElement('canvas'); cv2.width = TS; cv2.height = TS; }
  const g = cv2.getContext('2d', { willReadFrequently: true });
  if (!g) return null;
  const kit = getTunnelGl();
  // 全部封面一次性发起下载/解码（不等待），随后按序 await
  const imgs = covers.map((c) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.src = c.src;
    return img;
  });
  try {
    // v4.31.3：并发 decode 代替逐张 await（42 首：3717ms → 39-160ms）。
    // v4.31.5：放到空闲回调里发起，避免瞬间占满主线程；用户点封面时若还没开始解码，
    // openTunnel 会走自己的同步路径，不会被这里的解码抢走主线程。
    await new Promise((resolve) => {
      const start = () => {
        Promise.all(imgs.map((img) => img.decode().catch(() => {}))).then(resolve, resolve);
      };
      if (typeof requestIdleCallback === 'function') {
        // 最多等 100ms 就必须开始：入场期间主线程没有真正的空闲，等满 300ms 只是白拖预热完成时间
        requestIdleCallback(start, { timeout: 100 });
      } else {
        setTimeout(start, 0);
      }
    });
    if (token !== tunnelPrewarmToken || !active) return null;

    // v4.31.12：按时间片（≤14ms/片）逐张抽取，每片结束就 MessageChannel 让出一拍。
    // 旧实现每 16 张才让一次，单任务 78～129ms，正好砸在歌词页玻璃挂载与首帧上；
    // 现在 GL 路径每张 ~8ms（2 张一片），2D 兜底每张 ~19ms（1 张一片），
    // 任务碎片化后挂载/引擎帧可以插在片与片之间跑，且单片不会成为长任务。
    let sliceStart = performance.now();
    for (let i = 0; i < count; i++) {
      if (token !== tunnelPrewarmToken || !active) return null;
      const img = imgs[i];
      let decoded = true;
      try { if (!img.complete || !img.naturalWidth) decoded = false; } catch (e) { decoded = false; }
      if (decoded) {
        const off = i * CHUNK;
        let done = false;
        if (kit && !kit.lost) {
          done = tunnelGlExtract(kit, img, new Uint8Array(data.buffer, data.byteOffset + off, CHUNK));
          if (!done) kit.lost = true; // 本代 WebGL 不可用，余下走 2D 兜底
        }
        if (!done) {
          g.clearRect(0, 0, TS, TS);
          g.drawImage(img, 0, 0, TS, TS);
          data.set(g.getImageData(0, 0, TS, TS).data, off);
        }
      }
      // 抽完立刻释放解码位图，不等 GC
      try { img.src = ''; } catch (e) {}
      imgs[i] = null;
      if (performance.now() - sliceStart > 14) {
        await tunnelYield();
        sliceStart = performance.now();
      }
    }
  } finally {
    for (let i = 0; i < count; i++) {
      if (imgs[i]) { try { imgs[i].src = ''; } catch (e) {} imgs[i] = null; }
    }
  }
  if (token !== tunnelPrewarmToken || !active) return null;
  return { ts: TS, count, data };
}

/** 启动/复用预热任务。force=true 供 openTunnel 在隧道已打开后立即补齐（平时隧道打开期间不重建）。 */
function startTunnelPrewarm(force) {
  if (!TUNNEL_READY || !active || poolDeferred || !isLyricPageOpen()) return null;
  if (tunnelOpen && !force) return tunnelPrewarm;
  const covers = collectQueueCovers().images;
  if (!covers.length) return null;
  const sig = tunnelCoversSig(covers);
  if (tunnelPrewarm && tunnelPrewarm.sig === sig) return tunnelPrewarm; // 已就绪或进行中
  const token = ++tunnelPrewarmToken;
  const job = { sig, data: null, promise: null };
  try { document.documentElement.setAttribute('data-egg-tunnel-prewarm', 'loading'); } catch (e) {}
  // 串行链：上一轮构建彻底收尾后才写同一块池，避免并发覆盖
  tunnelBuildChain = tunnelBuildChain.catch(() => {}).then(() => {
    if (token !== tunnelPrewarmToken) return null;
    return buildTunnelPixels(covers, token).then((data) => {
      if (token !== tunnelPrewarmToken) return null;
      if (data) { job.data = data; try { document.documentElement.setAttribute('data-egg-tunnel-prewarm', 'ready'); } catch (e) {} }
      else if (tunnelPrewarm === job) tunnelPrewarm = null;
      return data;
    });
  }).catch(() => { if (tunnelPrewarm === job) tunnelPrewarm = null; return null; });
  job.promise = tunnelBuildChain;
  tunnelPrewarm = job;
  return job;
}

/** v4.35.0：隧道像素池改为「按需预热」。旧版进歌词页 120ms 就无条件预热 76MB 大缓冲，
 *  用户只是听歌、根本不进隧道的那 76MB 一直占着渲染缓存，是内存累加的大头。
 *  现在只在鼠标移到封面卡 / 键盘聚焦时起跑（即使用户意图），点击时 openTunnel 会在
 *  没有 job 的情况下立即 startTunnelPrewarm(true) 并把 promise 交给引擎等待，
 *  所以「移上去再点」几乎必然已就绪，直接点也和旧版一样快，视觉与转场完全不变。 */
function scheduleTunnelPrewarm() {
  if (!TUNNEL_READY || !active || poolDeferred) return;
  if (!isLyricPageOpen()) {
    if (tunnelPrewarmTimer) { clearTimeout(tunnelPrewarmTimer); tunnelPrewarmTimer = 0; }
    return;
  }
  // 已就绪 / 进行中 / 已开隧道都不重复起跑。
  if (tunnelPrewarm || tunnelOpen) return;
  startTunnelPrewarm();
}

/** v4.31.4：歌词页一出现就起预热，不等防抖扫描。
 *  用一个只观察 childList 的轻量 observer，命中 .lyric-page 立即 schedule；
 *  同时监听它的移除以便归还像素池。开销极小（只判 nodeName/className，不下钻子树）。 */
let lyricWatchObs = null;
let lyricHostObs = null;
let lyricWatchedHost = null;
let lyricWasOpen = false;
let lyricSuppressState = false;

/** v4.31.14：监听覆盖层宿主的过渡标记。
 *  enter 结束（移除 data-entering）→ 遮罩完全不透明：立即隐藏主播放栏并卸载主栏按钮组；
 *  leave 开始（加上 data-leaving）→ 主页即将随遮罩淡出露出：立即恢复主栏可见并重挂主栏按钮组。 */
function attachLyricHostWatch() {
  const host = lyricOverlayHostEl();
  if (host === lyricWatchedHost) return;
  if (lyricHostObs) { try { lyricHostObs.disconnect(); } catch (e) {} }
  lyricWatchedHost = host;
  if (!host) return;
  if (!lyricHostObs) lyricHostObs = new MutationObserver(() => handleLyricHostAttrs());
  lyricHostObs.observe(host, { attributes: true, attributeFilter: ['data-leaving', 'data-entering', 'data-motion', 'class'] });
  handleLyricHostAttrs();
}

/** v4.32.0：歌词页过渡（进场/退场）结束的那一帧，给歌词页内玻璃宿主和主播放栏玻璃卡补发 glass-measure：
 *  让静态（非 live）组按过渡结束后的最终布局与背景重新测量并重拍页面快照，
 *  不在进出场途中定格成残缺/旧帧（右上窗口控制组等）。 */
function reconcileLyricGlass() {
  if (!active) return;
  const hosts = [];
  document.querySelectorAll('.lyric-page [data-glass-host]').forEach((h) => {
    if (!h.hasAttribute('data-glass-paused')) hosts.push(h);
  });
  const card = document.querySelector('.main-player-panel > .egg-player-card-glass');
  if (card && !card.hasAttribute('data-glass-paused')) hosts.push(card);
  hosts.forEach((h) => { try { h.dispatchEvent(new Event('glass-measure')); } catch (e) {} });
}

/** v4.41.0：监听歌词页静态背景色变化（宿主切歌时改 .lyric-background 的 inline background-color，
 *  颜色从有限几种里选）。左上关闭 + 右上窗口控制是非 live 固定玻璃，换色后不会自己更新，必须补发
 *  glass-measure 才刷新到新色（实测换色后 canvas 卡旧色，measure 后变新色）。只重采这两个宿主，
 *  开销可忽略；bfg 流体背景时它们 backdrop 采类白/类黑固定托底，不受此影响。 */
function pokeLyricTopGlassOnColor() {
  if (!active) return;
  const hosts = [
    document.querySelector('.lyric-page button[aria-label="关闭歌词页"][data-glass-host]'),
    document.querySelector('.lyric-page [aria-label="窗口控制"][data-glass-host]'),
  ];
  hosts.forEach((h) => {
    if (!h || h.hasAttribute('data-glass-paused')) return;
    try { h.dispatchEvent(new Event('glass-measure')); } catch (e) {}
  });
}
function startLyricBgColorWatch() {
  if (lyricBgColorObs) return;
  const attach = () => {
    const bg = document.querySelector('.lyric-background');
    if (!bg || bg === lyricBgColorEl) return;
    lyricBgColorEl = bg;
    if (lyricBgColorObs) lyricBgColorObs.disconnect();
    lyricBgColorObs = new MutationObserver(() => {
      if (!active || !isLyricPageOpen()) return;
      clearTimeout(lyricBgColorTimer);
      // 换色后同帧内补发 measure（rAF 让宿主写完 style 再采），避免采到中间态
      lyricBgColorTimer = setTimeout(() => { lyricBgColorTimer = 0; pokeLyricTopGlassOnColor(); }, 0);
    });
    lyricBgColorObs.observe(bg, { attributes: true, attributeFilter: ['style'] });
  };
  attach();
  // 歌词页背景节点可能被宿主替换，挂在主 observer 的辅助巡检里重绑
  lyricBgColorWatchAttach = attach;
}
let lyricBgColorWatchAttach = null;
function stopLyricBgColorWatch() {
  if (lyricBgColorObs) { lyricBgColorObs.disconnect(); lyricBgColorObs = null; }
  lyricBgColorEl = null;
  lyricBgColorWatchAttach = null;
  if (lyricBgColorTimer) { clearTimeout(lyricBgColorTimer); lyricBgColorTimer = 0; }
}

let lyricBusyPhase = false;
/** v4.35.6：歌词页关闭（遮罩移除）后，给主页非歌词页的玻璃宿主补发 glass-measure。
 *  歌单工具胶囊等静态（非 live）组在退场途中会被引擎重拍，把正在淡出的歌词页背景定进玻璃外侧的
 *  折射采样区（画布右端蓝色残块）；它们回主页后不会自己刷新。遮罩移除后重拍一次即恢复干净主页。 */
function reconcileHomeGlass() {
  if (!active) return;
  const poke = () => {
    if (!active) return;
    document.querySelectorAll('[data-glass-host]').forEach((h) => {
      if (h.closest('.lyric-page') || h.closest('#egg-lyric-hotpark')) return;
      if (h.hasAttribute('data-glass-paused')) return;
      try { h.dispatchEvent(new Event('glass-measure')); } catch (e) {}
    });
  };
  poke();
  requestAnimationFrame(poke);
  setTimeout(poke, 140);
}

/* v4.82.0：删掉 v4.76.0 的“强行 finish 原版切换动画”代码（finishLyricTransitionAnims / lyricKillRaf），
 * 客户端原生歌词页切换动画（封面飞行 + 遮罩淡入淡出 + 内容上滑）恢复。过渡期间改为按阶段暂停/恢复
 * 主页与歌词页的 live 玻璃采样，并用 CSS 隐藏未就绪玻璃，避免黑画布帧和双份逐帧采样。 */
function handleLyricHostAttrs() {
  if (!active) return;
  const host = lyricWatchedHost || lyricOverlayHostEl();
  const busy = !!host && (host.hasAttribute('data-entering') || host.hasAttribute('data-leaving') || host.hasAttribute('data-motion'));
  const ended = lyricBusyPhase && !busy;
  lyricBusyPhase = busy;
  // v4.88.0：退场一开始就打退场光效窗口，主页三组重挂时排队（含本函数/body 观察器同批的挂载）
  if (host && host.hasAttribute('data-leaving')) barGlowLeave = true;
  if (!isLyricPageOpen()) return;
  const suppress = shouldHideMainBar();
  if (suppress !== lyricSuppressState) {
    lyricSuppressState = suppress;
    if (PANEL_READY) {
      try { syncGlassGroups(); } catch (e) {}
      try { syncPlayerCard(); } catch (e) {}
      try { syncPlayerBarGlass(); } catch (e) {}
    }
  }
  try { syncTransitionGlassPause(); } catch (e) {}
  // v4.88.0：入场过渡属性摘除（遮罩不透明）那一批就结算底栏光效，与画面首次完全可见同帧
  try { settleBarGlowEnterIfVisible(); } catch (e) {}
  if (ended) {
    // v4.83.0：玻璃已按原生时序挂载，动画结束只做补测与恢复采样
    try { syncPlayerBarGlass(); } catch (e) {}
    try { syncTransitionGlassPause(); } catch (e) {}
    try { reconcileLyricGlass(); } catch (e) {}
    try { settleBarGlowEnterIfVisible(); } catch (e) {}
  }
}

/** v4.47.2：歌词页遮罩移除后，清掉插件侧所有可能拖住已销毁歌词页 DOM 的引用与观察者。
 *  只做“引用/观察者清理 + 已失联条目卸载”，不碰任何可见节点，挂载/停放/显形的帧时序不变。 */
function releaseLyricCloseRefs() {
  barGlowEnterEl = null;
  barGlowLeave = false;
  // 光效排队项：已脱离文档 / 仍在歌词页或停放区的逐个解除（断开 __eggGlowObs 并移出 pendingBarGlow）
  Array.from(pendingBarGlow).forEach((gh) => {
    try {
      if (!gh || !gh.isConnected || gh.closest('.lyric-page') || gh.closest('#egg-lyric-hotpark')) disarmBarGlassGlow(gh);
    } catch (e) { try { disarmBarGlassGlow(gh); } catch (e2) {} }
  });
  // 按钮玻璃：宿主已随歌词页销毁的立即卸载（不等 60ms 防抖扫描）
  Array.from(glassButtons.entries()).forEach(([el, it]) => {
    let gone = false;
    try { gone = !el.isConnected || !!el.closest('.lyric-page'); } catch (e) { gone = false; }
    if (gone) dropGlassButton(el, it);
  });
  // 播放栏三组：宿主已离文档的条目立即走完整清理（off/ro.disconnect/unmount/remove）
  Array.from(barGlassGroups.keys()).forEach((host) => {
    let gone = false;
    try { gone = !host.isConnected || !!host.closest('.lyric-page'); } catch (e) { gone = false; }
    if (gone) dropBarGlass(host);
  });
  // 玻璃按钮组：宿主已离文档的条目卸载清理
  Array.from(glassGroups.entries()).forEach(([host, it]) => {
    let gone = false;
    try { gone = !host.isConnected; } catch (e) { gone = false; }
    if (gone) {
      try { it && it.handle && it.handle.unmount(); } catch (e) {}
      glassGroups.delete(host);
    }
  });
  // 背景色观察者：断开对已销毁 .lyric-background 的监听（下次歌词页出现时 lyricBgColorWatchAttach 会重绑）
  try {
    if (lyricBgColorObs) { lyricBgColorObs.disconnect(); lyricBgColorObs = null; }
    lyricBgColorEl = null;
    if (lyricBgColorTimer) { clearTimeout(lyricBgColorTimer); lyricBgColorTimer = 0; }
  } catch (e) {}
  // 分帧挂载 / 几何稳定循环 / 顶部光效 rAF 残留
  try { cancelLyricGlassStaging(); } catch (e) {}
  try { stopLyricSettleLoop(); } catch (e) {}
  if (lyricTopGlowRaf) {
    try {
      if (window.__eggGate && typeof window.__eggGate.nativeCancel === 'function') window.__eggGate.nativeCancel(lyricTopGlowRaf);
      else cancelAnimationFrame(lyricTopGlowRaf);
    } catch (e) {}
    lyricTopGlowRaf = 0;
  }
}

function startLyricWatch() {
  if (lyricWatchObs) return;
  const pageHit = (n) => n.nodeType === 1 && ((!!n.classList && n.classList.contains('lyric-page')) ||
    (!!n.querySelector && !!n.querySelector('.lyric-page')));
  const overlayHit = (n) => n.nodeType === 1 && ((!!n.classList && n.classList.contains('lyric-overlay-host')) ||
    (!!n.querySelector && !!n.querySelector('.lyric-overlay-host')));
  lyricWatchObs = new MutationObserver((muts) => {
    let appeared = false, removed = false, popChanged = false;
    for (const m of muts) {
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1) continue;
        if (pageHit(n)) appeared = true;
        // v4.31.7：宿主任何 Reka 弹层挂上 DOM（含背景样式下拉）时补一次注入检查。
        // 原来只靠 syncThemeControl 的 60ms 防抖扫描，下拉点开时常常扫不到，
        // 导致「流体玻璃」选项要么不出现、要么出现在别的下拉里。
        if (n.classList && n.classList.contains('echo-select-options')) popChanged = true;
        else if (n.querySelector && n.querySelector('.echo-select-options')) popChanged = true;
      }
      for (const n of m.removedNodes) {
        if (pageHit(n) || overlayHit(n)) removed = true;
      }
    }
    if (appeared) {
      lyricWasOpen = true;
      // v4.35.0：不再在歌词页出现时无条件预热 76MB 像素池；改由 syncTunnelEntry 给封面卡挂的
      // pointerenter/focus 按需触发（听歌不进隧道就不占内存），点击时 openTunnel 会立即补建。
      // v4.78.0：主播放栏按参考版卸载式，不再需要冻结主栏 live 视图
      try { setTitlebarWindowGroupsPaused(true); } catch (e) {}
      attachLyricHostWatch();
      // v4.75.0：appeared 同批直接挂动态背景 + 全部歌词页玻璃（主页播放栏式），光效同帧点火。
      // v4.47.21：主页播放栏不提前隐藏（保持原节奏），但给面板挂 data-glass-skip——
      // 引擎快照/折射采样会跳过它，歌词页 live 玻璃首帧就采不到主页播放栏，零延迟全出来。
      try {
        document.querySelectorAll('.main-player-panel, .skin-player-panel').forEach((p) => p.setAttribute('data-glass-skip', ''));
      } catch (e) {}
      try { showLyricTopButtonsOnEnter(); } catch (e) {}
      scheduleGroupFill();
      // v4.41.0：歌词页背景节点就位后重绑颜色监听（切歌换色→补发 glass-measure 刷两个非 live 玻璃）
      if (lyricBgColorWatchAttach) { try { lyricBgColorWatchAttach(); } catch (e) {} }
    }
    if (popChanged) { try { syncBackgroundChoice(); } catch (e) {} }
    if (removed && !isLyricPageOpen()) {
      lyricWasOpen = false;
      lyricSuppressState = false;
      lyricBusyPhase = false;
      poolDeferred = false;
      // v4.47.21：关闭歌词页先撤掉主栏的采样跳过标记，让主栏玻璃恢复正常采样
      try { document.querySelectorAll('.main-player-panel[data-glass-skip], .skin-player-panel[data-glass-skip]').forEach((p) => p.removeAttribute('data-glass-skip')); } catch (e) {}
      try { cancelLyricReveal(); } catch (e) {} // v4.47.2：歌词页关闭，取消未完成的出场闸
      try { cancelLyricGlassStaging(); } catch (e) {} // v4.83.0：停在途的分帧挂载
      try { stopLyricSettleLoop(); } catch (e) {} // v4.47.4：停几何稳定循环
      if (lyricHostObs) { try { lyricHostObs.disconnect(); } catch (e) {} lyricHostObs = null; }
      lyricWatchedHost = null;
      if (tunnelPrewarmTimer) { clearTimeout(tunnelPrewarmTimer); tunnelPrewarmTimer = 0; }
      try { releaseTunnelPool(); } catch (e) {}
      try { document.documentElement.removeAttribute('data-egg-tunnel-prewarm'); } catch (e) {}
      // v4.31.19：大缓冲已归还，空闲里补一次全量 GC
      runGcSoon(1200);
      // v4.31.14：遮罩移除的同一批回调立刻处理底栏玻璃并恢复主栏；
      // v4.33.0：先整体挪进停放区保温（动态背景 / 底栏玻璃卡 / 底栏按钮组不卸载），下次打开秒出。
      try { parkLyricHotOnClose(); } catch (e) {}
      try { syncLyricSwitchBars(); } catch (e) {}
      // v4.36.2：主页右上角两组窗口玻璃保留挂载，切回主页直接解冻重测，不再重新 mount
      try { setTitlebarWindowGroupsPaused(false); } catch (e) {}
      // v4.78.0：主播放栏按参考版卸载式，关闭歌词页由 syncLyricSwitchBars 重新挂载，无需解冻
      try { document.querySelectorAll('.main-player-panel[data-glass-skip], .skin-player-panel[data-glass-skip]').forEach((p) => p.removeAttribute('data-glass-skip')); } catch (e) {}
      try {
        document.querySelectorAll('.main-player-panel, .skin-player-panel').forEach((p) => {
          if (p.style.visibility === 'hidden') p.style.visibility = '';
        });
      } catch (e) {}
      // v4.82.0：歌词页移除后恢复主页 live 玻璃（含入场被打断的直接卸载恢复）并按当前状态解除暂停
      try { syncTransitionGlassPause(); } catch (e) {}
      try { syncPlayerCard(); } catch (e) {}
      try { syncPlayerBarGlass(); } catch (e) {}
      // v4.88.0：歌词页遮罩彻底移除（主页真正露出）这一批，结算退场时排队的主页三组光效
      barGlowLeave = false;
      try { flushBarGlassGlow(false); } catch (e) {}
      // v4.35.6：遮罩消失后重拍主页静态玻璃（歌单工具胶囊等），清掉退场途中定格的歌词页残留
      try { reconcileHomeGlass(); } catch (e) {}
      // v4.47.2：清掉拖住已销毁歌词页 DOM 的引用/观察者（只清引用，不改任何挂载/显形时序）
      try { releaseLyricCloseRefs(); } catch (e) {}
    }
  });
  if (document.body) lyricWatchObs.observe(document.body, { childList: true, subtree: true });
  attachLyricHostWatch();
}

function stopLyricWatch() {
  if (lyricWatchObs) { lyricWatchObs.disconnect(); lyricWatchObs = null; }
  if (lyricHostObs) { lyricHostObs.disconnect(); lyricHostObs = null; }
  lyricWatchedHost = null;
  lyricWasOpen = false;
  lyricSuppressState = false;
  lyricBusyPhase = false;
  barGlowEnterEl = null;
  barGlowLeave = false;
  try { cancelLyricGlassStaging(); } catch (e) {}
}

/** 释放像素池与抽取画布：用 ArrayBuffer.transfer(0) 立即剥离 backing store（不等 GC），
 *  再置空引用。歌词页关闭 / 插件停用时调用；下次打开歌词页按需重新分配。 */
function releaseTunnelPool() {
  tunnelPrewarmToken++;
  tunnelPrewarm = null;
  if (tunnelPoolBuf) {
    try { tunnelPoolBuf.transfer(0); } catch (e) {}
    tunnelPoolBuf = null;
  }
  tunnelBuildChain = Promise.resolve();
  if (tunnelExtractCv) {
    try { tunnelExtractCv.width = 0; tunnelExtractCv.height = 0; } catch (e) {}
    tunnelExtractCv = null;
  }
  disposeTunnelGl();
  disposeTunnelWorker();
}

/** 隧道选中某张封面 → 播放队列里对应的歌（点该行 .queue-play）。 */
function playQueueRowForTunnel(index) {
  const rows = tunnelRowMap && tunnelRowMap[index];
  if (!rows) return;
  try {
    const btn = rows.querySelector('.queue-play') || rows.querySelector('button');
    if (btn) btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    else rows.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  } catch (e) {}
}

/* ===== v4.28.0 隧道 → 铺满当前 EchoMusic 窗口（不动窗口全屏 / 不占桌面） =====
 * ① 上游亮色主题 #stage 内缩 94% + 20px 圆角（四周露底，看着不像满窗）→ 覆写掉；
 * ② #stage 固定 16:9，窗口比例不同会留黑边 → 按 cover 等比放大到盖满窗口，
 *    超出部分由 .aw-scene{overflow:hidden} 裁掉（不变形、无黑边）。 */
const TUNNEL_ASPECT = 16 / 9;
let tunnelStageHost = null;

function tunnelFitStage() {
  const el = tunnelStageHost;
  if (!el) return;
  const W = el.clientWidth, H = el.clientHeight;
  if (!W || !H) return;
  let w, h;
  if (W / H > TUNNEL_ASPECT) { w = W; h = W / TUNNEL_ASPECT; }
  else { h = H; w = H * TUNNEL_ASPECT; }
  el.style.setProperty('--egg-stage-w', w.toFixed(2) + 'px');
  el.style.setProperty('--egg-stage-h', h.toFixed(2) + 'px');
}

/* v4.31.18：隧道是整窗不透明 WebGL 层，打开期间把底下（歌词页）仍在逐帧采样的玻璃视图暂停，
 * 关闭时按原样解冻重绘。实测本机 GTX 1650 Ti：暂停前隧道 ~37fps，暂停后 ~52fps（玻璃引擎每 33ms
 * 的 live 采样与隧道抢 GPU/主线程）。只动原本未暂停的宿主，主播放栏暂停态由 syncPlayerCard 自己管。 */
let tunnelPausedGlass = [];
function pauseGlassForTunnel() {
  tunnelPausedGlass = [];
  document.querySelectorAll('.egg-player-card-glass, [data-egg-gbg]').forEach((h) => {
    if (h.hasAttribute('data-glass-paused')) return;
    // v4.33.0：停放区里的热缓存组件本来就暂停着，不要在关隧道时顺带解冻
    if (h.closest && h.closest('#egg-lyric-hotpark')) return;
    h.setAttribute('data-glass-paused', '');
    tunnelPausedGlass.push(h);
  });
}
function resumeGlassForTunnel() {
  for (const h of tunnelPausedGlass) { try { h.removeAttribute('data-glass-paused'); } catch (e) {} }
  tunnelPausedGlass = [];
}

function closeTunnel() {
  if (!tunnelOpen) return;
  tunnelOpen = false;
  try { tunnelCtrl && tunnelCtrl.destroy(); } catch (e) {}
  try { tunnelHost && tunnelHost.remove(); } catch (e) {}
  try { resumeGlassForTunnel(); } catch (e) {}
  tunnelCtrl = null; tunnelHost = null;
  document.documentElement.removeAttribute('data-egg-tunnel');
  if (tunnelStageHost) {
    try { window.removeEventListener('resize', tunnelFitStage); } catch (e) {}
    tunnelStageHost = null;
  }
  try { tunnelPrevFocus && tunnelPrevFocus.focus && tunnelPrevFocus.focus({ preventScroll: true }); } catch (e) {}
  // v4.35.0：关隧道后不再无条件预热（用户可能就此不进隧道）；下次 hover/点击封面按需起跑。
  tunnelPrevFocus = null;
  // v4.31.19：WebGL 上下文/纹理缓冲已销毁，空闲里补一次全量 GC；后台关隧道则超时后一并归还像素池
  runGcSoon(1200);
  if (document.hidden) scheduleHiddenRelease(3000);
}

function openTunnel() {
  if (!TUNNEL_READY || tunnelOpen) return;
  const picked = collectQueueCovers();
  const covers = picked.images;
  if (!covers.length) return;
  tunnelRowMap = picked.rows;
  tunnelOpen = true;
  tunnelPrevFocus = document.activeElement;
  const host = document.createElement('div');
  host.className = 'egg-tunnel-layer';
  host.setAttribute('role', 'dialog');
  host.setAttribute('aria-modal', 'true');
  host.setAttribute('aria-label', '专辑封面隧道');
  document.body.appendChild(host);
  tunnelHost = host;
  document.documentElement.setAttribute('data-egg-tunnel', '');
  try { pauseGlassForTunnel(); } catch (e) {}
  const reduced = false;
  // 预热像素：名单签名一致时把已就绪的 data 或进行中的 promise 交给引擎（引擎直接复用，不再重复下载/解码）
  // v4.30.0：未预热（点得太快 / 刚换歌单）也立即在像素池里起构建，把 promise 交给引擎等待，
  // 避免引擎走自己的 buildArray 新分配 152MB + getImageData 临时垃圾
  let prebuilt = null;
  try {
    // v4.31.19：用户主动点开隧道 → 解除后台/高内存的暂缓标记，立即（重新）构建像素池
    if (poolDeferred) restorePoolForMemory();
    const sig = tunnelCoversSig(covers);
    let job = (tunnelPrewarm && tunnelPrewarm.sig === sig) ? tunnelPrewarm : null;
    if (!job) job = startTunnelPrewarm(true);
    if (job) prebuilt = job.data || job.promise;
  } catch (e) {}
  try {
    const ctrl = GLSAlbumTunnel.mountAlbumCoverTunnel(host, {
      images: covers,
      active: 0,
      autoTravel: false,
      // v4.31.18：EchoMusic 不在 <html> 上挂 .dark（界面始终是深色），旧判断恒为 false → 隧道一直按
      // light 主题运行：引擎在 light 主题下把像素比钳到 1（本机 DPR 1.25，1312×738 画布被系统放大 1.25 倍
      // → 画面发虚 + 边缘阶梯锯齿）并把帧率上限压到 30fps。改为只认显式 .light，其余按深色主题。
      theme: document.documentElement.classList.contains('light') ? 'light' : 'dark',
      reducedMotion: reduced,
      height: window.innerHeight,
      prebuilt,
      onSelect: (index) => {
        // 选中某张封面 → 播放队列里对应的歌，再关闭隧道
        playQueueRowForTunnel(index);
        closeTunnel();
      },
    });
    tunnelCtrl = ctrl;
    // v4.28.0：窗口铺满（cover）——去掉亮色主题 94% 内缩 + 20px 圆角；
    // stage 按窗口等比盖满、超出部分由 .aw-scene{overflow:hidden} 裁掉（不变形、无黑边）。
    try {
      const surface = host.querySelector('[data-motion-surface]');
      const sr = (ctrl && ctrl.root) || (surface && surface.shadowRoot);
      if (sr) {
        const st = document.createElement('style');
        st.setAttribute('data-egg-tunnel-fit', '');
        // v4.31.18：深色主题下上游 #hint 会显示 9 秒（light 主题 CSS 本来隐藏它）；为保持现外观不变继续隐藏
        st.textContent = '.aw-scene[data-theme] #stage{width:var(--egg-stage-w,100%)!important;height:var(--egg-stage-h,100%)!important;max-width:none!important;max-height:none!important;aspect-ratio:auto!important;inset:auto!important;left:50%!important;top:50%!important;margin:0!important;transform:translate(-50%,-50%)!important;border-radius:0!important;box-shadow:none!important}.aw-scene #hint{display:none!important}';
        sr.appendChild(st);
        tunnelStageHost = surface || host;
        tunnelFitStage();
        window.addEventListener('resize', tunnelFitStage);
        try { window.dispatchEvent(new Event('resize')); } catch (e) {}
      }
    } catch (e) {}
  } catch (e) {
    closeTunnel();
  }
}

/* 封面点击/键盘入口（只在歌词页内） */
function syncTunnelEntry() {
  if (!active) return;
  if (!isLyricPageOpen()) {
    if (tunnelOpen) closeTunnel();
    // 歌词页关闭：立即归还像素池 backing store（transfer(0)），下次打开再按需分配
    if (tunnelPrewarmTimer) { clearTimeout(tunnelPrewarmTimer); tunnelPrewarmTimer = 0; }
    poolDeferred = false;
    releaseTunnelPool();
    try { document.documentElement.removeAttribute('data-egg-tunnel-prewarm'); } catch (e) {}
    return;
  }
  const wrap = document.querySelector('.lyric-page .cover-wrapper');
  if (!wrap) return;
  if (wrap.dataset.eggTunnelEntry === '1') return;
  wrap.dataset.eggTunnelEntry = '1';
  wrap.setAttribute('role', 'button');
  wrap.setAttribute('tabindex', '0');
  wrap.setAttribute('aria-label', '打开专辑封面隧道');
  // v4.35.0：hover / 键盘聚焦封面才预热 76MB 像素池（听歌不进隧道就不占内存）。
  const warmOnIntent = () => { if (!tunnelOpen) scheduleTunnelPrewarm(); };
  wrap.addEventListener('pointerenter', warmOnIntent, { passive: true });
  wrap.addEventListener('focus', warmOnIntent);
  wrap.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    openTunnel();
  });
  wrap.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openTunnel(); }
  });
}

/* Esc 关闭隧道（引擎内部不处理 Escape） */
function bindTunnelKeys() {
  if (bindTunnelKeys.done) return;
  bindTunnelKeys.done = true;
  window.addEventListener('keydown', (e) => {
    if (!tunnelOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); closeTunnel(); }
  }, true);
}
