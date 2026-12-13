import {
  sceneUrlKey, findSceneByRef, updateUrlSceneParam, createToast, copyToClipboard, createI18n,
  createAuthModalController, delegateActions, createActionLock, runWithAuthRetry, bindDropzone,
  bindColorPair, bindRange, SCENE_PRESET_LABELS,
} from '/sdk/shared/manage-kit.js';
import {
  MAX_PRESETS, FALLBACK_CONFIG, I18N, normalizeConfig, normalizeHex, generatePresetId,
  resolveActivePreset, renderQrWidget,
} from './shared.js';

const { el } = Dambo.utils;
const $ = (id) => document.getElementById(id);

let scenes = [], editingSceneId = 0, state = normalizeConfig(FALLBACK_CONFIG);
let selectedPresetId = state.active_preset_id, assets = [], dirty = false, previewBg = 'checker';
const withLock = createActionLock();
const i18n = createI18n({ dict: I18N, defaultLocale: 'zh-CN' });
const t = (k, v) => i18n.t(k, v);
const showToast = createToast($('toast'));
const authModal = createAuthModalController({
  modalEl: $('auth-modal'), inputEl: $('auth-token-input'), errorEl: $('auth-error-text'),
  cancelBtn: $('btn-auth-cancel'), submitBtn: $('btn-auth-submit'),
  onUnlock: (token) => Dambo.plugin.unlockManage(token),
});

const setDirty = (next) => { dirty = Boolean(next); $('save-dirty-dot')?.classList.toggle('hidden', !dirty); };
const resolveLocale = () => (state.locale && state.locale !== 'auto' && I18N[state.locale]) ? state.locale : Dambo.i18n.getLocale();
const getSceneKey = (sc) => sc ? (String(sc.url_key || '').trim() || sceneUrlKey(sc)) : '';
const formatSceneName = (sc) => {
  if (!sc || Number(sc.id) <= 0) return t('scene_unselected');
  const labels = SCENE_PRESET_LABELS[resolveLocale()] || SCENE_PRESET_LABELS['zh-CN'];
  return labels[String(sc.preset_key || '').trim().toLowerCase()] || sc.name || `#${sc.id}`;
};
const currentSceneName = () => formatSceneName(scenes.find((s) => Number(s.id) === Number(editingSceneId)) || { id: editingSceneId });
const getSelectedPreset = () => state.presets.find((p) => p.id === selectedPresetId) || resolveActivePreset(state);

function ensureValidSelection() {
  if (!state.presets.length) { selectedPresetId = ''; state.active_preset_id = ''; return; }
  if (!state.presets.some((p) => p.id === state.active_preset_id)) state.active_preset_id = state.presets[0].id;
  if (!state.presets.some((p) => p.id === selectedPresetId)) selectedPresetId = state.active_preset_id;
}

function renderSceneOptions() {
  const sel = $('scene-select');
  if (!scenes.length) { sel.replaceChildren(el('option', { value: '0', text: t('scene_unselected') })); return; }
  sel.replaceChildren(...scenes.map((sc) => el('option', { value: String(sc.id), text: formatSceneName(sc), selected: Number(sc.id) === Number(editingSceneId) })));
}

function renderPresetList() {
  ensureValidSelection();
  const listEl = $('preset-list');
  if (!state.presets.length) { listEl.replaceChildren(el('div', 'muted-sm', t('presets_empty'))); return; }
  listEl.replaceChildren(...state.presets.map((p, idx) => {
    const isActive = p.id === state.active_preset_id;
    return el('div', { className: p.id === selectedPresetId ? 'preset-row is-selected' : 'preset-row', 'data-action': 'select-preset', 'data-id': p.id },
      el('div', 'preset-info',
        el('div', 'preset-top', el('span', 'preset-name', p.title || t('new_preset_title')), isActive && el('span', 'badge-active', t('badge_active'))),
        el('div', 'preset-url mono', p.content || '—')),
      el('div', 'preset-actions',
        !isActive && el('button', { type: 'button', className: 'tb-btn tb-btn-sm tb-btn-accent', text: t('btn_activate'), 'data-action': 'activate-preset', 'data-id': p.id }),
        el('button', { type: 'button', className: 'tb-btn tb-btn-sm', text: '↑', 'data-action': 'move-preset', 'data-id': p.id, 'data-dir': '-1', title: t('btn_move_up'), disabled: idx === 0 }),
        el('button', { type: 'button', className: 'tb-btn tb-btn-sm', text: '↓', 'data-action': 'move-preset', 'data-id': p.id, 'data-dir': '1', title: t('btn_move_down'), disabled: idx === state.presets.length - 1 }),
        el('button', { type: 'button', className: 'tb-btn tb-btn-sm', text: t('btn_duplicate'), 'data-action': 'dup-preset', 'data-id': p.id }),
        el('button', { type: 'button', className: 'tb-btn tb-btn-sm tb-btn-danger', text: t('btn_delete'), 'data-action': 'del-preset', 'data-id': p.id }))
    );
  }));
}

function renderPresetEditor() {
  const p = getSelectedPreset();
  $('preset-editor').classList.toggle('hidden', !p);
  if (!p) return;
  if ($('inp-preset-title').value !== p.title) $('inp-preset-title').value = p.title;
  if ($('inp-preset-subtitle').value !== p.subtitle) $('inp-preset-subtitle').value = p.subtitle;
  if ($('inp-preset-content').value !== p.content) $('inp-preset-content').value = p.content;
}

function renderStyleControls() {
  $('chk-auto-rotate').checked = state.auto_rotate;
  $('inp-rotate-interval').value = String(state.rotate_interval_sec);
  $('rot-interval-wrap').classList.toggle('hidden', !state.auto_rotate);
  $('rng-logo-scale').value = String(state.logo_scale); $('val-logo-scale').textContent = `${Math.round(state.logo_scale * 100)}%`;
  $('rng-logo-radius').value = String(state.logo_radius); $('val-logo-radius').textContent = `${state.logo_radius}%`;
  $('btn-clear-logo').disabled = !state.logo_url;
  $('inp-fg-color').value = $('inp-fg-hex').value = state.fg_color;
  $('inp-bg-color').value = $('inp-bg-hex').value = state.bg_color;
  $('btn-style-square').classList.toggle('active', state.module_style === 'square');
  $('btn-style-rounded').classList.toggle('active', state.module_style === 'rounded');
  $('btn-mode-minimal').classList.toggle('active', state.container_mode === 'minimal');
  $('btn-mode-card').classList.toggle('active', state.container_mode === 'card');
  $('btn-pos-top').classList.toggle('active', state.caption_position === 'top');
  $('btn-pos-bottom').classList.toggle('active', state.caption_position === 'bottom');
  $('card-style-group').classList.toggle('hidden', state.container_mode === 'minimal');
  $('inp-card-bg').value = $('inp-card-hex').value = state.card_bg_color;
  $('rng-card-opacity').value = String(state.card_opacity); $('val-card-opacity').textContent = `${Math.round(state.card_opacity * 100)}%`;
  $('rng-card-padding').value = String(state.card_padding); $('val-card-padding').textContent = `${state.card_padding}px`;
  $('rng-card-radius').value = String(state.card_radius); $('val-card-radius').textContent = `${state.card_radius}px`;
  $('locale-select').value = state.locale;
}

function renderAssetGrid() {
  const grid = $('logo-asset-grid');
  const imgs = assets.filter((a) => { const u = Dambo.assets.url(a.url); return u && !/\.(mp4|webm|mov)$/i.test(u); });
  if (!imgs.length) { grid.replaceChildren(el('div', 'muted-sm', t('logo_assets_empty'))); return; }
  grid.replaceChildren(...imgs.map((a) => {
    const safeUrl = Dambo.assets.url(a.url), isSelected = Boolean(safeUrl && safeUrl === state.logo_url);
    return el('div', { className: isSelected ? 'asset-card is-selected' : 'asset-card', 'data-action': 'select-logo', 'data-url': safeUrl },
      el('img', { className: 'asset-thumb', src: safeUrl, alt: a.name || '' }),
      el('div', 'asset-meta',
        el('span', 'asset-name', isSelected ? t('badge_logo_selected') : (a.name || a.id)),
        a.source !== 'preset' && el('button', { type: 'button', className: 'asset-del-btn', text: '×', 'data-action': 'del-asset', 'data-id': a.id, title: t('btn_delete') })));
  }));
}

async function renderPreview() {
  const preset = getSelectedPreset();
  const validList = state.presets.filter((p) => String(p.content || '').trim().length > 0);
  const rotIdx = state.auto_rotate && validList.length > 1 ? Math.max(0, validList.findIndex((p) => p.id === preset?.id)) : -1;
  const { qr, stale } = await renderQrWidget($('preview-mount'), state, preset, { t, rotationCount: state.auto_rotate ? validList.length : 0, rotationIndex: rotIdx });
  if (stale) return;
  $('meta-version').textContent = qr.ok ? `${t('meta_version')} ${qr.version} (${qr.size}×${qr.size})` : `${t('meta_version')} -`;
  $('meta-ecc').textContent = `${t('meta_ecc')} ${qr.ecc}`;
  $('meta-bytes').textContent = `${qr.byteLength} ${t('meta_bytes')}`;
  const showRot = state.auto_rotate && validList.length > 1;
  $('meta-rot-badge').classList.toggle('hidden', !showRot);
  $('btn-preview-next').classList.toggle('hidden', !showRot);
}

const renderAll = () => { renderPresetList(); renderPresetEditor(); renderStyleControls(); renderAssetGrid(); renderPreview(); };
const markMutated = () => { setDirty(true); renderAll(); };

function applyI18n() {
  const loc = resolveLocale();
  i18n.setLocale(loc); document.documentElement.lang = loc; document.title = t('manage_title');
  i18n.applyLocale(document);
  $('inp-preset-title').placeholder = t('ph_preset_title');
  $('inp-preset-subtitle').placeholder = t('ph_preset_subtitle');
  $('inp-preset-content').placeholder = t('ph_preset_content');
  $('auth-token-input').placeholder = t('auth_placeholder');
  renderSceneOptions(); renderPresetList(); renderAssetGrid(); renderPreview();
}

async function refreshAssets() {
  try { const r = await Dambo.assets.list(); assets = Array.isArray(r?.assets) ? r.assets : (Array.isArray(r) ? r : []); } catch (_) { assets = []; }
  renderAssetGrid();
}

async function uploadLogoFile(file) {
  if (!file) return;
  await withLock('upload', async () => {
    $('ui-drop-title').textContent = t('drop_uploading');
    try {
      const res = await runWithAuthRetry(() => Dambo.assets.upload(file, { name: file.name }), authModal);
      if (!res) return;
      const uploadedUrl = Dambo.assets.url(res?.asset?.url || res?.url || '');
      await refreshAssets();
      if (uploadedUrl) { state.logo_url = uploadedUrl; markMutated(); }
      showToast(t('toast_uploaded'), 'ok');
    } catch (err) { showToast(t('toast_upload_failed', { error: err?.message || String(err) }), 'danger'); }
    finally { $('ui-drop-title').textContent = t('drop_title'); }
  });
}

async function deleteAsset(assetId) {
  const asset = assets.find((a) => a.id === assetId);
  if (!asset || !confirm(t('confirm_delete_asset', { name: asset.name || asset.id }))) return;
  try {
    if (!await runWithAuthRetry(() => Dambo.assets.remove(asset.id).then(() => true), authModal)) return;
    if (state.logo_url && state.logo_url === Dambo.assets.url(asset.url)) { state.logo_url = ''; markMutated(); }
    await refreshAssets();
    showToast(t('toast_deleted_asset', { name: asset.name || asset.id }), 'ok');
  } catch (err) { showToast(t('toast_delete_failed', { error: err?.message || String(err) }), 'danger'); }
}

async function loadSceneConfig(sceneId) {
  editingSceneId = Number(sceneId || 0);
  const matched = findSceneByRef(scenes, editingSceneId);
  if (matched) updateUrlSceneParam(getSceneKey(matched) || matched.id);
  try { state = normalizeConfig(editingSceneId > 0 ? await Dambo.config.getForScene(editingSceneId) : await Dambo.config.get()); }
  catch (_) { state = normalizeConfig(FALLBACK_CONFIG); }
  selectedPresetId = state.active_preset_id;
  setDirty(false); renderSceneOptions(); renderAll();
}

async function saveConfig() {
  await withLock('save', async () => {
    $('ui-save-btn-text').textContent = t('btn_saving'); $('btn-save-sync').disabled = true;
    try {
      const payload = normalizeConfig(state);
      const ok = await runWithAuthRetry(async () => {
        if (editingSceneId > 0) await Dambo.config.setForScene(editingSceneId, payload);
        else await Dambo.config.set(payload);
        return true;
      }, authModal);
      if (!ok) return;
      state = payload; setDirty(false);
      showToast(t('toast_saved', { scene: currentSceneName() }), 'ok');
    } catch (err) { showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger'); }
    finally { $('ui-save-btn-text').textContent = t('btn_save'); $('btn-save-sync').disabled = false; }
  });
}

async function resetCurrentScene() {
  if (!confirm(t('confirm_reset_scene'))) return;
  try {
    const payload = normalizeConfig(FALLBACK_CONFIG);
    const ok = await runWithAuthRetry(async () => {
      if (editingSceneId > 0) await Dambo.config.setForScene(editingSceneId, payload);
      else await Dambo.config.reset();
      return true;
    }, authModal);
    if (!ok) return;
    state = payload; selectedPresetId = state.active_preset_id; setDirty(false); renderAll();
    showToast(t('toast_reset_ok', { scene: currentSceneName() }), 'ok');
  } catch (err) { showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger'); }
}

const copyUrl = (url) => copyToClipboard(url).then(() => showToast(t('toast_copied', { url }), 'ok'), () => showToast(t('toast_copy_failed'), 'danger'));

function bindEvents() {
  delegateActions(document, {
    'copy-scene-url': () => { if (editingSceneId > 0) copyUrl(Dambo.scene.appendToUrl(`${location.origin}/qr-code/`, getSceneKey(findSceneByRef(scenes, editingSceneId)) || editingSceneId)); },
    'copy-follow-url': () => copyUrl(`${location.origin}/qr-code/`),
    'reset-scene': resetCurrentScene, save: saveConfig,
    'add-preset': () => {
      if (state.presets.length >= MAX_PRESETS) return showToast(t('toast_max_presets', { max: MAX_PRESETS }), 'danger');
      const next = { id: generatePresetId(), title: t('new_preset_title'), subtitle: t('new_preset_subtitle'), content: 'https://' };
      state.presets.push(next); selectedPresetId = next.id;
      if (!state.active_preset_id) state.active_preset_id = next.id;
      markMutated(); $('inp-preset-title').focus();
    },
    'select-preset': (row) => { if (row.dataset.id && row.dataset.id !== selectedPresetId) { selectedPresetId = row.dataset.id; renderPresetList(); renderPresetEditor(); renderPreview(); } },
    'activate-preset': (btn, ev) => { ev.stopPropagation(); if (btn.dataset.id) { state.active_preset_id = selectedPresetId = btn.dataset.id; markMutated(); } },
    'move-preset': (btn, ev) => {
      ev.stopPropagation();
      const idx = state.presets.findIndex((p) => p.id === btn.dataset.id), target = idx + Number(btn.dataset.dir || 0);
      if (idx < 0 || target < 0 || target >= state.presets.length) return;
      state.presets.splice(target, 0, state.presets.splice(idx, 1)[0]); markMutated();
    },
    'dup-preset': (btn, ev) => {
      ev.stopPropagation();
      if (state.presets.length >= MAX_PRESETS) return showToast(t('toast_max_presets', { max: MAX_PRESETS }), 'danger');
      const src = state.presets.find((p) => p.id === btn.dataset.id); if (!src) return;
      const copy = { id: generatePresetId(), title: `${src.title} (2)`.slice(0, 80), subtitle: src.subtitle, content: src.content };
      state.presets.push(copy); selectedPresetId = copy.id; markMutated();
    },
    'del-preset': (btn, ev) => {
      ev.stopPropagation();
      if (state.presets.length <= 1) return showToast(t('toast_min_presets'), 'danger');
      state.presets = state.presets.filter((p) => p.id !== btn.dataset.id); ensureValidSelection(); markMutated();
    },
    'clear-logo': () => { if (state.logo_url) { state.logo_url = ''; markMutated(); } },
    'select-logo': (card) => { const u = card.dataset.url || ''; if (u) { state.logo_url = state.logo_url === u ? '' : u; markMutated(); } },
    'del-asset': (btn, ev) => { ev.stopPropagation(); deleteAsset(btn.dataset.id); },
    'reset-colors': () => { state.fg_color = '#0f172a'; state.bg_color = '#ffffff'; markMutated(); },
    'module-style': (btn) => { state.module_style = btn.dataset.val === 'square' ? 'square' : 'rounded'; markMutated(); },
    'container-mode': (btn) => { state.container_mode = btn.dataset.val === 'minimal' ? 'minimal' : 'card'; markMutated(); },
    'caption-pos': (btn) => { state.caption_position = btn.dataset.val === 'top' ? 'top' : 'bottom'; markMutated(); },
    pbg: (btn) => {
      previewBg = btn.dataset.val || 'checker';
      ['checker', 'dark', 'light'].forEach((k) => $(`btn-pbg-${k}`).classList.toggle('active', k === previewBg));
      $('preview-stage').className = `preview-stage bg-${previewBg}`;
    },
    'preview-next': () => {
      const valid = state.presets.filter((p) => String(p.content || '').trim().length > 0);
      if (valid.length <= 1) return;
      selectedPresetId = valid[(valid.findIndex((p) => p.id === selectedPresetId) + 1) % valid.length].id;
      renderPresetList(); renderPresetEditor(); renderPreview();
    },
  });

  $('scene-select').addEventListener('change', (ev) => {
    const nextId = Number(ev.target.value || 0);
    if (nextId === editingSceneId) return;
    if (dirty && !confirm(t('confirm_unsaved_switch'))) { ev.target.value = String(editingSceneId); return; }
    loadSceneConfig(nextId);
  });
  $('locale-select').addEventListener('change', (ev) => { state.locale = ev.target.value || 'auto'; setDirty(true); applyI18n(); });
  [['inp-preset-title', 'title'], ['inp-preset-subtitle', 'subtitle'], ['inp-preset-content', 'content']].forEach(([id, f]) =>
    $(id).addEventListener('input', (ev) => { const p = getSelectedPreset(); if (!p) return; p[f] = ev.target.value; setDirty(true); renderPresetList(); renderPreview(); }));
  $('chk-auto-rotate').addEventListener('change', (ev) => { state.auto_rotate = Boolean(ev.target.checked); markMutated(); });
  $('inp-rotate-interval').addEventListener('input', (ev) => { const v = Math.round(Number(ev.target.value)); if (Number.isFinite(v) && v >= 3 && v <= 3600) { state.rotate_interval_sec = v; setDirty(true); } });

  const onStyle = (f) => (v) => { state[f] = v; setDirty(true); renderPreview(); };
  bindRange($('rng-logo-scale'), $('val-logo-scale'), { parse: (v) => Math.round(Number(v) * 100) / 100, format: (v) => `${Math.round(v * 100)}%`, onChange: onStyle('logo_scale') });
  bindRange($('rng-logo-radius'), $('val-logo-radius'), { parse: (v) => Math.round(Number(v)), format: (v) => `${v}%`, onChange: onStyle('logo_radius') });
  bindColorPair($('inp-fg-color'), $('inp-fg-hex'), (v) => normalizeHex(v, '#0f172a'), onStyle('fg_color'));
  bindColorPair($('inp-bg-color'), $('inp-bg-hex'), (v) => normalizeHex(v, '#ffffff'), onStyle('bg_color'));
  bindColorPair($('inp-card-bg'), $('inp-card-hex'), (v) => normalizeHex(v, '#0f172a'), onStyle('card_bg_color'));
  bindRange($('rng-card-opacity'), $('val-card-opacity'), { parse: (v) => Math.round(Number(v) * 100) / 100, format: (v) => `${Math.round(v * 100)}%`, onChange: onStyle('card_opacity') });
  bindRange($('rng-card-padding'), $('val-card-padding'), { parse: (v) => Math.round(Number(v)), format: (v) => `${v}px`, onChange: onStyle('card_padding') });
  bindRange($('rng-card-radius'), $('val-card-radius'), { parse: (v) => Math.round(Number(v)), format: (v) => `${v}px`, onChange: onStyle('card_radius') });
  bindDropzone($('logo-dropzone'), $('logo-file-input'), (files) => uploadLogoFile(files[0]));
  window.addEventListener('dambo-locale-changed', () => { if (state.locale === 'auto') applyI18n(); });
}

async function boot() {
  bindEvents();
  let activeSceneId = 0;
  try {
    const res = await Dambo.scene.list();
    scenes = Array.isArray(res?.scenes) ? res.scenes : (Array.isArray(res) ? res : []);
    activeSceneId = Number(res?.active_scene_id || res?.active_scene || 0);
  } catch (_) { scenes = []; }
  const qs = Dambo.utils.getQueryParam('scene');
  const matched = qs ? findSceneByRef(scenes, qs) : null;
  await refreshAssets();
  await loadSceneConfig(matched ? Number(matched.id) : (activeSceneId || Number(scenes[0]?.id || 0)));
  applyI18n();
}

boot();
