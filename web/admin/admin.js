const statusEl = document.getElementById('status');
const form = document.getElementById('settingsForm');
const motionForm = document.getElementById('motionForm');
const obsForm = document.getElementById('obsForm');
const copyList = document.getElementById('copyList');
const overlayLink = document.getElementById('overlayLink');
const previewFrame = document.getElementById('previewFrame');
const copyOverlayBtn = document.getElementById('copyOverlayBtn');
const obsSceneSelect = document.getElementById('obsSceneSelect');
const obsStatusText = document.getElementById('obsStatusText');
const rankDivision = document.getElementById('rankDivision');
const rankLevel = document.getElementById('rankLevel');
const rankTopInput = document.getElementById('rankTopInput');
const rankLabel = document.getElementById('rankLabel');
const fontSelect = document.getElementById('fontSelect');
const bgDropzone = document.getElementById('bgDropzone');
const bgFileInput = document.getElementById('bgFileInput');
const bgPreviewImg = document.getElementById('bgPreviewImg');
const bgDropHint = document.getElementById('bgDropHint');
const skinsGrid = document.getElementById('skinsGrid');
const customSkinsGrid = document.getElementById('customSkinsGrid');
const customSkinsEmpty = document.getElementById('customSkinsEmpty');
const customSkinName = document.getElementById('customSkinName');

let overlayUrl = `${location.origin}/overlay/`;
let previewReady = false;
let previewTimer = null;
let selectedSkinId = 'default';
let customSkins = [];
let uiLang = 'ru';
let uiTheme = 'dark';
let currentGame = 'overwatch';
let lastSnap = null;
let statusI18n = null; // { key, vars, ok }
let obsStatusI18n = null; // { key, vars, ok }
let latestUpdateInfo = null;
let updateRun = null;

const OW_DIVISIONS = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Emerald', 'Diamond', 'Master', 'Grandmaster', 'Champion'];
const APEX_DIVISIONS = ['Rookie', 'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Master'];
const OW_TIER_SLOTS = OW_DIVISIONS.length * 5; // 45
const OW_RANK_MAX = OW_TIER_SLOTS + 500 - 1; // 544
const APEX_ROMAN = { 4: 'IV', 3: 'III', 2: 'II', 1: 'I' };
const obsFields = ['obsHost', 'obsPort', 'obsPassword', 'obsSourceName', 'obsScene'];

function t(key, vars) {
  return window.AdminI18n?.t?.(key, vars) ?? key;
}

function syncLangSeg() {
  document.querySelectorAll('#langSeg [data-lang]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.lang === uiLang);
  });
  const sel = document.getElementById('uiLangSelect');
  if (sel) sel.value = uiLang;
}

function syncThemeSeg() {
  document.querySelectorAll('#themeSeg [data-theme-set]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themeSet === uiTheme);
  });
}

function applyUiTheme(theme, { persist = false } = {}) {
  uiTheme = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', uiTheme);
  syncThemeSeg();
  if (persist) {
    saveAllSettings().catch(() => {});
  }
}

function applyUiLang(lang, { persist = false } = {}) {
  uiLang = lang === 'en' ? 'en' : 'ru';
  window.AdminI18n?.applyI18n?.(uiLang);
  syncLangSeg();
  // Dynamic status texts should not be wiped by static i18n pass
  if (bgDropHint && !form?.bgImage?.value) bgDropHint.textContent = t('look.bgFormats');
  renderCopyLinks({ baseUrl: (overlayUrl || '').replace(/\/overlay\/?$/, '') || location.origin });
  renderSkins();
  renderCustomSkins();
  populateFonts();
  renderCustomFonts();
  renderAutoStatus(lastAuto);
  // The scene layouts write their words in the interface language.
  window.AdminSceneThemes?.relabel();
  if (typeof pushPreviewSettings === 'function' && lastSnap) pushPreviewSettings();
  if (persist) {
    saveAllSettings().catch(() => {});
  }
}

function setStatus(text, ok = false) {
  statusI18n = null;
  statusEl.textContent = text;
  statusEl.classList.toggle('ok', ok);
}

function setStatusKey(key, ok = false, vars) {
  statusI18n = { key, vars: vars || null, ok: !!ok };
  statusEl.textContent = t(key, vars);
  statusEl.classList.toggle('ok', !!ok);
}

function setObsStatus(text, ok = false) {
  obsStatusI18n = null;
  obsStatusText.textContent = text;
  obsStatusText.style.color = ok ? '#7ddea0' : '';
}

function setObsStatusKey(key, ok = false, vars) {
  obsStatusI18n = { key, vars: vars || null, ok: !!ok };
  obsStatusText.textContent = t(key, vars);
  obsStatusText.style.color = ok ? '#7ddea0' : '';
}

function refreshLocalizedDynamicUI() {
  if (latestUpdateInfo?.available && latestUpdateInfo?.latest) renderUpdateBanner(latestUpdateInfo);
  renderUpdateRun();
  if (statusI18n?.key) {
    statusEl.textContent = t(statusI18n.key, statusI18n.vars || undefined);
    statusEl.classList.toggle('ok', !!statusI18n.ok);
  } else if (/^Connecting|^Подключ/i.test(String(statusEl.textContent || '').trim())) {
    setStatusKey('status.connecting');
  }
  if (obsStatusI18n?.key) {
    obsStatusText.textContent = t(obsStatusI18n.key, obsStatusI18n.vars || undefined);
    obsStatusText.style.color = obsStatusI18n.ok ? '#7ddea0' : '';
  } else if (!obsStatusText.textContent || /не подключено|not connected/i.test(obsStatusText.textContent)) {
    setObsStatusKey('main.obsOffline');
  }
  // Re-label scene dropdown chrome (placeholder / live suffix) without a network round-trip.
  const first = obsSceneSelect?.options?.[0];
  if (first && !first.value) {
    const hasScenes = (obsSceneSelect.options.length > 1);
    first.textContent = hasScenes ? t('main.obsPickScene') : t('main.obsNoScenes');
  }
  if (obsSceneSelect) {
    const live = t('main.obsLive');
    for (const opt of obsSceneSelect.options) {
      if (!opt.value) continue;
      const base = opt.value;
      const onAir = opt.textContent.includes('(сейчас в эфире)') || opt.textContent.includes('(program)') || opt.textContent.endsWith(` ${live}`);
      opt.textContent = onAir ? `${base} ${live}` : base;
    }
  }
  if (typeof renderAutoStatus === 'function') renderAutoStatus(lastAuto);
}

function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}

function hexToRgb(hex) {
  const h = String(hex || '').replace('#', '');
  if (h.length !== 6) return { r: 0, g: 0, b: 0 };
  return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
}

function rgbToHex(r, g, b) {
  const to = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

function parseCssColor(value) {
  const v = String(value || '').trim();
  const rgba = v.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([0-9.]+))?\s*\)$/i);
  if (rgba) {
    return { hex: rgbToHex(+rgba[1], +rgba[2], +rgba[3]), alpha: rgba[4] !== undefined ? Math.round(parseFloat(rgba[4]) * 100) : 100 };
  }
  if (v.startsWith('#') && v.length === 7) return { hex: v, alpha: 100 };
  return { hex: '#000000', alpha: 70 };
}

function buildBgColor() {
  const { r, g, b } = hexToRgb(form.bgColorPicker.value);
  const a = (Number(form.bgAlpha.value) || 0) / 100;
  return `rgba(${r},${g},${b},${a})`;
}

function populateFonts() {
  const current = fontSelect.value;
  fontSelect.innerHTML = '';
  for (const f of window.WIDGET_FONTS || []) {
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.textContent = f.label + (f.google ? ' (Google)' : f.custom ? ` (${t('look.fontMine')})` : '');
    opt.style.fontFamily = f.id;
    fontSelect.appendChild(opt);
  }
  if (current) {
    if (![...fontSelect.options].some((o) => o.value === current)) {
      const opt = document.createElement('option');
      opt.value = current;
      opt.textContent = current;
      fontSelect.appendChild(opt);
    }
    fontSelect.value = current;
  }
}

function renderCustomFonts() {
  const list = document.getElementById('customFontList');
  list.innerHTML = '';
  for (const f of (window.WIDGET_FONTS || []).filter((x) => x.custom)) {
    const chip = document.createElement('span');
    chip.className = 'font-chip';
    chip.style.fontFamily = f.id;
    chip.textContent = f.label;
    const del = document.createElement('button');
    del.type = 'button';
    del.dataset.fontFile = f.file;
    del.title = t('look.fontDelete');
    del.textContent = '×';
    chip.appendChild(del);
    list.appendChild(chip);
  }
}

async function reloadCustomFonts() {
  await window.refreshCustomFonts?.();
  populateFonts();
  renderCustomFonts();
}

async function uploadFontFiles(files) {
  let last = null;
  for (const file of files) {
    const body = new FormData();
    body.append('file', file);
    const data = await api('/api/fonts', { method: 'POST', body });
    last = data.font;
  }
  await reloadCustomFonts();
  if (!last) return;
  // Pick the new font right away; the change event drives preview and autosave to OBS.
  fontSelect.value = window.customFontId(last.family);
  fontSelect.dispatchEvent(new Event('change', { bubbles: true }));
  setStatusKey('msg.fontUp', true, { name: last.family });
}

async function deleteFontFile(file) {
  const item = (window.WIDGET_FONTS || []).find((f) => f.custom && f.file === file);
  if (!item || !window.confirm(t('look.fontDeleteConfirm', { name: item.label }))) return;
  await api('/api/fonts?file=' + encodeURIComponent(file), { method: 'DELETE' });
  const wasSelected = fontSelect.value === item.id;
  await reloadCustomFonts();
  if (wasSelected) {
    fontSelect.value = 'Arial, sans-serif';
    fontSelect.dispatchEvent(new Event('change', { bubbles: true }));
  }
  setStatusKey('msg.fontDeleted', true, { name: item.label });
}

// Neon glow sliders (percent; 100 is the default, keep in step with internal/store DefaultNeonGlow).
const NEON_GLOWS = ['neonGlow', 'neonTextGlow'];
function syncNeonGlowLabels() {
  NEON_GLOWS.forEach((name) => {
    const out = document.getElementById(`${name}Value`);
    if (out && form[name]) out.textContent = `${form[name].value}%`;
  });
}
NEON_GLOWS.forEach((name) => form[name]?.addEventListener('input', syncNeonGlowLabels));
// Neon layout colours out of the box (keep in step with internal/store DefaultNeon*).
const NEON_DEFAULTS = { neonColor: '#3ff0e6', neonTextColor: '#f3ecff', neonWaveColor: '#ff4fd8' };
document.getElementById('neonColorsReset')?.addEventListener('click', () => {
  Object.entries(NEON_DEFAULTS).forEach(([name, value]) => { if (form[name]) form[name].value = value; });
  NEON_GLOWS.forEach((name) => { if (form[name]) form[name].value = '100'; });
  syncNeonGlowLabels();
  syncColorSwatches();
  form.dispatchEvent(new Event('change', { bubbles: true }));
});

function syncColorSwatches() {
  const bg = buildBgColor();
  form.bgColor.value = bg;
  const bgSwatch = document.getElementById('bgSwatch');
  bgSwatch.style.background = bg;
  bgSwatch.style.color = '#fff';
  document.getElementById('winsSwatch').style.color = form.winsColor.value;
  document.getElementById('lossesSwatch').style.color = form.lossesColor.value;
  document.getElementById('rankSwatch').style.color = form.rankTextColor.value;
  const iconSwatch = document.getElementById('iconSwatch');
  if (iconSwatch && form.iconColor) iconSwatch.style.color = form.iconColor.value;
  [['neonSwatch', 'neonColor'], ['neonTextSwatch', 'neonTextColor'], ['neonWaveSwatch', 'neonWaveColor']].forEach(([id, name]) => {
    const el = document.getElementById(id);
    if (el && form[name]) el.style.color = form[name].value;
  });
  if (form.separatorColor) form.separatorColor.value = buildSeparatorColor();
}

function buildSeparatorColor() {
  if (!form.separatorColorPicker) return form.separatorColor?.value || 'rgba(255,255,255,0.55)';
  const { r, g, b } = hexToRgb(form.separatorColorPicker.value);
  const a = clamp(Number(form.separatorAlpha?.value ?? 55) / 100, 0.05, 1);
  return `rgba(${r},${g},${b},${a})`;
}

function fillSeparatorColor(value) {
  if (!form.separatorColorPicker) return;
  const parsed = parseCssColor(value || 'rgba(255,255,255,0.55)');
  form.separatorColorPicker.value = parsed.hex;
  if (form.separatorAlpha) form.separatorAlpha.value = String(parsed.alpha);
  form.separatorColor.value = value || buildSeparatorColor();
}

function isApex() {
  return currentGame === 'apex';
}

function rankIndexFromParts(division, level, top) {
  if (isApex()) {
    if (division === 'Predator') return 28 + (750 - clamp(Number(top) || 750, 1, 750));
    const di = APEX_DIVISIONS.indexOf(division);
    const lvl = clamp(Number(level) || 4, 1, 4);
    return di < 0 ? 0 : di * 4 + (4 - lvl);
  }
  if (division === 'Top') return OW_TIER_SLOTS + (500 - clamp(Number(top) || 500, 1, 500));
  const di = OW_DIVISIONS.indexOf(division);
  const lvl = clamp(Number(level) || 5, 1, 5);
  return di < 0 ? 0 : di * 5 + (5 - lvl);
}

function partsFromRankIndex(index) {
  if (isApex()) {
    const i = clamp(Number(index) || 0, 0, 777);
    if (i >= 28) return { division: 'Predator', level: 4, top: 750 - (i - 28) };
    return { division: APEX_DIVISIONS[Math.floor(i / 4)] || 'Rookie', level: 4 - (i % 4), top: 750 };
  }
  const i = clamp(Number(index) || 0, 0, OW_RANK_MAX);
  if (i >= OW_TIER_SLOTS) return { division: 'Top', level: 5, top: 500 - (i - OW_TIER_SLOTS) };
  return { division: OW_DIVISIONS[Math.floor(i / 5)] || 'Bronze', level: 5 - (i % 5), top: 500 };
}

function formatRankLabel(index) {
  const p = partsFromRankIndex(index);
  if (isApex()) {
    if (p.division === 'Predator') return `#${p.top}`;
    return `${p.division} ${APEX_ROMAN[p.level] || p.level}`;
  }
  return p.division === 'Top' ? `#${p.top}` : `${p.division} ${p.level}`;
}

function rebuildRankDivisionOptions() {
  if (!rankDivision) return;
  const prev = rankDivision.value;
  rankDivision.innerHTML = '';
  const list = isApex()
    ? [...APEX_DIVISIONS, 'Predator']
    : [...OW_DIVISIONS, 'Top'];
  for (const name of list) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name === 'Top' ? 'Top 500' : (name === 'Predator' ? 'Apex Predator' : name);
    rankDivision.appendChild(opt);
  }
  if ([...rankDivision.options].some((o) => o.value === prev)) {
    rankDivision.value = prev;
  }
  rebuildRankLevelOptions();
}

function rebuildRankLevelOptions() {
  if (!rankLevel) return;
  const prev = rankLevel.value;
  rankLevel.innerHTML = '';
  if (isApex()) {
    for (const lvl of [4, 3, 2, 1]) {
      const opt = document.createElement('option');
      opt.value = String(lvl);
      opt.textContent = APEX_ROMAN[lvl];
      rankLevel.appendChild(opt);
    }
  } else {
    for (const lvl of [5, 4, 3, 2, 1]) {
      const opt = document.createElement('option');
      opt.value = String(lvl);
      opt.textContent = String(lvl);
      rankLevel.appendChild(opt);
    }
  }
  if ([...rankLevel.options].some((o) => o.value === prev)) {
    rankLevel.value = prev;
  } else {
    rankLevel.value = isApex() ? '4' : '5';
  }
}

function updateRankControlsVisibility() {
  const topLike = isApex() ? rankDivision.value === 'Predator' : rankDivision.value === 'Top';
  rankLevel.hidden = topLike;
  rankTopInput.hidden = !topLike;
  if (rankTopInput) {
    rankTopInput.max = isApex() ? '750' : '500';
    rankTopInput.min = '1';
  }
}

function fillRankControls(index) {
  rebuildRankDivisionOptions();
  const p = partsFromRankIndex(index);
  rankDivision.value = p.division;
  rankLevel.value = String(p.level);
  rankTopInput.value = String(p.top);
  rankLabel.textContent = formatRankLabel(index);
  document.getElementById('rankSwatch').textContent = formatRankLabel(index);
  updateRankControlsVisibility();
}

function setBgPreview(url) {
  form.bgImage.value = url || '';
  if (url) {
    bgPreviewImg.src = url;
    bgPreviewImg.hidden = false;
    bgDropHint.textContent = url;
  } else {
    bgPreviewImg.removeAttribute('src');
    bgPreviewImg.hidden = true;
    bgDropHint.textContent = t('look.bgFormats');
  }
}

function fillMotion(settings) {
  motionForm.fillLimit.value = settings.fillLimit ?? 10;
  motionForm.fillDurationMs.value = settings.fillDurationMs ?? 650;
  motionForm.emptyDurationMs.value = settings.emptyDurationMs ?? 1600;
  motionForm.numberAnimMs.value = settings.numberAnimMs ?? 500;
  motionForm.emptyEffect.value = settings.emptyEffect || 'drain';
  if (motionForm.fillStyle) motionForm.fillStyle.value = settings.fillStyle || 'liquid';
  if (motionForm.rankFx) {
    const fx = settings.rankFx || 'classic';
    if (fx && ![...motionForm.rankFx.options].some((o) => o.value === fx)) {
      const opt = document.createElement('option');
      opt.value = fx;
      opt.textContent = fx;
      motionForm.rankFx.appendChild(opt);
    }
    motionForm.rankFx.value = fx;
  }
  motionForm.vesselWave.checked = settings.vesselWave !== false;
  motionForm.idlePulse.checked = settings.idlePulse !== false;
  fillShow(settings);
}

// ---------- Showing on stream (appear / stay / hide cycle) ----------
// Times are stored in ms; the form shows seconds, which is how streamers think.
function secToMs(v) {
  const n = Number(String(v).replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 1000) : 0;
}

function msToSec(ms) {
  return String(Math.round((Number(ms) || 0) / 100) / 10);
}

function fillShow(settings) {
  const mode = settings.alwaysVisible ? 'always' : 'cycle';
  motionForm.querySelectorAll('[name="showMode"]').forEach((r) => { r.checked = r.value === mode; });
  motionForm.appearEffect.value = settings.appearEffect || 'slide';
  motionForm.animDirection.value = settings.animDirection || 'left';
  motionForm.staySec.value = msToSec(settings.animStayTime ?? 10000);
  motionForm.hiddenSec.value = msToSec(settings.hiddenTime ?? 8000);
  motionForm.animDurationIn.value = settings.animDurationIn ?? 500;
  motionForm.animDurationOut.value = settings.animDurationOut ?? 500;
  updateShowUI();
}

function readShow() {
  return {
    alwaysVisible: motionForm.querySelector('[name="showMode"]:checked')?.value === 'always',
    appearEffect: motionForm.appearEffect.value || 'slide',
    animDirection: motionForm.animDirection.value || 'left',
    animStayTime: secToMs(motionForm.staySec.value),
    hiddenTime: secToMs(motionForm.hiddenSec.value),
    animDurationIn: Number(motionForm.animDurationIn.value) || 0,
    animDurationOut: Number(motionForm.animDurationOut.value) || 0,
  };
}

// Shows only the fields that matter for the picked mode, and spells the cycle out.
function updateShowUI() {
  const show = readShow();
  const rotating = lastSnap?.state?.mode === 'roles_rotate';
  const tags = new Set([show.alwaysVisible ? 'always' : 'cycle']);
  if (show.appearEffect === 'slide') tags.add('slide');
  if (show.alwaysVisible && rotating) tags.add('rotate');
  motionForm.querySelectorAll('[data-show]').forEach((el) => {
    const need = el.dataset.show.split(' ');
    // "cycle slide": needs both; "cycle rotate": either one.
    el.hidden = need.includes('slide')
      ? !need.every((t) => tags.has(t))
      : !need.some((t) => tags.has(t));
  });
  const label = document.getElementById('staySecLabel');
  if (label) label.textContent = t(show.alwaysVisible ? 'show.rotateEvery' : 'show.stay');
  const stay = msToSec(show.animStayTime);
  const hidden = msToSec(show.hiddenTime);
  let key;
  if (show.alwaysVisible) key = rotating && show.animStayTime > 0 ? 'show.sumAlwaysRotate' : 'show.sumAlways';
  else if (show.animStayTime <= 0) key = 'show.sumNoHide';
  else if (show.hiddenTime <= 0) key = rotating ? 'show.sumNoReturnRotate' : 'show.sumNoReturn';
  else key = rotating ? 'show.sumCycleRotate' : 'show.sumCycle';
  const sum = document.getElementById('showSummary');
  if (sum) sum.textContent = t(key, { stay, hidden });
}

// Defaults match a fresh install.
const SHOW_DEFAULTS = {
  alwaysVisible: false, appearEffect: 'slide', animDirection: 'left',
  animStayTime: 10000, hiddenTime: 8000, animDurationIn: 500, animDurationOut: 500,
};
const EFFECT_DEFAULTS = {
  fillStyle: 'liquid', rankFx: 'classic', emptyEffect: 'drain', fillLimit: 10,
  fillDurationMs: 650, emptyDurationMs: 1600, numberAnimMs: 500, vesselWave: true, idlePulse: true,
};

motionForm.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-reset]');
  if (!btn) return;
  if (btn.dataset.reset === 'show') fillShow(SHOW_DEFAULTS);
  else fillMotion({ ...readMotion(), ...EFFECT_DEFAULTS });
  // Same path as a manual edit: preview updates and the change auto-saves (with Undo).
  motionForm.dispatchEvent(new Event('change', { bubbles: true }));
  pushPreviewSettings();
});

motionForm.addEventListener('input', updateShowUI);
motionForm.addEventListener('change', updateShowUI);
window.addEventListener('admin-i18n', updateShowUI);

function readMotion() {
  return {
    fillLimit: Number(motionForm.fillLimit.value) || 10,
    fillDurationMs: Number(motionForm.fillDurationMs.value) || 650,
    emptyDurationMs: Number(motionForm.emptyDurationMs.value) || 1600,
    numberAnimMs: Number(motionForm.numberAnimMs.value) || 500,
    emptyEffect: motionForm.emptyEffect.value || 'drain',
    fillStyle: motionForm.fillStyle?.value || 'liquid',
    rankFx: motionForm.rankFx?.value || 'classic',
    vesselWave: !!motionForm.vesselWave.checked,
    idlePulse: !!motionForm.idlePulse.checked,
    ...readShow(),
  };
}

function fillAppearance(settings) {
  const parsed = parseCssColor(settings.bgColor || 'rgba(0,0,0,0.7)');
  form.bgColorPicker.value = parsed.hex;
  form.bgAlpha.value = String(parsed.alpha);
  form.bgColor.value = settings.bgColor || buildBgColor();
  if (form.scale) form.scale.value = String(settings.scale || 100);
  if (settings.winsColor?.startsWith('#')) form.winsColor.value = settings.winsColor;
  if (settings.lossesColor?.startsWith('#')) form.lossesColor.value = settings.lossesColor;
  if (settings.rankTextColor?.startsWith('#')) form.rankTextColor.value = settings.rankTextColor;
  if (form.iconColor && settings.iconColor?.startsWith('#')) form.iconColor.value = settings.iconColor;
  Object.keys(NEON_DEFAULTS).forEach((name) => {
    if (form[name] && settings[name]?.startsWith('#')) form[name].value = settings[name];
  });
  NEON_GLOWS.forEach((name) => {
    if (form[name]) form[name].value = String(Number.isFinite(settings[name]) ? settings[name] : 100);
  });
  syncNeonGlowLabels();
  if (form.vesselStyle) form.vesselStyle.value = settings.vesselStyle || 'classic';
  updateVesselCredit();
  fillSeparatorColor(settings.separatorColor || 'rgba(255,255,255,0.55)');
  if (form.layout) form.layout.value = settings.layout || 'detailed';
  fillCardFx(settings.cardFx);
  window.AdminLayoutFx?.fill(settings.layoutFx);
  window.AdminSceneThemes?.fill(settings.sceneThemes);
  if (settings.font) {
    if (![...fontSelect.options].some((o) => o.value === settings.font)) {
      const opt = document.createElement('option');
      opt.value = settings.font;
      opt.textContent = settings.font;
      fontSelect.appendChild(opt);
    }
    fontSelect.value = settings.font;
    window.loadWidgetFont?.(settings.font);
  }
  form.fontSize.value = settings.fontSize || 16;
  setBgPreview(settings.bgImage || '');
  selectedSkinId = settings.skinId || selectedSkinId;
  if (settings.uiLang === 'en' || settings.uiLang === 'ru') {
    uiLang = settings.uiLang;
    window.AdminI18n?.applyI18n?.(uiLang);
    syncLangSeg();
  }
  if (settings.uiTheme === 'light' || settings.uiTheme === 'dark') {
    applyUiTheme(settings.uiTheme);
  }
  syncColorSwatches();
  fillMotion(settings);
  renderSkins();
  pushPreviewSettings();
}

function fillObs(settings) {
  for (const name of obsFields) {
    const el = obsForm.elements.namedItem(name);
    if (!el || settings[name] == null || name === 'obsScene') continue;
    el.value = settings[name];
  }
  if (settings.obsScene) {
    ensureSceneOption(settings.obsScene);
    obsSceneSelect.value = settings.obsScene;
  }
}

function ensureSceneOption(name) {
  if (!name) return;
  if (![...obsSceneSelect.options].some((o) => o.value === name)) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name;
    obsSceneSelect.appendChild(opt);
  }
}

// Trading-card reactions live on the Layout page as checkboxes (name="cardFx").
const DEFAULT_CARD_FX = 'stars,flip,heat';
function readCardFx() {
  const boxes = [...document.querySelectorAll('input[name="cardFx"]')];
  if (!boxes.length) return DEFAULT_CARD_FX;
  const on = boxes.filter((b) => b.checked).map((b) => b.value);
  return on.length ? on.join(',') : 'none';
}
function fillCardFx(value) {
  const on = new Set(String(value || DEFAULT_CARD_FX).split(','));
  document.querySelectorAll('input[name="cardFx"]').forEach((b) => { b.checked = on.has(b.value); });
}

function readAppearance() {
  return {
    bgType: form.bgImage.value ? 'image' : 'color',
    bgColor: buildBgColor(),
    bgImage: form.bgImage.value,
    font: form.font.value,
    fontSize: Number(form.fontSize.value) || 16,
    scale: Number(form.scale?.value) || 100,
    winsColor: form.winsColor.value,
    lossesColor: form.lossesColor.value,
    rankTextColor: form.rankTextColor.value,
    iconColor: form.iconColor?.value || '#ffffff',
    neonColor: form.neonColor?.value || NEON_DEFAULTS.neonColor,
    neonTextColor: form.neonTextColor?.value || NEON_DEFAULTS.neonTextColor,
    neonWaveColor: form.neonWaveColor?.value || NEON_DEFAULTS.neonWaveColor,
    neonGlow: form.neonGlow ? Number(form.neonGlow.value) : 100,
    neonTextGlow: form.neonTextGlow ? Number(form.neonTextGlow.value) : 100,
    vesselStyle: form.vesselStyle?.value || 'classic',
    separatorColor: buildSeparatorColor(),
    layout: form.layout?.value || 'detailed',
    cardFx: readCardFx(),
    layoutFx: window.AdminLayoutFx?.read() || '',
    sceneThemes: window.AdminSceneThemes?.read() || {},
    skinId: selectedSkinId,
    uiLang,
    uiTheme,
    ...readMotion(),
  };
}

function readObs() {
  return {
    obsHost: obsForm.obsHost.value || '127.0.0.1',
    obsPort: Number(obsForm.obsPort.value) || 4455,
    obsPassword: obsForm.obsPassword.value || '',
    obsSourceName: obsForm.obsSourceName.value || 'Widget Stats v2',
    obsScene: obsSceneSelect.value || '',
  };
}

function readAllSettings() {
  return { ...readAppearance(), ...readObs() };
}

function viewFromSnap(snap) {
  const game = snap?.view?.game || snap?.state?.game || currentGame || 'overwatch';
  if (snap?.view && typeof snap.view.wins === 'number') {
    return {
      wins: snap.view.wins || 0,
      losses: snap.view.losses || 0,
      rank: snap.view.rank || 0,
      mode: snap.view.mode || snap.state?.mode || 'classic',
      role: snap.view.role || snap.state?.role || 'tank',
      roleCycle: snap.state?.roleCycle || ['tank', 'support', 'damage'],
      game,
      queue: snap.view.queue || 'comp',
      startRank: snap.view.startRank,
      recent: snap.view.recent,
    };
  }
  const st = snap?.state || snap || {};
  if (st.queue === 'qp') {
    return {
      wins: st.qp?.wins || 0, losses: st.qp?.losses || 0, rank: st.rank || 0,
      mode: st.mode || 'classic', role: st.role || 'tank',
      roleCycle: st.roleCycle || ['tank', 'support', 'damage'], game, queue: 'qp',
    };
  }
  const mode = st.mode || 'classic';
  const role = st.role || 'tank';
  const roleCycle = st.roleCycle || ['tank', 'support', 'damage'];
  if (game === 'apex') {
    return { wins: st.wins || 0, losses: st.losses || 0, rank: st.rank || 0, mode: 'classic', role, roleCycle, game };
  }
  if (mode === 'roles_shared' || mode === 'roles_rotate') {
    const r = (st.roles && st.roles[role]) || {};
    return { wins: st.wins || 0, losses: st.losses || 0, rank: r.rank || 0, mode, role, roleCycle, game };
  }
  if (mode === 'roles_split') {
    const r = (st.roles && st.roles[role]) || {};
    return { wins: r.wins || 0, losses: r.losses || 0, rank: r.rank || 0, mode, role, roleCycle, game };
  }
  return { wins: st.wins || 0, losses: st.losses || 0, rank: st.rank || 0, mode: 'classic', role, roleCycle, game };
}

function renderRoleCycle(snapOrView) {
  const row = document.getElementById('roleCycleRow');
  const game = snapOrView?.game || currentGame;
  const mode = snapOrView?.mode || snapOrView?.view?.mode || snapOrView?.state?.mode || 'classic';
  const cycle = snapOrView?.roleCycle
    || snapOrView?.state?.roleCycle
    || ['tank', 'support', 'damage'];
  if (row) row.hidden = game === 'apex' || mode !== 'roles_rotate';
  const set = new Set(cycle);
  document.querySelectorAll('input[name="roleCycle"]').forEach((el) => {
    el.checked = set.has(el.value);
  });
}

function renderModeRole(view) {
  const game = view.game || currentGame || 'overwatch';
  currentGame = game;
  const mode = view.mode || 'classic';
  const gameEl = document.getElementById('gameSelect');
  const modeEl = document.getElementById('gameModeSelect');
  const modeField = document.getElementById('gameModeField');
  const roleEl = document.getElementById('gameRoleSelect');
  const roleField = document.getElementById('gameRoleField');
  const modeHint = document.getElementById('modeRoleHint');
  const apexHint = document.getElementById('apexHint');
  if (gameEl && gameEl.value !== game) gameEl.value = game;
  const apex = game === 'apex';
  if (modeField) modeField.hidden = apex;
  if (modeHint) modeHint.hidden = apex;
  if (apexHint) apexHint.hidden = !apex;
  const autoPanel = document.getElementById('autoPanel');
  if (autoPanel) autoPanel.hidden = apex;
  if (modeEl && modeEl.value !== mode) modeEl.value = mode;
  const queue = view.queue === 'qp' ? 'qp' : 'comp';
  document.getElementById('queueSeg')?.classList.toggle('is-qp', queue === 'qp');
  document.querySelectorAll('#queueSeg [data-queue]').forEach((btn) => {
    const on = btn.dataset.queue === queue;
    btn.classList.toggle('active', on);
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  const queueHint = document.getElementById('queueHint');
  if (queueHint) queueHint.hidden = queue !== 'qp';
  document.body.classList.toggle('queue-qp', queue === 'qp');
  if (roleField) roleField.hidden = apex || mode === 'classic';
  if (roleEl) {
    if (roleEl.value !== view.role) roleEl.value = view.role || 'tank';
    roleEl.disabled = apex || mode === 'classic';
  }
  renderRoleCycle(view);
}

// live: the change came from the stream (a +1, rank step, hotkey, auto): the preview plays
// it like the widget in OBS does instead of jumping to the new numbers.
function renderState(snapOrState, { live = false } = {}) {
  if (snapOrState?.state || snapOrState?.view || snapOrState?.settings) {
    lastSnap = snapOrState;
    if (typeof updateShowUI === 'function' && motionForm.staySec) updateShowUI();
  }
  const view = snapOrState?.view || snapOrState?.state
    ? viewFromSnap(snapOrState)
    : {
        wins: snapOrState?.wins || 0,
        losses: snapOrState?.losses || 0,
        rank: snapOrState?.rank || 0,
        mode: snapOrState?.mode || 'classic',
        role: snapOrState?.role || 'tank',
        roleCycle: snapOrState?.roleCycle || ['tank', 'support', 'damage'],
        game: snapOrState?.game || currentGame || 'overwatch',
      };
  currentGame = view.game || currentGame || 'overwatch';
  document.getElementById('winsValue').textContent = view.wins;
  document.getElementById('lossesValue').textContent = view.losses;
  fillRankControls(view.rank);
  document.getElementById('winsSwatch').textContent = String(view.wins);
  document.getElementById('lossesSwatch').textContent = String(view.losses);
  renderModeRole(view);
  pushPreviewState(snapOrState, { live });
}

function pushPreviewSettings() {
  const settings = readAppearance();
  window.loadWidgetFont?.(settings.font);
  document.querySelectorAll('iframe.widget-preview').forEach((frame) => {
    try {
      frame.contentWindow?.postMessage({ type: 'widget-preview-settings', settings }, '*');
    } catch { /* ignore */ }
  });
}

function pushPreviewState(snapOrState, { live = false } = {}) {
  const source = snapOrState || lastSnap;
  if (!source) return;
  const view = viewFromSnap(source);
  const state = source.state || {
    game: view.game,
    mode: view.mode,
    role: view.role,
    roleCycle: view.roleCycle,
    wins: view.wins,
    losses: view.losses,
    rank: view.rank,
  };
  document.querySelectorAll('iframe.widget-preview').forEach((frame) => {
    try {
      frame.contentWindow?.postMessage({ type: 'widget-preview-state', view, state, live }, '*');
    } catch { /* ignore */ }
  });
}

function sendPreviewDemo(action, extra = {}) {
  pushPreviewSettings();
  pushPreviewState(lastSnap);
  document.querySelectorAll('iframe.widget-preview').forEach((frame) => {
    try {
      frame.contentWindow?.postMessage({ type: 'widget-preview-demo', action, ...extra }, '*');
    } catch { /* ignore */ }
  });
}

function schedulePreviewPush() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(() => {
    syncColorSwatches();
    window.loadWidgetFont?.(form.font.value);
    pushPreviewSettings();
  }, 80);
}

function renderCopyLinks(runtime) {
  const base = runtime.baseUrl || location.origin;
  overlayUrl = `${base}/overlay/`;
  // Grouped by what a Stream Deck button does; only the OBS group starts open.
  const groups = [
    ['urls.obs', true, [['Overlay', overlayUrl], ['Admin', `${base}/admin/`]]],
    ['urls.wl', false, [
      ['Win +1', `${base}/api/win`], ['Win −1', `${base}/api/win/down`],
      ['Loss +1', `${base}/api/loss`], ['Loss −1', `${base}/api/loss/down`], ['Reset', `${base}/api/reset`],
    ]],
    ['urls.rank', false, [['Rank up', `${base}/api/rank/up`], ['Rank down', `${base}/api/rank/down`]]],
    ['urls.roles', false, [
      ['Rank↑ Tank', `${base}/api/rank/up?role=tank`],
      ['Rank↑ Support', `${base}/api/rank/up?role=support`],
      ['Rank↑ Damage', `${base}/api/rank/up?role=damage`],
      ['Rank↓ Tank', `${base}/api/rank/down?role=tank`],
      ['Rank↓ Support', `${base}/api/rank/down?role=support`],
      ['Rank↓ Damage', `${base}/api/rank/down?role=damage`],
    ]],
    ['urls.game', false, [
      ['Game next', `${base}/api/game/next`], ['Mode next', `${base}/api/mode/next`], ['Role next', `${base}/api/role/next`],
      ['Comp / Quick Play', `${base}/api/queue/next`],
      ['Deck state (Live)', `${base}/api/deck/state`],
    ]],
  ];
  overlayLink.href = overlayUrl;
  copyList.innerHTML = groups.map(([key, open, items]) => `
    <details class="copy-group"${open ? ' open' : ''}>
      <summary><span data-i18n="${key}">${t(key)}</span><span class="copy-count">${items.length}</span>
        <button type="button" class="ghost copy-all" data-copy="${items.map(([label, url]) => `${label}: ${url}`).join('&#10;')}">${t('urls.copyAll')}</button></summary>
      ${items.map(([label, url]) => `
      <div class="copy-item"><span>${label}</span><code>${url}</code>
      <button type="button" data-copy="${url}">${t('btn.copy')}</button></div>`).join('')}
    </details>`).join('');
}

const RANK_FX_LABELS = {
  classic: 'Classic',
  blaze: 'Blaze',
  frost: 'Frost',
  neon: 'Neon',
  divine: 'Divine',
  melt: 'Melt',
  arcane: 'Arcane',
  toxic: 'Toxic',
  paper: 'Paper',
  vortex: 'Vortex',
  shatter: 'Shatter',
  smoke: 'Smoke',
  lightning: 'Lightning',
  ripple: 'Ripple',
  hologram: 'Hologram',
  pixel: 'Pixel',
  chrome: 'Chrome',
  phantom: 'Phantom',
  sonic: 'Sonic',
  bloom: 'Bloom',
  ink: 'Ink',
  prism: 'Prism',
};

// ---------- Skins gallery ----------
// Cards show the skin's colours; hovering one turns it into the live widget in your
// current layout and plays it in the big preview. Moods and search replace the
// per-effect filters. Favourites and recently used skins are kept in this browser.
let skinsMood = 'all';
let skinsQuery = '';
let renamingSkinId = null;

const SKIN_MOODS = ['all', 'dark', 'light', 'neon', 'fire', 'ice', 'magic', 'retro', 'calm'];
const SKIN_FX_MOOD = {
  neon: 'neon', hologram: 'neon', prism: 'neon', sonic: 'neon', lightning: 'neon', chrome: 'neon',
  blaze: 'fire', melt: 'fire', toxic: 'fire',
  frost: 'ice', ripple: 'ice', shatter: 'ice',
  arcane: 'magic', phantom: 'magic', vortex: 'magic', divine: 'magic', smoke: 'magic',
  pixel: 'retro',
  classic: 'calm', paper: 'calm', ink: 'calm', bloom: 'calm',
};
const SKIN_FAV_KEY = 'widgetStats.skinFavorites';
const SKIN_RECENT_KEY = 'widgetStats.skinRecent';

function listPresetSkins() {
  return Array.isArray(window.WIDGET_SKINS) ? window.WIDGET_SKINS.slice() : [];
}

function skinFxId(skin) {
  return skin?.settings?.rankFx || 'classic';
}

function skinFxLabel(fx) {
  return t(`fx.${fx}`) || RANK_FX_LABELS[fx] || fx;
}

function skinLocalizedDesc(skin) {
  return window.AdminI18n?.skinDesc?.(skin) || skin?.desc || skin?.name || '';
}

function findSkin(id) {
  return listPresetSkins().find((s) => s.id === id) || customSkins.find((s) => s.id === id) || null;
}

function readSkinList(key) {
  try {
    const list = JSON.parse(localStorage.getItem(key) || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function writeSkinList(key, list) {
  try { localStorage.setItem(key, JSON.stringify(list)); } catch { /* storage off: lists just don't persist */ }
}

function rememberRecentSkin(id) {
  writeSkinList(SKIN_RECENT_KEY, [id, ...readSkinList(SKIN_RECENT_KEY).filter((x) => x !== id)].slice(0, 6));
}

function toggleFavoriteSkin(id) {
  const favs = readSkinList(SKIN_FAV_KEY);
  writeSkinList(SKIN_FAV_KEY, favs.includes(id) ? favs.filter((x) => x !== id) : [id, ...favs]);
}

function skinIsLight(settings) {
  const m = String(settings?.bgColor || '').match(/[\d.]+/g) || ['0', '0', '0'];
  const [r, g, b] = m.map(Number);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.6;
}

function skinMoods(skin) {
  return [skinIsLight(skin.settings) ? 'light' : 'dark', SKIN_FX_MOOD[skinFxId(skin)] || 'calm'];
}

function filteredSkins() {
  const q = skinsQuery.toLowerCase();
  return listPresetSkins()
    .filter((skin) => skinsMood === 'all' || skinMoods(skin).includes(skinsMood))
    .filter((skin) => {
      if (!q) return true;
      const words = [skin.name, skinLocalizedDesc(skin), skinFxId(skin), skinFxLabel(skinFxId(skin)),
        ...skinMoods(skin).map((m) => t(`mood.${m}`))];
      return words.join(' ').toLowerCase().includes(q);
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name), uiLang === 'en' ? 'en' : 'ru'));
}

function skinCardHtml(skin, { custom = false } = {}) {
  const s = skin.settings || {};
  const active = skin.id === selectedSkinId;
  const pick = custom ? `data-custom-pick="${skin.id}"` : `data-skin="${skin.id}"`;
  let meta;
  if (custom && renamingSkinId === skin.id) {
    meta = `<input class="skin-rename-input" data-rename-input="${skin.id}" value="${escapeHtml(skin.name)}" maxlength="48" aria-label="${t('skins.rename')}">`;
  } else if (custom) {
    meta = `<strong>${escapeHtml(skin.name)}</strong>
      <span class="skin-tools">
        <button type="button" class="skin-tool" data-rename-skin="${skin.id}" title="${t('skins.rename')}" aria-label="${t('skins.rename')}">✎</button>
        <button type="button" class="skin-tool" data-custom-delete="${skin.id}" title="${t('skins.delete')}" aria-label="${t('skins.delete')}">✕</button>
      </span>`;
  } else {
    const fav = readSkinList(SKIN_FAV_KEY).includes(skin.id);
    meta = `<strong>${escapeHtml(skin.name)}</strong><span class="skin-desc">${escapeHtml(skinLocalizedDesc(skin))}</span>
      <button type="button" class="skin-star${fav ? ' on' : ''}" data-star-skin="${skin.id}" aria-pressed="${fav}" title="${t('skins.favorite')}" aria-label="${t('skins.favorite')}">★</button>`;
  }
  return `<div class="skin-card${active ? ' active' : ''}${custom ? ' custom' : ''}" ${pick} data-hover-skin="${skin.id}" role="button" tabindex="0">
    ${active ? `<span class="skin-now">${t('skins.now')}</span>` : ''}
    <div class="skin-swatch" style="background:${s.bgColor || 'rgba(0,0,0,0.7)'}">
      <span class="skin-chip" style="background:${s.winsColor || '#00ff00'}"></span>
      <span class="skin-chip" style="background:${s.lossesColor || '#ff0000'}"></span>
      ${custom ? '' : `<span class="skin-fx-badge">${skinFxLabel(skinFxId(skin))}</span>`}
    </div>
    <div class="skin-meta">${meta}</div>
  </div>`;
}

function renderSkinMoodChips() {
  const host = document.getElementById('skinsFxChips');
  if (!host) return;
  const presets = listPresetSkins();
  host.innerHTML = SKIN_MOODS.map((mood) => {
    const n = mood === 'all' ? presets.length : presets.filter((s) => skinMoods(s).includes(mood)).length;
    return `<button type="button" class="fx-chip ${skinsMood === mood ? 'active' : ''}" data-mood="${mood}">${t(`mood.${mood}`)} <em>${n}</em></button>`;
  }).join('');
}

function renderSkins() {
  hideSkinHover();
  renderSkinMoodChips();
  const favs = readSkinList(SKIN_FAV_KEY);
  const recent = readSkinList(SKIN_RECENT_KEY).filter((id) => !favs.includes(id));
  const favRow = document.getElementById('skinsFavRow');
  if (favRow) {
    const items = [...favs, ...recent].map(findSkin).filter(Boolean);
    favRow.innerHTML = items.map((skin) => skinCardHtml(skin, { custom: skin.id.startsWith('custom_') })).join('')
      || `<p class="setup-note skins-row-empty">${t('skins.favEmpty')}</p>`;
  }
  const list = filteredSkins();
  const count = document.getElementById('skinsCount');
  if (count) count.textContent = `${list.length}`;
  skinsGrid.innerHTML = list.map((skin) => skinCardHtml(skin)).join('')
    || `<p class="setup-note">${t('skins.emptyFilter')}</p>`;
  renderCustomSkins();
}

function renderCustomSkins() {
  if (!customSkinsGrid) return;
  customSkinsEmpty?.classList.toggle('hidden', customSkins.length > 0);
  customSkinsGrid.innerHTML = customSkins.map((skin) => skinCardHtml(skin, { custom: true })).join('');
  customSkinsGrid.querySelector('[data-rename-input]')?.select();
}

async function finishSkinRename(input) {
  const id = input.dataset.renameInput;
  const name = input.value.trim();
  renamingSkinId = null;
  const skin = customSkins.find((s) => s.id === id);
  if (!skin || !name || name === skin.name) {
    renderSkins();
    return;
  }
  try {
    await api(`/api/skins?id=${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    });
    await loadCustomSkins();
    setStatusKey('msg.skinRenamed', true);
  } catch (err) {
    setStatus(String(err.message || err));
  }
  renderSkins();
}

// Hover: one shared live widget slides over the hovered card's colour swatch,
// and the big preview plays the same skin until the mouse leaves.
const skinsPanel = document.getElementById('skinsPanel');
const skinHoverFrame = document.getElementById('skinHoverFrame');
let hoveredSkinCard = null;
let savedPreviewState = null;

function skinPreviewSettings(skin) {
  const base = readAppearance();
  const merged = { ...base, ...(skin.settings || {}), skinId: skin.id };
  // Presets carry no layout: show them in the layout the streamer picked.
  if (!skin.id.startsWith('custom_')) {
    merged.layout = base.layout;
    merged.cardFx = base.cardFx;
    merged.layoutFx = base.layoutFx;
    // A skin shows in the scene layouts through their "skin colours" theme.
    merged.sceneThemes = window.AdminSceneThemes?.withSkin() || base.sceneThemes;
  }
  return merged;
}

function postSkinPreview(frame, settings) {
  const win = frame?.contentWindow;
  if (!win) return;
  try {
    if (lastSnap) win.postMessage({ type: 'widget-preview-state', view: viewFromSnap(lastSnap), state: lastSnap.state }, '*');
    win.postMessage({ type: 'widget-preview-settings', settings }, '*');
  } catch { /* frame still loading */ }
}

function showSkinHover(card) {
  const skin = findSkin(card.dataset.hoverSkin);
  const swatch = card.querySelector('.skin-swatch');
  if (!skin || !swatch || !skinsPanel || !skinHoverFrame) return;
  const box = skinsPanel.getBoundingClientRect();
  const r = swatch.getBoundingClientRect();
  Object.assign(skinHoverFrame.style, {
    left: `${r.left - box.left}px`,
    top: `${r.top - box.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
  });
  skinHoverFrame.hidden = false;
  const settings = skinPreviewSettings(skin);
  postSkinPreview(skinHoverFrame, { ...settings, alwaysVisible: true });
  postSkinPreview(previewFrame, settings);
  const state = document.getElementById('saveState');
  if (state) {
    if (!savedPreviewState) savedPreviewState = { text: state.textContent, state: state.dataset.state };
    state.textContent = `${t('skins.previewing')}: ${skin.name}`;
    state.dataset.state = 'preview';
  }
}

function hideSkinHover() {
  if (!hoveredSkinCard && skinHoverFrame?.hidden !== false) return;
  hoveredSkinCard = null;
  if (skinHoverFrame) skinHoverFrame.hidden = true;
  const state = document.getElementById('saveState');
  if (state && savedPreviewState && state.dataset.state === 'preview') {
    state.textContent = savedPreviewState.text;
    state.dataset.state = savedPreviewState.state || '';
  }
  savedPreviewState = null;
  pushPreviewSettings();
}

skinsPanel?.addEventListener('mouseover', (e) => {
  const card = e.target.closest('[data-hover-skin]');
  if (card === hoveredSkinCard) return;
  if (!card) {
    hideSkinHover();
    return;
  }
  hoveredSkinCard = card;
  showSkinHover(card);
});
skinsPanel?.addEventListener('mouseleave', hideSkinHover);

function escapeHtml(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function loadCustomSkins() {
  try {
    const data = await api('/api/skins');
    customSkins = Array.isArray(data.skins) ? data.skins : [];
    renderCustomSkins();
  } catch (err) {
    customSkins = [];
    renderCustomSkins();
  }
}

function applySkinSettings(settings, skinId) {
  selectedSkinId = skinId || settings.skinId || selectedSkinId;
  fillAppearance({ ...readAllSettings(), ...settings, skinId: selectedSkinId });
  pushPreviewState(lastSnap);
  schedulePreviewPush();
  setTimeout(() => {
    sendPreviewDemo('fullCycle');
  }, 160);
}

async function api(path, options) {
  const res = await fetch(path, options);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!res.ok) throw new Error((data && (data.error || data.message)) || text || res.statusText);
  return data;
}

async function saveAllSettings() {
  return api('/api/settings', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(readAllSettings()),
  });
}

async function uploadBgFile(file) {
  const body = new FormData();
  body.append('file', file);
  const data = await api('/api/upload/bg', { method: 'POST', body });
  fillAppearance({ ...readAllSettings(), ...data.settings });
  setStatusKey('msg.bgUp', true);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    setStatusKey('msg.copied', true);
  } catch {
    setStatusKey('msg.copyFail');
  }
}

async function refreshScenes() {
  const data = await api('/api/obs/scenes');
  const selected = obsSceneSelect.value || data.selected || '';
  obsSceneSelect.innerHTML = '';
  const placeholder = document.createElement('option');
  placeholder.value = '';
  placeholder.textContent = data.scenes?.length ? t('main.obsPickScene') : t('main.obsNoScenes');
  obsSceneSelect.appendChild(placeholder);
  for (const name of (data.scenes || [])) {
    const opt = document.createElement('option');
    opt.value = name;
    opt.textContent = name === data.currentProgram ? `${name} ${t('main.obsLive')}` : name;
    obsSceneSelect.appendChild(opt);
  }
  const prefer = selected || data.selected || data.currentProgram || '';
  if (prefer) {
    ensureSceneOption(prefer);
    obsSceneSelect.value = prefer;
  }
  setObsStatusKey('main.obsConnected', true, { n: (data.scenes || []).length });
}

document.getElementById('tabs').addEventListener('click', (e) => {
  const btn = e.target.closest('.tab');
  if (!btn) return;
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t === btn));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === btn.dataset.tab));
  if (btn.dataset.tab === 'faq' || btn.dataset.tab === 'look' || btn.dataset.tab === 'motion' || btn.dataset.tab === 'skins') {
    pushPreviewSettings();
    pushPreviewState(lastSnap);
  }
});

document.querySelectorAll('[data-action]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    try {
      const snap = await api(btn.dataset.action, { method: 'POST' });
      renderState(snap, { live: true });
      setStatusKey('msg.updated', true);
    } catch (err) {
      setStatus(String(err.message || err));
    }
  });
});

rankDivision.addEventListener('change', updateRankControlsVisibility);
document.getElementById('rankApplyBtn').addEventListener('click', async () => {
  try {
    const rank = rankIndexFromParts(rankDivision.value, rankLevel.value, rankTopInput.value);
    const snap = await api('/api/rank/set', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rank }),
    });
    renderState(snap, { live: true });
    setStatusKey('msg.rankUpdated', true);
  } catch (err) {
    setStatus(String(err.message || err));
  }
});

copyList.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-copy]');
  if (!btn) return;
  await copyText(btn.dataset.copy);
});
copyOverlayBtn.addEventListener('click', () => copyText(overlayUrl));

/** Credit the artist under the preview when the chosen icon pair has one. */
// Layouts drawn by someone: the credit card under the preview names them (studio.js).
const LAYOUT_AUTHORS = {
  neon: { name: 'RosesBlue', url: 'https://www.twitch.tv/rosesblue_' },
};

function updateVesselCredit() {
  const card = document.getElementById('vesselCredit');
  if (!card) return;
  if (LAYOUT_AUTHORS[form.layout?.value]) return; // the layout's author is shown instead
  const pair = window.VesselShapes?.PAIRS?.[form.vesselStyle?.value];
  const author = pair && pair.author;
  card.hidden = !author;
  if (!author) return;
  card.href = author.url;
  document.getElementById('vesselCreditName').textContent = author.name;
}

form.addEventListener('input', schedulePreviewPush);
form.vesselStyle?.addEventListener('change', updateVesselCredit);
form.addEventListener('change', schedulePreviewPush);
motionForm.addEventListener('input', schedulePreviewPush);
motionForm.addEventListener('change', schedulePreviewPush);

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    syncColorSwatches();
    const snap = await saveAllSettings();
    fillAppearance(snap.settings);
    fillObs(snap.settings);
    renderState(snap);
    setStatusKey('msg.saved', true);
  } catch (err) {
    setStatus(String(err.message || err));
  }
});

document.getElementById('motionTestWin').addEventListener('click', () => {
  sendPreviewDemo('win');
  setStatusKey('msg.previewWin', true);
});
document.getElementById('motionTestLoss').addEventListener('click', () => {
  sendPreviewDemo('loss');
  setStatusKey('msg.previewLoss', true);
});
document.getElementById('motionTestRankUp')?.addEventListener('click', () => {
  sendPreviewDemo('rankShowcase');
  setStatusKey('msg.previewRank', true);
});
document.getElementById('motionTestRankDown')?.addEventListener('click', () => {
  sendPreviewDemo('rankShowcase');
  setStatusKey('msg.previewRank', true);
});
document.getElementById('motionTestFillCycle')?.addEventListener('click', () => {
  sendPreviewDemo('fillCycle');
  setStatusKey('msg.previewFill', true);
});

motionForm.rankFx?.addEventListener('change', () => {
  schedulePreviewPush();
  setTimeout(() => sendPreviewDemo('rankShowcase'), 160);
});

document.querySelectorAll('[data-show-overlay]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    try {
      // Push current unsaved look to overlay first when possible.
      try { await saveAllSettings(); } catch { /* preview still works via show */ }
      await api('/api/show', { method: 'POST' });
      setStatusKey('msg.widgetShown', true);
    } catch (err) {
      setStatus(String(err.message || err));
    }
  });
});

bgDropzone.addEventListener('click', (e) => {
  if (e.target.closest('#bgClearBtn')) return;
  bgFileInput.click();
});
bgDropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  bgDropzone.classList.add('dragover');
});
bgDropzone.addEventListener('dragleave', () => bgDropzone.classList.remove('dragover'));
bgDropzone.addEventListener('drop', async (e) => {
  e.preventDefault();
  bgDropzone.classList.remove('dragover');
  const file = e.dataTransfer.files?.[0];
  if (!file) return;
  try { await uploadBgFile(file); } catch (err) { setStatus(String(err.message || err)); }
});
bgFileInput.addEventListener('change', async () => {
  const file = bgFileInput.files?.[0];
  if (!file) return;
  try { await uploadBgFile(file); } catch (err) { setStatus(String(err.message || err)); }
  bgFileInput.value = '';
});
const fontDropzone = document.getElementById('fontDropzone');
const fontFileInput = document.getElementById('fontFileInput');
fontDropzone.addEventListener('click', async (e) => {
  const del = e.target.closest('[data-font-file]');
  if (del) {
    try { await deleteFontFile(del.dataset.fontFile); } catch (err) { setStatus(String(err.message || err)); }
    return;
  }
  if (e.target.closest('.font-chip')) return;
  fontFileInput.click();
});
fontDropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  fontDropzone.classList.add('dragover');
});
fontDropzone.addEventListener('dragleave', () => fontDropzone.classList.remove('dragover'));
fontDropzone.addEventListener('drop', async (e) => {
  e.preventDefault();
  fontDropzone.classList.remove('dragover');
  const files = [...(e.dataTransfer.files || [])];
  if (!files.length) return;
  try { await uploadFontFiles(files); } catch (err) { setStatus(String(err.message || err)); }
});
fontFileInput.addEventListener('change', async () => {
  const files = [...(fontFileInput.files || [])];
  if (!files.length) return;
  try { await uploadFontFiles(files); } catch (err) { setStatus(String(err.message || err)); }
  fontFileInput.value = '';
});
document.getElementById('bgClearBtn').addEventListener('click', async (e) => {
  e.stopPropagation();
  setBgPreview('');
  try {
    const snap = await saveAllSettings();
    fillAppearance(snap.settings);
    setStatusKey('msg.bgClear', true);
  } catch (err) {
    setStatus(String(err.message || err));
  }
});

function applyPresetSkinCard(card) {
  const skin = listPresetSkins().find((s) => s.id === card.dataset.skin);
  if (!skin) return;
  hideSkinHover();
  window.AdminSceneThemes?.useSkin();
  applySkinSettings(skin.settings, skin.id);
  rememberRecentSkin(skin.id);
  renderSkins();
  setStatusKey('msg.skinPicked', true, { name: skin.name, fx: skinFxLabel(skinFxId(skin)) });
}

async function applyCustomSkinCard(id) {
  const skin = customSkins.find((s) => s.id === id);
  if (!skin) return;
  hideSkinHover();
  applySkinSettings(skin.settings, skin.id);
  rememberRecentSkin(skin.id);
  renderSkins();
  setStatusKey('msg.customPicked', true, { name: skin.name });
}

// Stars, rename and delete live on the cards: handle them first so the click
// doesn't also apply the skin.
skinsPanel?.addEventListener('click', async (e) => {
  const star = e.target.closest('[data-star-skin]');
  if (star) {
    e.stopPropagation();
    toggleFavoriteSkin(star.dataset.starSkin);
    renderSkins();
    return;
  }
  const rename = e.target.closest('[data-rename-skin]');
  if (rename) {
    e.stopPropagation();
    renamingSkinId = rename.dataset.renameSkin;
    renderSkins();
    return;
  }
  if (e.target.closest('[data-rename-input]')) {
    e.stopPropagation();
    return;
  }
  const del = e.target.closest('[data-custom-delete]');
  if (del) {
    e.stopPropagation();
    const id = del.dataset.customDelete;
    try {
      await api(`/api/skins?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
      if (selectedSkinId === id) selectedSkinId = 'default';
      writeSkinList(SKIN_RECENT_KEY, readSkinList(SKIN_RECENT_KEY).filter((x) => x !== id));
      await loadCustomSkins();
      renderSkins();
      setStatusKey('msg.skinDeleted', true);
    } catch (err) {
      setStatus(String(err.message || err));
    }
    return;
  }
  const mood = e.target.closest('[data-mood]');
  if (mood) {
    skinsMood = mood.dataset.mood || 'all';
    renderSkins();
    return;
  }
  const custom = e.target.closest('[data-custom-pick]');
  if (custom) {
    applyCustomSkinCard(custom.dataset.customPick);
    return;
  }
  const card = e.target.closest('[data-skin]');
  if (card) applyPresetSkinCard(card);
}, true);

skinsPanel?.addEventListener('keydown', (e) => {
  const input = e.target.closest?.('[data-rename-input]');
  if (input) {
    if (e.key === 'Enter') finishSkinRename(input);
    if (e.key === 'Escape') { renamingSkinId = null; renderSkins(); }
    return;
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-skin], [data-custom-pick]')) {
    e.preventDefault();
    e.target.click();
  }
});
skinsPanel?.addEventListener('focusout', (e) => {
  const input = e.target.closest?.('[data-rename-input]');
  if (input && renamingSkinId) finishSkinRename(input);
});

document.getElementById('skinsSearch')?.addEventListener('input', (e) => {
  skinsQuery = e.target.value.trim();
  renderSkins();
});

document.getElementById('customSkinSaveBtn')?.addEventListener('click', async () => {
  const name = (customSkinName?.value || '').trim() || t('msg.defaultSkinName', { date: new Date().toLocaleString(uiLang === 'en' ? 'en-US' : 'ru-RU') });
  try {
    const skin = await api('/api/skins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, settings: readAllSettings() }),
    });
    selectedSkinId = skin.id;
    if (customSkinName) customSkinName.value = '';
    await loadCustomSkins();
    renderSkins();
    setStatusKey('msg.customSaved', true, { name: skin.name });
  } catch (err) {
    setStatus(String(err.message || err));
  }
});

document.getElementById('obsConnectBtn').addEventListener('click', async () => {
  try {
    await saveAllSettings();
    await api('/api/obs/connect', { method: 'POST' });
    await refreshScenes();
    setStatusKey('msg.obsConnected', true);
  } catch (err) {
    setObsStatus(`OBS: ${err.message}`);
    setStatus(String(err.message || err));
  }
});
document.getElementById('obsRefreshScenesBtn').addEventListener('click', async () => {
  try {
    await saveAllSettings();
    await refreshScenes();
  } catch (err) {
    setObsStatus(`OBS: ${err.message}`);
    setStatus(String(err.message || err));
  }
});
document.getElementById('obsEnsureBtn').addEventListener('click', async () => {
  try {
    if (!obsSceneSelect.value) throw new Error(t('msg.pickScene'));
    await saveAllSettings();
    const res = await api('/api/obs/ensure', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: obsSceneSelect.value }),
    });
    {
      const action = res.result?.action || '';
      const obsKey = ({
        exists: 'obs.msg.exists',
        added_existing: 'obs.msg.added',
        created: 'obs.msg.created',
      })[action] || 'msg.done';
      setObsStatusKey(obsKey, true);
      setStatusKey(obsKey, true);
    }
  } catch (err) {
    setObsStatus(`OBS: ${err.message}`);
    setStatus(String(err.message || err));
  }
});

previewFrame.addEventListener('load', () => {
  previewReady = true;
  pushPreviewSettings();
  pushPreviewState(lastSnap);
});
document.getElementById('previewFrameMotion')?.addEventListener('load', () => {
  pushPreviewSettings();
  pushPreviewState(lastSnap);
});
document.getElementById('previewFrameSkins')?.addEventListener('load', () => {
  pushPreviewSettings();
  pushPreviewState(lastSnap);
});

// Socket messages for a change on stream (see internal/server Broadcast): the preview plays them.
const LIVE_MSG_TYPES = new Set(['win', 'loss', 'rank', 'reset', 'state']);

function connectWS() {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  ws.addEventListener('open', () => {
    setStatusKey('status.live', true);
    if (awaitingServerRestart || knownAppVersion) {
      maybeReloadAfterUpdate();
    }
  });
  ws.addEventListener('message', (event) => {
    const msg = JSON.parse(event.data);
    if (msg.state || msg.view) renderState(msg, { live: LIVE_MSG_TYPES.has(msg.type) });
    window.dispatchEvent(new CustomEvent('admin-live', { detail: { type: msg.type } })); // progress.js
    // The widget can be rescaled from OBS (stretching the source); keep the form in
    // step so the next save does not put the old scale back.
    const scale = msg.type === 'settings' ? msg.settings?.scale : 0;
    if (scale && form.scale && Number(form.scale.value) !== scale) {
      form.scale.value = String(scale);
      pushPreviewSettings();
    }
  });
  ws.addEventListener('close', () => {
    setStatusKey('status.reconnect');
    setTimeout(connectWS, 1500);
  });
}

function applyPreviewOverlayURL(runtime) {
  const ver = runtime?.version || knownAppVersion || '';
  const q = ver ? `preview=1&v=${encodeURIComponent(ver)}` : 'preview=1';
  const src = `/overlay/?${q}`;
  document.querySelectorAll('iframe.widget-preview').forEach((frame) => {
    if (frame.getAttribute('src') !== src) frame.setAttribute('src', src);
  });
}

async function boot() {
  await window.refreshCustomFonts?.();
  populateFonts();
  renderCustomFonts();
  const [snap, runtime] = await Promise.all([api('/api/snapshot'), api('/api/runtime')]);
  if (runtime?.version) knownAppVersion = runtime.version;
  renderState(snap);
  fillAppearance(snap.settings);
  fillObs(snap.settings);
  applyUiLang(snap.settings?.uiLang || uiLang);
  applyUiTheme(snap.settings?.uiTheme || uiTheme);
  renderCopyLinks(runtime);
  applyPreviewOverlayURL(runtime);
  await loadCustomSkins();
  connectWS();
  refreshAutoStatus();
  if (!autoPollTimer) {
    autoPollTimer = setInterval(() => {
      refreshAutoStatus();
      if (lastAuto?.devMode) refreshDebugLog();
    }, 5000);
  }
  checkForUpdates({ forceBanner: new URLSearchParams(location.search).has('update') });
  try {
    await api('/api/obs/connect', { method: 'POST' });
    await refreshScenes();
    // After updates, push cache-busted overlay URL into OBS and refresh Browser Source.
    if (obsSceneSelect?.value) {
      await api('/api/obs/ensure', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scene: obsSceneSelect.value }),
      });
    }
  } catch {
    setObsStatusKey('main.obsOfflineHint');
  }
}

let lastAuto = { enabled: false, state: 'inactive', winTemplateReady: false, lossTemplateReady: false, winQuality: 0, lossQuality: 0, zoneReady: false, devMode: false };
let autoPollTimer = 0;
let autoPreviewTimer = 0;
let lastAutoAnalysis = null;
let roiPreviewBlob = null;
let roiPendingKind = null;
let roiPendingFile = null;
let roiObjectUrl = '';
const roiState = { xPct: 37.5, yPct: 45, wPct: 25, hPct: 10 };
let roiDrag = null;

function templatesReady(st) {
  return !!(st?.winTemplateReady && st?.lossTemplateReady && st?.zoneReady);
}

function clampRoi() {
  roiState.wPct = Math.max(1, Math.min(100, Number(roiState.wPct) || 1));
  roiState.hPct = Math.max(1, Math.min(100, Number(roiState.hPct) || 1));
  roiState.xPct = Math.max(0, Math.min(100 - roiState.wPct, Number(roiState.xPct) || 0));
  roiState.yPct = Math.max(0, Math.min(100 - roiState.hPct, Number(roiState.yPct) || 0));
}

function syncRoiInputs() {
  clampRoi();
  const map = { roiX: 'xPct', roiY: 'yPct', roiW: 'wPct', roiH: 'hPct' };
  for (const [id, key] of Object.entries(map)) {
    const el = document.getElementById(id);
    if (el) el.value = roiState[key].toFixed(1);
  }
  renderRoiBox();
}

function renderRoiBox() {
  const box = document.getElementById('autoRoiBox');
  if (!box) return;
  box.style.left = `${roiState.xPct}%`;
  box.style.top = `${roiState.yPct}%`;
  box.style.width = `${roiState.wPct}%`;
  box.style.height = `${roiState.hPct}%`;
}

function closeRoiModal() {
  const modal = document.getElementById('autoRoiModal');
  if (modal) modal.hidden = true;
  roiPendingKind = null;
  roiPendingFile = null;
  if (roiObjectUrl) {
    URL.revokeObjectURL(roiObjectUrl);
    roiObjectUrl = '';
  }
}

function openRoiPicker(kind, file) {
  if (kind !== 'zone' && !file) return;
  roiPendingKind = kind;
  roiPendingFile = file || null;
  if (lastAuto?.zoneReady && lastAuto.zone) {
    Object.assign(roiState, lastAuto.zone);
  } else {
    Object.assign(roiState, { xPct: 37.5, yPct: 45, wPct: 25, hPct: 10 });
  }
  const img = document.getElementById('autoRoiImg');
  if (roiObjectUrl) URL.revokeObjectURL(roiObjectUrl);
  if (file) {
    roiObjectUrl = URL.createObjectURL(file);
    if (img) img.src = roiObjectUrl;
  }
  const title = document.getElementById('autoRoiTitle');
  if (title) {
    const key = kind === 'zone' ? 'auto.roi.titleZone' : kind === 'win' ? 'auto.roi.titleWin' : kind === 'loss' ? 'auto.roi.titleLoss' : 'auto.roi.title';
    title.textContent = t(key);
  }
  const saveBtn = document.getElementById('autoRoiSave');
  if (saveBtn) {
    saveBtn.textContent = t(kind === 'zone' ? 'auto.roi.saveZone' : 'auto.roi.save');
  }
  const modal = document.getElementById('autoRoiModal');
  if (modal) modal.hidden = false;
  syncRoiInputs();
}

async function openZoneEditorFromPreview() {
  setAutoFeedback('warn', t('auto.zoneLoading'), '');
  try {
    const res = await fetch(`/api/automation/preview?t=${Date.now()}`);
    if (!res.ok) throw new Error(await res.text());
    const blob = await res.blob();
    roiPreviewBlob = blob;
    if (roiObjectUrl) URL.revokeObjectURL(roiObjectUrl);
    roiObjectUrl = URL.createObjectURL(blob);
    const img = document.getElementById('autoRoiImg');
    if (img) img.src = roiObjectUrl;
    roiPendingKind = 'zone';
    roiPendingFile = null;
    if (lastAuto?.zone) Object.assign(roiState, lastAuto.zone);
    const title = document.getElementById('autoRoiTitle');
    if (title) title.textContent = t('auto.roi.titleZone');
    const saveBtn = document.getElementById('autoRoiSave');
    if (saveBtn) saveBtn.textContent = t('auto.roi.saveZone');
    const modal = document.getElementById('autoRoiModal');
    if (modal) modal.hidden = false;
    syncRoiInputs();
    clearAutoFeedback();
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
}

async function saveZoneOnly() {
  clampRoi();
  try {
    const q = new URLSearchParams({
      zoneX: String(roiState.xPct),
      zoneY: String(roiState.yPct),
      zoneW: String(roiState.wPct),
      zoneH: String(roiState.hPct),
    });
    const data = await api(`/api/automation/zone?${q}`, { method: 'POST' });
    if (data.status) renderAutoStatus(data.status);
    closeRoiModal();
    refreshLivePreview();
    setAutoFeedback('warn', t('auto.zoneSaved'), t('auto.zoneSavedHint'));
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
}

function refreshTemplateThumbs(st) {
  const winImg = document.getElementById('autoWinThumb');
  const lossImg = document.getElementById('autoLossThumb');
  if (winImg) {
    if (st?.winTemplateReady) {
      winImg.hidden = false;
      winImg.src = `/api/automation/template?kind=win&t=${Date.now()}`;
    } else {
      winImg.hidden = true;
      winImg.removeAttribute('src');
    }
  }
  if (lossImg) {
    if (st?.lossTemplateReady) {
      lossImg.hidden = false;
      lossImg.src = `/api/automation/template?kind=loss&t=${Date.now()}`;
    } else {
      lossImg.hidden = true;
      lossImg.removeAttribute('src');
    }
  }
  const swapBtn = document.getElementById('autoSwapTemplatesBtn');
  if (swapBtn) swapBtn.hidden = !(st?.winCustom && st?.lossCustom);
}

function roiPointFromEvent(e, stage) {
  const rect = stage.getBoundingClientRect();
  const x = ((e.clientX - rect.left) / rect.width) * 100;
  const y = ((e.clientY - rect.top) / rect.height) * 100;
  return { x, y };
}

function bindRoiEditor() {
  const stage = document.getElementById('autoRoiStage');
  const box = document.getElementById('autoRoiBox');
  if (!stage || !box) return;

  box.addEventListener('pointerdown', (e) => {
    if (e.target?.dataset?.handle) {
      roiDrag = { mode: 'resize', start: roiPointFromEvent(e, stage), orig: { ...roiState } };
    } else {
      roiDrag = { mode: 'move', start: roiPointFromEvent(e, stage), orig: { ...roiState } };
    }
    box.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  box.addEventListener('pointermove', (e) => {
    if (!roiDrag) return;
    const p = roiPointFromEvent(e, stage);
    const dx = p.x - roiDrag.start.x;
    const dy = p.y - roiDrag.start.y;
    if (roiDrag.mode === 'move') {
      roiState.xPct = roiDrag.orig.xPct + dx;
      roiState.yPct = roiDrag.orig.yPct + dy;
    } else {
      roiState.wPct = roiDrag.orig.wPct + dx;
      roiState.hPct = roiDrag.orig.hPct + dy;
    }
    syncRoiInputs();
  });
  box.addEventListener('pointerup', () => { roiDrag = null; });
  box.addEventListener('pointercancel', () => { roiDrag = null; });

  for (const id of ['roiX', 'roiY', 'roiW', 'roiH']) {
    document.getElementById(id)?.addEventListener('change', (e) => {
      const key = id === 'roiX' ? 'xPct' : id === 'roiY' ? 'yPct' : id === 'roiW' ? 'wPct' : 'hPct';
      roiState[key] = Number(e.target.value);
      syncRoiInputs();
    });
  }

  document.getElementById('autoRoiCancel')?.addEventListener('click', closeRoiModal);
  document.getElementById('autoRoiSave')?.addEventListener('click', () => {
    if (roiPendingKind === 'zone') saveZoneOnly();
    else uploadTemplate(roiPendingKind, roiPendingFile, roiState);
  });
}

async function refreshLivePreview() {
  if (!lastAuto?.zoneReady) return;
  const wrap = document.getElementById('autoZonePreviewWrap');
  const img = document.getElementById('autoLivePreview');
  const metrics = document.getElementById('autoZoneMetrics');
  if (!wrap || !img) return;
  wrap.hidden = false;
  img.src = `/api/automation/preview?t=${Date.now()}`;
  const z = lastAuto.zone;
  const coords = document.getElementById('autoZoneCoords');
  if (coords && z) {
    coords.textContent = `X ${z.xPct?.toFixed?.(1) ?? z.xPct}% · Y ${z.yPct?.toFixed?.(1) ?? z.yPct}% · ${z.wPct?.toFixed?.(1) ?? z.wPct}%×${z.hPct?.toFixed?.(1) ?? z.hPct}%`;
  }
  try {
    const data = await api('/api/automation/preview/status');
    const p = data.probe;
    if (metrics && p) {
      metrics.hidden = false;
      const win = p.winDistance >= 0 ? p.winDistance : '—';
      const loss = p.lossDistance >= 0 ? p.lossDistance : '—';
      const winPct = p.winPixelPct >= 0 ? p.winPixelPct : '—';
      const lossPct = p.lossPixelPct >= 0 ? p.lossPixelPct : '—';
      const thr = p.threshold ?? 12;
      let line = t('auto.previewMetrics', { win, loss, winPct, lossPct, thr });
      if (p.wouldTrigger) {
        line += ` · ${t('auto.previewHit', { match: p.match })}`;
        metrics.classList.add('is-hit');
      } else {
        metrics.classList.remove('is-hit');
        if (p.ambiguous) line += ` · ${t('auto.previewAmbiguous')}`;
        if (lastDebug?.dryRun) line += ` · ${t('auto.previewDryRun')}`;
      }
      metrics.textContent = line;
    }
  } catch {
    if (metrics) metrics.hidden = true;
  }
}

function stopAutoPreviewPoll() {
  if (autoPreviewTimer) {
    clearInterval(autoPreviewTimer);
    autoPreviewTimer = 0;
  }
}

function startAutoPreviewPoll() {
  if (autoPreviewTimer || !lastAuto?.devMode || !lastAuto?.enabled) return;
  refreshLivePreview();
  autoPreviewTimer = setInterval(refreshLivePreview, 2000);
}

function applyDevAutomationUI() {
  const dev = !!lastAuto?.devMode;
  const debugPanel = document.getElementById('autoDebugPanel');
  const tools = document.getElementById('autoTemplateTools');
  const modeBanner = document.getElementById('autoModeBanner');
  if (debugPanel) debugPanel.hidden = !dev;
  if (tools) tools.hidden = !dev;
  if (modeBanner && !dev) modeBanner.hidden = true;
  if (!dev) stopAutoPreviewPoll();
}

function fillAutoChip(chip, textEl, qualityEl, ready, quality, uploadLabel, custom) {
  if (chip) chip.dataset.ready = ready ? '1' : '0';
  if (chip) chip.dataset.custom = custom ? '1' : '0';
  if (textEl) {
    const base = t(ready ? 'auto.tplReady' : 'auto.tplMissing');
    textEl.textContent = ready ? `${base} · ${t(custom ? 'auto.tplCustom' : 'auto.tplBuiltin')}` : base;
  }
  if (uploadLabel) uploadLabel.textContent = t(ready ? 'auto.reupload' : 'auto.upload');
  if (qualityEl) {
    if (ready && quality > 0) {
      qualityEl.hidden = false;
      qualityEl.textContent = t('auto.quality', { n: quality });
      qualityEl.classList.toggle('is-warn', quality < 75 && quality >= 55);
      qualityEl.classList.toggle('is-bad', quality < 55);
    } else {
      qualityEl.hidden = true;
      qualityEl.textContent = '';
      qualityEl.classList.remove('is-warn', 'is-bad');
    }
  }
}

function setAutoFeedback(level, title, meta) {
  const el = document.getElementById('autoAnalysisText');
  if (!el) return;
  el.hidden = false;
  el.classList.remove('is-ok', 'is-warn', 'is-bad');
  if (level) el.classList.add(`is-${level}`);
  const titleHtml = `<span class="auto-feedback-title">${escapeHtml(title)}</span>`;
  const metaHtml = meta ? `<span class="auto-feedback-meta">${escapeHtml(meta)}</span>` : '';
  el.innerHTML = titleHtml + metaHtml;
}

function clearAutoFeedback() {
  const el = document.getElementById('autoAnalysisText');
  if (!el) return;
  el.hidden = true;
  el.classList.remove('is-ok', 'is-warn', 'is-bad');
  el.textContent = '';
}

function escapeHtml(s) {
  return String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function showAutoAnalysis(analysis, { rejected = false } = {}) {
  if (!analysis) return;
  lastAutoAnalysis = analysis;
  const warns = (analysis.warnings || []).map((w) => t(`auto.warn.${w}`)).filter(Boolean);
  const metaParts = [];
  if (analysis.cropW && analysis.cropH) {
    metaParts.push(`${analysis.cropW}×${analysis.cropH}px`);
  }
  if (typeof analysis.vsOtherPct === 'number' && analysis.vsOtherDistance >= 0) {
    metaParts.push(t('auto.vsOther', { n: analysis.vsOtherPct }));
  }
  if (warns.length) metaParts.push(warns.join(', '));
  if (rejected || !analysis.ok) metaParts.push(t('auto.uploadHint'));

  let level = 'ok';
  let title = t('auto.analysisOk', { n: analysis.qualityPct ?? 0, w: analysis.cropW, h: analysis.cropH });
  if (rejected || containsWarn(analysis.warnings, 'too_similar_to_other')) {
    level = 'bad';
    title = t('auto.tooSimilar');
    if (typeof analysis.qualityPct === 'number') {
      title = `${t('auto.quality', { n: analysis.qualityPct })}. ${t('auto.tooSimilar')}`;
    }
  } else if (!analysis.ok || (analysis.qualityPct ?? 100) < 75) {
    level = (analysis.qualityPct ?? 100) < 55 ? 'bad' : 'warn';
    title = t('auto.analysisWarn', { n: analysis.qualityPct ?? 0 });
  }
  setAutoFeedback(level, title, metaParts.join(' · '));
}

function containsWarn(list, key) {
  return Array.isArray(list) && list.includes(key);
}

function renderAutoStatus(st) {
  lastAuto = st || lastAuto;
  const panel = document.getElementById('autoPanel');
  if (panel) panel.hidden = currentGame === 'apex';
  if (!lastAuto) return;

  const ready = templatesReady(lastAuto);
  fillAutoChip(
    document.getElementById('autoWinChip'),
    document.getElementById('autoWinChipText'),
    document.getElementById('autoWinQuality'),
    lastAuto.winTemplateReady,
    lastAuto.winQuality || 0,
    document.querySelector('#autoWinFile')?.closest('label')?.querySelector('span'),
    !!lastAuto.winCustom,
  );
  fillAutoChip(
    document.getElementById('autoLossChip'),
    document.getElementById('autoLossChipText'),
    document.getElementById('autoLossQuality'),
    lastAuto.lossTemplateReady,
    lastAuto.lossQuality || 0,
    document.querySelector('#autoLossFile')?.closest('label')?.querySelector('span'),
    !!lastAuto.lossCustom,
  );
  document.getElementById('autoDeleteWinBtn').hidden = !lastAuto.winCustom;
  document.getElementById('autoDeleteLossBtn').hidden = !lastAuto.lossCustom;
  refreshTemplateThumbs(lastAuto);

  const readyEl = document.getElementById('autoReadyText');
  if (readyEl) {
    readyEl.textContent = t(ready ? 'auto.ready' : 'auto.need');
    readyEl.classList.toggle('is-ok', ready);
  }

  const toggle = document.getElementById('autoToggle');
  if (toggle) {
    toggle.checked = !!lastAuto.enabled;
    toggle.disabled = false; // Windows OCR detector needs no templates
  }
  const row = document.querySelector('.auto-switch-row');
  if (row) row.classList.toggle('is-on', !!lastAuto.enabled);

  const label = document.getElementById('autoToggleLabel');
  if (label) label.textContent = t(lastAuto.enabled ? 'auto.on' : 'auto.off');

  const devBox = document.getElementById('autoDevBox');
  if (devBox) devBox.hidden = !lastAuto.devMode;

  const lastEl = document.getElementById('autoLastResult');
  if (lastEl) {
    const r = lastAuto.enabled ? lastAuto.lastResult : null;
    lastEl.hidden = !r;
    if (r) {
      const when = new Date(r.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      lastEl.textContent = t(r.outcome === 'win' ? 'auto.lastWin' : 'auto.lastLoss').replace('{time}', when);
      lastEl.classList.add('is-ok');
    }
  }

  const focus = document.getElementById('autoFocusText');
  if (focus) {
    if (!lastAuto.enabled) {
      focus.textContent = t('auto.disabledOff');
    } else if (lastAuto.winOcrError && !(lastAuto.winOcrLangs || []).length) {
      focus.textContent = t('auto.ocrError');
    } else if (!lastAuto.gameRunning) {
      focus.textContent = t('auto.gameOff');
    } else if (lastAuto.state === 'match') {
      focus.textContent = t('auto.watching');
    } else if (lastAuto.state === 'menu') {
      focus.textContent = t('auto.menu');
    } else {
      focus.textContent = t('auto.focusOff');
    }
    // Where frames come from: OBS (preferred) or the screen-capture fallback.
    if (lastAuto.enabled && lastAuto.gameRunning && lastAuto.captureVia) {
      focus.textContent += ' · ' + t(lastAuto.captureVia === 'obs' ? 'auto.viaObs' : 'auto.viaScreen');
    }
  }

  renderAutoRank();
  renderAutoQueue();

  applyDevAutomationUI();
  const previewWrap = document.getElementById('autoZonePreviewWrap');
  if (previewWrap) previewWrap.hidden = !lastAuto.devMode || !lastAuto.zoneReady;
  if (lastAuto.devMode && lastAuto.enabled && lastAuto.zoneReady) startAutoPreviewPoll();
  else stopAutoPreviewPoll();
  if (lastAuto.devMode && lastDebug) renderAutoModeBanner(lastDebug);
}

// Auto rank (alpha): its own switch; it only runs after auto win/loss counts a match.
function renderAutoRank() {
  const toggle = document.getElementById('autoRankToggle');
  const on = !!lastAuto.rankAuto;
  if (toggle) toggle.checked = on;
  document.querySelector('.auto-rank-row')?.classList.toggle('is-on', on);
  const text = document.getElementById('autoRankText');
  if (text) {
    if (!on) text.textContent = t('auto.rank.off');
    else if (!lastAuto.enabled) text.textContent = t('auto.rank.needAuto');
    else if (lastAuto.rankWatch) text.textContent = t('auto.rank.watching');
    else text.textContent = t('auto.rank.on');
  }
  const lastEl = document.getElementById('autoLastRank');
  if (lastEl) {
    const r = on ? lastAuto.lastRank : null;
    // The progress screen was seen after the last good read, but the rank on it
    // did not read: say so, with the text OCR saw (helps tell a bad crop from a font issue).
    const miss = on ? lastAuto.rankMiss : null;
    const showMiss = miss && (!r || new Date(miss.at) > new Date(r.at));
    const when = (at) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const roleName = (id) => (id === 'open' ? t('auto.rank.open') : t(`role.${id}`));
    lastEl.hidden = !r && !showMiss;
    lastEl.classList.toggle('is-ok', !showMiss && !!r);
    lastEl.classList.toggle('is-warn', !!showMiss);
    if (showMiss) {
      lastEl.textContent = t('auto.rank.miss')
        .replace('{role}', roleName(miss.role))
        .replace('{text}', miss.rankText ? `«${miss.rankText}»` : '—')
        .replace('{time}', when(miss.at));
    } else if (r) {
      lastEl.textContent = t('auto.rank.last')
        .replace('{role}', roleName(r.role))
        .replace('{rank}', `${r.tier} ${r.division}`)
        .replace('{time}', when(r.at));
    }
  }
}

// Auto Competitive / Quick Play (alpha): off = only the switch on the Live page
// (and its hotkeys) changes the mode.
function renderAutoQueue() {
  const toggle = document.getElementById('autoQueueToggle');
  const on = !!lastAuto.queueAuto;
  if (toggle) toggle.checked = on;
  document.querySelector('.auto-queue-row')?.classList.toggle('is-on', on);
  const text = document.getElementById('autoQueueText');
  if (text) text.textContent = t(!on ? 'auto.queue.off' : !lastAuto.enabled ? 'auto.queue.needAuto' : 'auto.queue.on');
}

for (const [id, path] of [['autoRankToggle', 'rank'], ['autoQueueToggle', 'queue']]) {
  document.getElementById(id)?.addEventListener('change', async (e) => {
    const on = !!e.target.checked;
    try {
      const st = await api(`/api/automation/${path}?enabled=${on ? '1' : '0'}`, { method: 'POST' });
      renderAutoStatus(st);
    } catch (err) {
      e.target.checked = !on;
      setAutoFeedback('bad', String(err.message || err), '');
    }
  });
}

async function refreshAutoStatus() {
  try {
    const st = await api('/api/automation/status');
    renderAutoStatus(st);
  } catch {
    /* ignore */
  }
}

document.getElementById('autoToggle')?.addEventListener('change', async (e) => {
  const on = !!e.target.checked;
  try {
    const st = await api(`/api/automation/toggle?enabled=${on ? '1' : '0'}`, { method: 'POST' });
    renderAutoStatus(st);
  } catch (err) {
    e.target.checked = !on;
    setAutoFeedback('bad', String(err.message || err), '');
  }
});

async function uploadTemplate(kind, file, zone) {
  if (!file) return;
  setAutoFeedback('warn', t('auto.uploading'), '');
  const body = new FormData();
  body.append('file', file);
  if (zone) {
    body.append('zoneX', String(zone.xPct));
    body.append('zoneY', String(zone.yPct));
    body.append('zoneW', String(zone.wPct));
    body.append('zoneH', String(zone.hPct));
  }
  try {
    const res = await fetch(`/api/automation/capture?kind=${encodeURIComponent(kind)}`, {
      method: 'POST',
      body,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    if (data?.status) renderAutoStatus(data.status);
    if (!res.ok) {
      if (data?.analysis) showAutoAnalysis(data.analysis, { rejected: true });
      else if (String(data?.error || '').includes('template_too_similar_to_other')) {
        setAutoFeedback('bad', t('auto.tooSimilar'), t('auto.uploadHint'));
      } else if (String(data?.error || '').includes('template_wrong_kind')) {
        setAutoFeedback('bad', t('auto.wrongKind'), t('auto.uploadHint'));
      } else if (String(data?.error || '').includes('zone')) {
        setAutoFeedback('bad', t('auto.roi.required'), '');
      } else if (/decode|PNG|JPG|image/i.test(String(data?.error || text || ''))) {
        setAutoFeedback('bad', t('auto.badFile'), t('auto.uploadHint'));
      } else {
        setAutoFeedback('bad', String(data?.error || text || res.statusText), t('auto.uploadHint'));
      }
      return;
    }
    if (data.analysis) showAutoAnalysis(data.analysis);
    else setAutoFeedback('ok', t('auto.analysisOk', { n: data.status?.winQuality || data.status?.lossQuality || 100 }), '');
    closeRoiModal();
    refreshLivePreview();
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), t('auto.uploadHint'));
  }
}

async function deleteTemplate(kind) {
  try {
    const data = await api(`/api/automation/capture?kind=${encodeURIComponent(kind)}&delete=1`, { method: 'POST' });
    if (data.status) renderAutoStatus(data.status);
    clearAutoFeedback();
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
}

function bindAutoUpload(inputId, kind, chipId) {
  const input = document.getElementById(inputId);
  const chip = document.getElementById(chipId);
  input?.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (file) openRoiPicker(kind, file);
  });
  if (!chip) return;
  chip.addEventListener('dragover', (e) => {
    e.preventDefault();
    chip.dataset.drag = '1';
  });
  chip.addEventListener('dragleave', () => { chip.dataset.drag = '0'; });
  chip.addEventListener('drop', async (e) => {
    e.preventDefault();
    chip.dataset.drag = '0';
    const file = e.dataTransfer?.files?.[0];
    if (file) openRoiPicker(kind, file);
  });
}

bindAutoUpload('autoWinFile', 'win', 'autoWinChip');
bindAutoUpload('autoLossFile', 'loss', 'autoLossChip');
bindRoiEditor();
document.getElementById('autoZoneEditBtn')?.addEventListener('click', openZoneEditorFromPreview);
document.getElementById('autoSwapTemplatesBtn')?.addEventListener('click', async () => {
  try {
    const data = await api('/api/automation/swap', { method: 'POST' });
    if (data.status) renderAutoStatus(data.status);
    setAutoFeedback('ok', t('auto.swapDone'), t('auto.swapHint'));
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
});
document.getElementById('autoResetDefaultsBtn')?.addEventListener('click', async () => {
  if (!window.confirm(t('auto.resetDefaultsConfirm'))) return;
  try {
    const data = await api('/api/automation/reset-defaults', { method: 'POST' });
    if (data.status) renderAutoStatus(data.status);
    refreshLivePreview();
    setAutoFeedback('ok', t('auto.resetDefaultsDone'), '');
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
});
document.getElementById('autoDeleteWinBtn')?.addEventListener('click', () => deleteTemplate('win'));
document.getElementById('autoDeleteLossBtn')?.addEventListener('click', () => deleteTemplate('loss'));

let lastDebug = null;
let autoDebugPollTimer = 0;

function formatProbeLine(p) {
  if (!p) return '';
  const time = p.at ? new Date(p.at).toLocaleTimeString() : '—';
  const win = p.winDistance >= 0 ? `${p.winDistance}/${p.winSimilarityPct ?? 0}%` : '—';
  const loss = p.lossDistance >= 0 ? `${p.lossDistance}/${p.lossSimilarityPct ?? 0}%` : '—';
  let match = '—';
  if (p.applied) match = `+${p.match || '?'}`;
  else if (p.wouldTrigger) match = `${p.match || '?'}?`;
  else if (p.rejectedReason) match = `×${p.match || '?'}`;
  const src = p.source || '';
  const title = (p.windowTitle || p.notes || p.rejectedReason || '').slice(0, 40);
  return { time, win, loss, match, src, title, hit: !!p.applied };
}

function renderDebugLast(probe) {
  const el = document.getElementById('autoDebugLast');
  if (!el || !probe) return;
  el.hidden = false;
  el.classList.toggle('is-hit', !!probe.applied);
  const parts = [];
  parts.push(`<strong>${escapeHtml(t('auto.debug.last'))}</strong>`);
  if (probe.applied) {
    parts.push(escapeHtml(t('auto.debug.applied', { match: probe.match })));
  } else if (probe.wouldTrigger && probe.rejectedReason === 'dry_run') {
    parts.push(escapeHtml(t('auto.debug.peekDryRun', { match: probe.match })));
  } else if (probe.wouldTrigger) {
    parts.push(escapeHtml(t('auto.debug.peek', { match: probe.match })));
  } else {
    parts.push(escapeHtml(t('auto.debug.noMatch')));
  }
  if (probe.winDistance >= 0) {
    parts.push(escapeHtml(t('auto.debug.winDist', { d: probe.winDistance, p: probe.winSimilarityPct ?? 0 })));
  }
  if (probe.lossDistance >= 0) {
    parts.push(escapeHtml(t('auto.debug.lossDist', { d: probe.lossDistance, p: probe.lossSimilarityPct ?? 0 })));
  }
  if (probe.ocrText) {
    parts.push(escapeHtml(t('auto.debug.ocrText', { text: probe.ocrText })));
  }
  if (probe.endScreenActive != null) {
    parts.push(escapeHtml(t('auto.debug.endScreen', { on: probe.endScreenActive ? 'yes' : 'no' })));
  }
  if (probe.goldPct != null || probe.defeatPct != null) {
    parts.push(escapeHtml(t('auto.debug.colors', { gold: probe.goldPct ?? 0, defeat: probe.defeatPct ?? 0 })));
  }
  if (probe.mlWinPct != null || probe.mlLossPct != null || probe.mlNonePct != null) {
    parts.push(escapeHtml(t('auto.debug.mlSplit', {
      win: probe.mlWinPct ?? 0,
      loss: probe.mlLossPct ?? 0,
      none: probe.mlNonePct ?? 0,
    })));
  }
  if (probe.mlConfidencePct != null && probe.mlConfidencePct > 0 && probe.mlWinPct == null) {
    parts.push(escapeHtml(t('auto.debug.mlConf', { n: probe.mlConfidencePct })));
  }
  parts.push(escapeHtml(t('auto.debug.threshold', { n: probe.threshold ?? 5 })));
  if (probe.windowTitle) parts.push(escapeHtml(probe.windowTitle));
  if (probe.notes) parts.push(escapeHtml(probe.notes));
  if (probe.cropSaved) parts.push(escapeHtml(probe.cropSaved));
  el.innerHTML = parts.join('<br>');
}

function renderDebugLog(entries) {
  const box = document.getElementById('autoDebugLogBox');
  if (!box) return;
  const list = Array.isArray(entries) ? entries : [];
  if (!list.length) {
    box.innerHTML = `<p class="setup-note" style="padding:10px;margin:0">${escapeHtml(t('auto.debug.empty'))}</p>`;
    return;
  }
  const rows = list.slice().reverse().map((p) => {
    const line = formatProbeLine(p);
    return `<tr class="${line.hit ? 'hit' : ''}"><td>${escapeHtml(line.time)}</td><td>${escapeHtml(line.src)}</td><td>${escapeHtml(line.win)}</td><td>${escapeHtml(line.loss)}</td><td>${escapeHtml(line.match)}</td><td>${escapeHtml(line.title)}</td></tr>`;
  }).join('');
  box.innerHTML = `<table><thead><tr><th>time</th><th>src</th><th>win</th><th>loss</th><th>match</th><th>info</th></tr></thead><tbody>${rows}</tbody></table>`;
}

function renderAutoModeBanner(debug) {
  const el = document.getElementById('autoModeBanner');
  if (!el) return;
  const test = !!debug?.testMode;
  const dry = !!debug?.dryRun;
  const enabled = !!lastAuto?.enabled;
  let key = 'auto.mode.prodOff';
  let level = '';
  if (test && dry) {
    key = 'auto.mode.testDry';
    level = 'warn';
  } else if (test && !dry) {
    key = 'auto.mode.testLive';
    level = 'warn';
  } else if (!test && enabled) {
    key = 'auto.mode.prodOn';
    level = 'ok';
  } else if (!test && !enabled) {
    key = 'auto.mode.prodOff';
    level = '';
  }
  const parts = [t(key)];
  if (debug?.lastApplied?.match) {
    parts.push(t('auto.mode.lastApplied', {
      match: debug.lastApplied.match,
      time: new Date(debug.lastApplied.at).toLocaleTimeString(),
    }));
  }
  if (debug?.ocrReady === false) {
    parts.push(t('auto.debug.ocrReady', { status: t('auto.debug.ocrMissing') }));
  } else if (debug?.ocrReady && !debug?.mlReady) {
    parts.push(t('auto.debug.ocrReady', { status: t('auto.debug.ocrOk') }));
  }
  if (debug?.textReady) {
    parts.push(t('auto.debug.textReady', { note: debug.textNote || '' }));
  } else if (debug?.mlReady) {
    parts.push(t('auto.debug.mlReady', { note: debug.mlNote || '' }));
    if (debug.mlAutoWin || debug.mlAutoLoss) {
      parts.push(`auto: win=${debug.mlAutoWin || 0} loss=${debug.mlAutoLoss || 0}`);
    }
  }
  el.hidden = false;
  el.className = `auto-mode-banner${level ? ` is-${level}` : ''}`;
  el.textContent = parts.join(' · ');
}

function renderDebugStatus(st) {
  lastDebug = st || lastDebug;
  if (!lastDebug) return;
  renderAutoModeBanner(lastDebug);
  const pathEl = document.getElementById('autoDebugPath');
  if (pathEl && lastDebug.logPath) {
    pathEl.textContent = t('auto.debug.path', { path: lastDebug.logPath });
  }
  const testEl = document.getElementById('autoTestMode');
  const logEl = document.getElementById('autoDebugLog');
  const dryEl = document.getElementById('autoDryRun');
  const capEl = document.getElementById('autoCaptureSource');
  const thrEl = document.getElementById('autoMatchThreshold');
  if (testEl) testEl.checked = !!lastDebug.testMode;
  if (logEl) logEl.checked = !!lastDebug.debugLog;
  if (dryEl) dryEl.checked = !!lastDebug.dryRun;
  if (capEl && lastDebug.captureSource) capEl.value = lastDebug.captureSource;
  if (thrEl && lastDebug.matchThreshold) thrEl.value = String(lastDebug.matchThreshold);
  if (lastDebug.lastProbe) renderDebugLast(lastDebug.lastProbe);
}

async function refreshDebugLog() {
  try {
    const data = await api('/api/automation/debug/log?limit=40');
    if (data.debug) {
      lastDebug = data.debug;
      renderDebugStatus(data.debug);
    }
    renderDebugLog(data.entries);
  } catch {
    /* ignore */
  }
}

async function setDebugFlag(name, value) {
  try {
    const st = await api(`/api/automation/debug?${encodeURIComponent(name)}=${value ? '1' : '0'}`, { method: 'POST' });
    renderDebugStatus(st);
    await refreshDebugLog();
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
}

document.getElementById('autoTestMode')?.addEventListener('change', (e) => setDebugFlag('testMode', e.target.checked));
document.getElementById('autoDebugLog')?.addEventListener('change', (e) => setDebugFlag('debugLog', e.target.checked));
document.getElementById('autoDryRun')?.addEventListener('change', (e) => setDebugFlag('dryRun', e.target.checked));
document.getElementById('autoCaptureSource')?.addEventListener('change', async (e) => {
  try {
    const st = await api(`/api/automation/debug?captureSource=${encodeURIComponent(e.target.value)}`, { method: 'POST' });
    renderDebugStatus(st);
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
});
document.getElementById('autoMatchThreshold')?.addEventListener('change', async (e) => {
  const n = Math.max(5, Math.min(32, Number(e.target.value) || 12));
  e.target.value = String(n);
  try {
    const st = await api(`/api/automation/debug?matchThreshold=${n}`, { method: 'POST' });
    renderDebugStatus(st);
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
});

document.getElementById('autoProbeBtn')?.addEventListener('click', async () => {
  setAutoFeedback('warn', t('auto.debug.probing'), '');
  try {
    const data = await api('/api/automation/debug/probe', { method: 'POST' });
    if (data.probe) renderDebugLast(data.probe);
    if (data.debug) renderDebugStatus(data.debug);
    await refreshDebugLog();
    clearAutoFeedback();
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
});

document.getElementById('autoDebugClearBtn')?.addEventListener('click', async () => {
  try {
    const data = await api('/api/automation/debug/clear', { method: 'POST' });
    renderDebugStatus(data.debug);
    renderDebugLog([]);
    clearAutoFeedback();
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
});

async function saveTrainingCrop(label) {
  setAutoFeedback('warn', t('auto.debug.probing'), '');
  try {
    const data = await api(`/api/automation/debug/train?label=${encodeURIComponent(label)}`, { method: 'POST' });
    setAutoFeedback('ok', data.path || label, t('auto.debug.mlHint'));
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
}

document.getElementById('autoTrainWinBtn')?.addEventListener('click', () => saveTrainingCrop('win'));
document.getElementById('autoTrainLossBtn')?.addEventListener('click', () => saveTrainingCrop('loss'));

document.getElementById('autoDebugFile')?.addEventListener('change', async (e) => {
  const file = e.target.files?.[0];
  e.target.value = '';
  if (!file) return;
  setAutoFeedback('warn', t('auto.debug.probing'), '');
  const body = new FormData();
  body.append('file', file);
  try {
    const res = await fetch('/api/automation/debug/test', { method: 'POST', body });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || res.statusText);
    if (data.probe) renderDebugLast(data.probe);
    if (data.debug) renderDebugStatus(data.debug);
    await refreshDebugLog();
    clearAutoFeedback();
  } catch (err) {
    setAutoFeedback('bad', String(err.message || err), '');
  }
});

document.getElementById('autoDebugPanel')?.addEventListener('toggle', () => {
  const open = document.getElementById('autoDebugPanel')?.open;
  if (open) {
    refreshDebugLog();
    if (!autoDebugPollTimer) autoDebugPollTimer = setInterval(refreshDebugLog, 2000);
  } else if (autoDebugPollTimer) {
    clearInterval(autoDebugPollTimer);
    autoDebugPollTimer = 0;
  }
});

async function initAutoDebug() {
  try {
    const st = await api('/api/automation/debug');
    renderDebugStatus(st);
  } catch {
    /* ignore */
  }
}
initAutoDebug();

let knownAppVersion = '';
let awaitingServerRestart = false;
let updateWaitTimer = 0;

async function fetchVersionInfo() {
  try {
    const res = await fetch('/api/version', { cache: 'no-store' });
    if (!res.ok) return {};
    return await res.json();
  } catch {
    return {};
  }
}

async function fetchAppVersion() {
  return String((await fetchVersionInfo()).version || '');
}

function reloadAdminFresh(ver) {
  const url = new URL(location.href);
  url.searchParams.delete('update');
  if (ver) url.searchParams.set('_v', ver);
  else url.searchParams.set('_t', String(Date.now()));
  location.replace(url.toString());
}

async function maybeReloadAfterUpdate() {
  const ver = await fetchAppVersion();
  if (!ver) return;
  if (awaitingServerRestart) {
    const target = latestUpdateInfo?.latest || '';
    if ((target && ver === target) || (knownAppVersion && ver !== knownAppVersion)) {
      setStatusKey('update.reloading', true);
      reloadAdminFresh(ver);
    }
    return;
  }
  if (knownAppVersion && ver !== knownAppVersion) {
    reloadAdminFresh(ver);
  }
}

function waitForServerRestart() {
  awaitingServerRestart = true;
  const previousVersion = knownAppVersion;
  clearInterval(updateWaitTimer);
  let tries = 0;
  updateWaitTimer = setInterval(async () => {
    tries += 1;
    const ver = await fetchAppVersion();
    if (ver && previousVersion && ver !== previousVersion) {
      clearInterval(updateWaitTimer);
      awaitingServerRestart = false;
      reloadAdminFresh(ver);
      return;
    }
    if (ver) {
      // Still the old version: it either has not closed yet or came back after a failed install.
      const st = await api('/api/update/status').catch(() => null);
      if (st?.phase === 'failed') {
        clearInterval(updateWaitTimer);
        awaitingServerRestart = false;
        setUpdateRun(st);
        return;
      }
    }
    if (tries > 120) {
      clearInterval(updateWaitTimer);
      awaitingServerRestart = false;
      setUpdateRun({ phase: 'failed', code: 'restart', latest: updateRun?.latest });
    }
  }, 1000);
}

// The update card: what the app is doing right now, or why it did not work.
let updatePollTimer = 0;
const UPDATE_STEPS = ['update.stepDownload', 'update.stepCheck', 'update.stepRestart'];
const UPDATE_PHASE_STEP = { downloading: 0, verifying: 1, restarting: 2 };

function updateMb(bytes) {
  return (Number(bytes || 0) / (1024 * 1024)).toFixed(0);
}

function setUpdateRun(next) {
  updateRun = next;
  if (next) {
    const banner = document.getElementById('updateBanner');
    if (banner) banner.hidden = false;
  }
  renderUpdateRun();
}

function renderUpdateRun() {
  const banner = document.getElementById('updateBanner');
  const box = document.getElementById('updateRun');
  if (!banner || !box) return;
  const run = updateRun;
  const failed = run?.phase === 'failed';
  banner.classList.toggle('is-failed', failed);
  box.hidden = !run;
  document.getElementById('updateHead').hidden = !!run;
  if (run) document.getElementById('updateNotes').hidden = true;
  if (!run) return;

  const latest = run.latest || latestUpdateInfo?.latest || '';
  let title;
  let text;
  let percent = 0;
  if (failed) {
    title = t('update.failedTitle');
    text = t(`update.err.${run.code}`);
    if (text === `update.err.${run.code}`) text = t('update.err.unknown');
  } else if (run.phase === 'downloading') {
    title = t('update.runDownload', { latest });
    text = run.total
      ? t('update.runDownloadSub', { done: updateMb(run.done), total: updateMb(run.total) })
      : t('update.runConnecting');
    percent = run.total ? Math.round((run.done / run.total) * 100) : 0;
  } else if (run.phase === 'verifying') {
    title = t('update.runCheck');
    text = t('update.runCheckSub');
    percent = 100;
  } else {
    title = t('update.runRestart');
    text = t('update.runRestartSub');
    percent = 100;
  }
  document.getElementById('updateRunTitle').textContent = title;
  document.getElementById('updateRunText').textContent = text;
  const detail = document.getElementById('updateRunDetail');
  detail.textContent = run.detail || '';
  // Known causes already have a translated message; raw text is only for the unexpected.
  detail.hidden = !(failed && run.code === 'unknown' && run.detail);
  document.getElementById('updateBar').hidden = failed;
  document.getElementById('updateBarFill').style.width = `${percent}%`;

  // A failure marks the step it stopped on.
  const failStep = run.code === 'locked' || run.code === 'restart' ? 2 : run.code === 'start' ? 1 : 0;
  const current = failed ? failStep : UPDATE_PHASE_STEP[run.phase] ?? 0;
  document.getElementById('updateSteps').innerHTML = UPDATE_STEPS.map((key, i) => {
    const cls = i < current ? 'done' : i === current ? (failed ? 'fail' : 'now') : '';
    return `<li class="${cls}">${i < current ? '✓ ' : ''}${t(key)}</li>`;
  }).join('');

  // After a failed restart nothing may be running, so don't promise otherwise.
  const alive = failed && run.code !== 'restart';
  const safe = document.getElementById('updateRunSafe');
  safe.textContent = alive ? t('update.safe', { current: knownAppVersion || latestUpdateInfo?.current || '' }) : '';
  safe.hidden = !alive;
  document.getElementById('updateFailActions').hidden = !failed;
  document.getElementById('updateRetryBtn').hidden = !alive;
  if (latestUpdateInfo?.htmlUrl) document.getElementById('updateManualLink').href = latestUpdateInfo.htmlUrl;
}

function pollUpdateStatus() {
  clearInterval(updatePollTimer);
  updatePollTimer = setInterval(async () => {
    let st;
    try {
      st = await api('/api/update/status');
    } catch {
      // The server is gone: the swap is under way.
      clearInterval(updatePollTimer);
      if (updateRun) updateRun = { ...updateRun, phase: 'restarting' };
      renderUpdateRun();
      waitForServerRestart();
      return;
    }
    if (st.phase === 'idle') return;
    setUpdateRun(st);
    if (st.phase === 'failed') {
      clearInterval(updatePollTimer);
    } else if (st.phase === 'restarting') {
      clearInterval(updatePollTimer);
      waitForServerRestart();
    }
  }, 500);
}

async function startUpdate() {
  setUpdateRun({ phase: 'downloading', latest: latestUpdateInfo?.latest });
  try {
    await api('/api/update/apply', { method: 'POST' });
    pollUpdateStatus();
  } catch (err) {
    setUpdateRun({ phase: 'failed', code: 'unknown', detail: String(err.message || err) });
  }
}

// A page opened or reloaded mid-update picks up where the app is; a failed install shows here too.
async function resumeUpdateRun() {
  const st = await api('/api/update/status').catch(() => null);
  if (!st || st.phase === 'idle') return;
  setUpdateRun(st);
  if (st.phase === 'restarting') waitForServerRestart();
  else if (st.phase !== 'failed') pollUpdateStatus();
}

document.getElementById('updateRetryBtn')?.addEventListener('click', startUpdate);
document.getElementById('updateCloseBtn')?.addEventListener('click', async () => {
  await api('/api/update/status', { method: 'DELETE' }).catch(() => {});
  setUpdateRun(null);
  const banner = document.getElementById('updateBanner');
  if (latestUpdateInfo?.available && latestUpdateInfo?.latest) renderUpdateBanner(latestUpdateInfo);
  else if (banner) banner.hidden = true;
});

// Release notes come from docs/releases/vX.Y.Z.md: an optional summary line, then
// "What's new" bullets and "What happens when you update" bullets. Everything after
// an "## English" heading is the English version.
const UPDATE_NEW_SHOWN = 5;
let updateNotesExpanded = false;

function parseReleaseNotes(body, lang) {
  const parts = String(body || '').replace(/\r\n/g, '\n').split(/^#{1,3}\s*English\s*$/im);
  const part = lang === 'en' && parts.length > 1 ? parts[1] : parts[0];
  let summary = '';
  const sections = [];
  let cur = null;
  for (const raw of part.split('\n')) {
    const line = raw.trim();
    if (!line || /^(-{3,}|\*{3,})$/.test(line)) continue;
    if (/^#{1,6}\s/.test(line)) {
      cur = { items: [] };
      sections.push(cur);
      continue;
    }
    const item = line.match(/^[-*]\s+(.*)$/);
    if (item) {
      if (!cur) {
        cur = { items: [] };
        sections.push(cur);
      }
      cur.items.push(item[1]);
    } else if (!summary && !cur) {
      summary = line;
    }
  }
  const lists = sections.filter((s) => s.items.length);
  return { summary, news: lists[0]?.items || [], keep: lists[1]?.items || [] };
}

function releaseInlineHtml(md) {
  return escapeHtml(md)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function majorOf(v) {
  const m = String(v || '').match(/^v?(\d+)\./);
  return m ? Number(m[1]) : 0;
}

function renderUpdateBanner(info) {
  const notes = parseReleaseNotes(info.body, uiLang);
  const nameTail = String(info.name || '').split(/\s[—–-]\s/).slice(1).join(' — ');
  const summary = notes.summary || (uiLang === 'en' ? '' : nameTail);
  document.getElementById('updateBannerTitle').textContent = t('update.title', { latest: info.latest });
  document.getElementById('updateMajorBadge').hidden = majorOf(info.latest) <= majorOf(info.current);
  document.getElementById('updateBannerText').textContent =
    [t('update.current', { current: info.current || '?' }), summary].filter(Boolean).join(' · ');

  const shown = updateNotesExpanded ? notes.news : notes.news.slice(0, UPDATE_NEW_SHOWN);
  document.getElementById('updateNewBox').hidden = !notes.news.length;
  document.getElementById('updateNewList').innerHTML = shown.map((s) => `<li>${releaseInlineHtml(s)}</li>`).join('');
  const more = document.getElementById('updateMoreBtn');
  const hiddenCount = notes.news.length - UPDATE_NEW_SHOWN;
  more.hidden = hiddenCount <= 0;
  more.textContent = updateNotesExpanded ? t('update.less') : t('update.more', { n: hiddenCount });

  document.getElementById('updateKeepBox').hidden = !notes.keep.length;
  document.getElementById('updateKeepList').innerHTML = notes.keep.map((s) => `<li><span>${releaseInlineHtml(s)}</span></li>`).join('');
  const gh = document.getElementById('updateGhLink');
  gh.href = info.htmlUrl || `https://github.com/ARTJ1/OBS-Stream-Widget-Statistics-v2/releases/tag/${info.latest}`;
  document.getElementById('updateNotes').hidden = false;
  if (updateRun) renderUpdateRun();
}

document.getElementById('updateMoreBtn')?.addEventListener('click', () => {
  updateNotesExpanded = !updateNotesExpanded;
  if (latestUpdateInfo) renderUpdateBanner(latestUpdateInfo);
});

async function checkForUpdates({ forceBanner = false } = {}) {
  try {
    const info = await api('/api/update/check?force=1');
    const verEl = document.getElementById('appVersion');
    if (verEl && info.current) verEl.textContent = info.current;
    if (info.current) knownAppVersion = info.current;
    latestUpdateInfo = info;
    const banner = document.getElementById('updateBanner');
    if (!banner) return;
    if (info.available && info.latest) {
      renderUpdateBanner(info);
      banner.hidden = false;
      if (forceBanner) banner.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } else {
      banner.hidden = true;
      if (info.error) setStatus(String(info.error));
      else if (forceBanner && !info.skipped) setStatusKey('update.none', true);
    }
    await resumeUpdateRun();
  } catch {
    /* offline / no github */
  }
}

document.getElementById('updateLaterBtn')?.addEventListener('click', () => {
  const banner = document.getElementById('updateBanner');
  if (banner) banner.hidden = true;
});
document.getElementById('updateApplyBtn')?.addEventListener('click', startUpdate);

document.getElementById('gameSelect')?.addEventListener('change', async (e) => {
  try {
    const snap = await api(`/api/game?set=${encodeURIComponent(e.target.value)}`, { method: 'POST' });
    renderState(snap);
    setStatusKey('msg.updated', true);
  } catch (err) {
    setStatus(String(err.message || err));
  }
});
document.getElementById('queueSeg')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-queue]');
  if (!btn || btn.classList.contains('active')) return;
  try {
    const snap = await api(`/api/queue?set=${encodeURIComponent(btn.dataset.queue)}`, { method: 'POST' });
    renderState(snap);
    setStatusKey('msg.updated', true);
  } catch (err) {
    setStatus(String(err.message || err));
  }
});
document.getElementById('gameModeSelect')?.addEventListener('change', async (e) => {
  try {
    const snap = await api(`/api/mode?set=${encodeURIComponent(e.target.value)}`, { method: 'POST' });
    renderState(snap);
    setStatusKey('msg.updated', true);
  } catch (err) {
    setStatus(String(err.message || err));
  }
});
document.getElementById('gameRoleSelect')?.addEventListener('change', async (e) => {
  try {
    const snap = await api(`/api/role?set=${encodeURIComponent(e.target.value)}`, { method: 'POST' });
    renderState(snap);
    setStatusKey('msg.updated', true);
  } catch (err) {
    setStatus(String(err.message || err));
  }
});

async function saveRoleCycleFromUI() {
  const roles = [...document.querySelectorAll('input[name="roleCycle"]:checked')].map((el) => el.value);
  if (!roles.length) {
    setStatus(`${t('main.roleCycle')}: 1+`);
    document.querySelector('input[name="roleCycle"][value="tank"]').checked = true;
    return;
  }
  try {
    const snap = await api('/api/role-cycle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roleCycle: roles }),
    });
    renderState(snap);
    setStatusKey('msg.updated', true);
  } catch (err) {
    setStatus(String(err.message || err));
  }
}
document.getElementById('roleCycleRow')?.addEventListener('change', (e) => {
  if (e.target?.name === 'roleCycle') saveRoleCycleFromUI();
});

document.getElementById('uiLangSelect')?.addEventListener('change', (e) => {
  applyUiLang(e.target.value, { persist: true });
});
document.getElementById('langSeg')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-lang]');
  if (!btn) return;
  applyUiLang(btn.dataset.lang, { persist: true });
});
document.getElementById('themeSeg')?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-theme-set]');
  if (!btn) return;
  applyUiTheme(btn.dataset.themeSet, { persist: true });
});

window.AdminFAQ?.init({
  sendPreviewDemo,
  onDemo: (action) => {
    const map = {
      win: 'msg.previewWin',
      loss: 'msg.previewLoss',
      rankShowcase: 'msg.previewRank',
      fillCycle: 'msg.previewFill',
      fullCycle: 'msg.previewFill',
    };
    const key = map[action];
    if (key) setStatusKey(key, true);
  },
});
window.addEventListener('admin-i18n', () => {
  window.AdminFAQ?.refreshI18n?.();
  refreshLocalizedDynamicUI();
});

boot().catch((err) => setStatus(String(err.message || err)));
