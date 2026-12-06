import {
  sceneUrlKey,
  findSceneByRef,
  updateUrlSceneParam,
  createToast,
  copyToClipboard,
  createI18n,
  createAuthModalController,
  delegateActions,
} from '/sdk/shared/manage-kit.js';

import {
  MAX_PRESETS,
  FALLBACK_CONFIG,
  I18N,
  normalizeConfig,
  normalizeHex,
  generatePresetId,
  resolveActivePreset,
  renderQrWidget,
} from './shared.js';

const { el } = Dambo.utils;
const $ = (id) => document.getElementById(id);

let scenes = [];
let editingSceneId = 0;
let state = normalizeConfig(FALLBACK_CONFIG);
let selectedPresetId = state.active_preset_id;
let assets = [];
let dirty = false;
let saving = false;
let uploading = false;
let previewBg = 'checker';

const i18n = createI18n({
  dict: I18N,
  defaultLocale: 'zh-CN',
});
const t = (key, vars) => i18n.t(key, vars);

const showToast = createToast($('toast'));

const authModal = createAuthModalController({
  modalEl: $('auth-modal'),
  inputEl: $('auth-token-input'),
  errorEl: $('auth-error-text'),
  cancelBtn: $('btn-auth-cancel'),
  submitBtn: $('btn-auth-submit'),
  onUnlock: async (token) => {
    await Dambo.plugin.unlockManage(token);
  },
});

async function runWithAuthRetry(fn) {
  try {
    return await fn();
  } catch (err) {
    if (err?.status === 401 || err?.code === 'UNAUTHORIZED') {
      const unlocked = await authModal.open('');
      if (unlocked) return await fn();
      return null;
    }
    throw err;
  }
}

function setDirty(next) {
  dirty = Boolean(next);
  const dot = $('save-dirty-dot');
  if (dot) dot.classList.toggle('hidden', !dirty);
}

function formatSceneName(sc) {
  if (!sc || Number(sc.id) <= 0) return t('scene_unselected');
  const preset = String(sc.preset_key || '').trim().toLowerCase();
  const map = {
    chat: 'scene_preset_chat',
    game: 'scene_preset_game',
    singing: 'scene_preset_singing',
    watch: 'scene_preset_watch',
  };
  return map[preset] ? t(map[preset]) : (sc.name || `#${sc.id}`);
}

function getSceneKey(sc) {
  if (!sc) return '';
  return String(sc.url_key || '').trim() || sceneUrlKey(sc);
}

function currentSceneName() {
  const found = scenes.find((s) => Number(s.id) === Number(editingSceneId));
  return formatSceneName(found || { id: editingSceneId });
}

function resolveEffectiveLocale() {
  if (state.locale && state.locale !== 'auto' && I18N[state.locale]) return state.locale;
  return Dambo.i18n.getLocale();
}

function applyI18n() {
  const loc = resolveEffectiveLocale();
  i18n.setLocale(loc);
  document.documentElement.lang = loc;
  document.title = t('manage_title');
  i18n.applyLocale(document);
  $('inp-preset-title').placeholder = t('ph_preset_title');
  $('inp-preset-subtitle').placeholder = t('ph_preset_subtitle');
  $('inp-preset-content').placeholder = t('ph_preset_content');
  $('auth-token-input').placeholder = t('auth_placeholder');
  renderSceneOptions();
  renderPresetList();
  renderAssetGrid();
  renderPreview();
}

function renderSceneOptions() {
  const sel = $('scene-select');
  sel.replaceChildren();
  if (!scenes.length) {
    sel.appendChild(el('option', { value: '0', text: t('scene_unselected') }));
    return;
  }
  for (const sc of scenes) {
    const opt = el('option', {
      value: String(sc.id),
      text: formatSceneName(sc),
    });
    if (Number(sc.id) === Number(editingSceneId)) opt.selected = true;
    sel.appendChild(opt);
  }
}

function getSelectedPreset() {
  return state.presets.find((p) => p.id === selectedPresetId)
    || resolveActivePreset(state);
}

function ensureValidSelection() {
  if (!state.presets.length) {
    selectedPresetId = '';
    state.active_preset_id = '';
    return;
  }
  if (!state.presets.some((p) => p.id === state.active_preset_id)) {
    state.active_preset_id = state.presets[0].id;
  }
  if (!state.presets.some((p) => p.id === selectedPresetId)) {
    selectedPresetId = state.active_preset_id;
  }
}

function renderPresetList() {
  ensureValidSelection();
  const listEl = $('preset-list');
  listEl.replaceChildren();

  if (!state.presets.length) {
    listEl.appendChild(el('div', { className: 'muted-sm', text: t('presets_empty') }));
    return;
  }

  state.presets.forEach((p, idx) => {
    const isActive = p.id === state.active_preset_id;
    const isSelected = p.id === selectedPresetId;

    const top = el('div', { className: 'preset-top' }, [
      el('span', { className: 'preset-name', text: p.title || t('new_preset_title') }),
    ]);
    if (isActive) {
      top.appendChild(el('span', { className: 'badge-active', text: t('badge_active') }));
    }

    const info = el('div', { className: 'preset-info' }, [
      top,
      el('div', { className: 'preset-url mono', text: p.content || '—' }),
    ]);

    const actions = el('div', { className: 'preset-actions' });
    if (!isActive) {
      actions.appendChild(el('button', {
        type: 'button',
        className: 'tb-btn tb-btn-sm tb-btn-accent',
        text: t('btn_activate'),
        attrs: { 'data-action': 'activate-preset', 'data-id': p.id },
      }));
    }
    actions.appendChild(el('button', {
      type: 'button',
      className: 'tb-btn tb-btn-sm',
      text: '↑',
      attrs: {
        'data-action': 'move-preset',
        'data-id': p.id,
        'data-dir': '-1',
        title: t('btn_move_up'),
        ...(idx === 0 ? { disabled: 'true' } : {}),
      },
    }));
    actions.appendChild(el('button', {
      type: 'button',
      className: 'tb-btn tb-btn-sm',
      text: '↓',
      attrs: {
        'data-action': 'move-preset',
        'data-id': p.id,
        'data-dir': '1',
        title: t('btn_move_down'),
        ...(idx === state.presets.length - 1 ? { disabled: 'true' } : {}),
      },
    }));
    actions.appendChild(el('button', {
      type: 'button',
      className: 'tb-btn tb-btn-sm',
      text: t('btn_duplicate'),
      attrs: { 'data-action': 'dup-preset', 'data-id': p.id },
    }));
    actions.appendChild(el('button', {
      type: 'button',
      className: 'tb-btn tb-btn-sm tb-btn-danger',
      text: t('btn_delete'),
      attrs: { 'data-action': 'del-preset', 'data-id': p.id },
    }));

    const row = el('div', {
      className: isSelected ? 'preset-row is-selected' : 'preset-row',
      attrs: { 'data-action': 'select-preset', 'data-id': p.id },
    }, [info, actions]);

    listEl.appendChild(row);
  });
}

function renderPresetEditor() {
  const preset = getSelectedPreset();
  const editor = $('preset-editor');
  if (!preset) {
    editor.classList.add('hidden');
    return;
  }
  editor.classList.remove('hidden');
  if ($('inp-preset-title').value !== preset.title) $('inp-preset-title').value = preset.title;
  if ($('inp-preset-subtitle').value !== preset.subtitle) $('inp-preset-subtitle').value = preset.subtitle;
  if ($('inp-preset-content').value !== preset.content) $('inp-preset-content').value = preset.content;
}

function renderStyleControls() {
  $('chk-auto-rotate').checked = state.auto_rotate;
  $('inp-rotate-interval').value = String(state.rotate_interval_sec);
  $('rot-interval-wrap').classList.toggle('hidden', !state.auto_rotate);

  $('rng-logo-scale').value = String(state.logo_scale);
  $('val-logo-scale').textContent = `${Math.round(state.logo_scale * 100)}%`;
  $('rng-logo-radius').value = String(state.logo_radius);
  $('val-logo-radius').textContent = `${state.logo_radius}%`;
  $('btn-clear-logo').disabled = !state.logo_url;

  $('inp-fg-color').value = state.fg_color;
  $('inp-fg-hex').value = state.fg_color;
  $('inp-bg-color').value = state.bg_color;
  $('inp-bg-hex').value = state.bg_color;

  $('btn-style-square').classList.toggle('active', state.module_style === 'square');
  $('btn-style-rounded').classList.toggle('active', state.module_style === 'rounded');
  $('btn-mode-minimal').classList.toggle('active', state.container_mode === 'minimal');
  $('btn-mode-card').classList.toggle('active', state.container_mode === 'card');
  $('btn-pos-top').classList.toggle('active', state.caption_position === 'top');
  $('btn-pos-bottom').classList.toggle('active', state.caption_position === 'bottom');

  $('card-style-group').classList.toggle('hidden', state.container_mode === 'minimal');
  $('inp-card-bg').value = state.card_bg_color;
  $('inp-card-hex').value = state.card_bg_color;
  $('rng-card-opacity').value = String(state.card_opacity);
  $('val-card-opacity').textContent = `${Math.round(state.card_opacity * 100)}%`;
  $('rng-card-padding').value = String(state.card_padding);
  $('val-card-padding').textContent = `${state.card_padding}px`;
  $('rng-card-radius').value = String(state.card_radius);
  $('val-card-radius').textContent = `${state.card_radius}px`;
  $('locale-select').value = state.locale;
}

function renderAssetGrid() {
  const grid = $('logo-asset-grid');
  grid.replaceChildren();

  const imageAssets = assets.filter((a) => {
    const url = Dambo.assets.url(a.url);
    return Boolean(url) && !/\.(mp4|webm|mov)$/i.test(url);
  });

  if (!imageAssets.length) {
    grid.appendChild(el('div', { className: 'muted-sm', text: t('logo_assets_empty') }));
    return;
  }

  for (const a of imageAssets) {
    const safeUrl = Dambo.assets.url(a.url);
    const isSelected = Boolean(safeUrl && safeUrl === state.logo_url);
    const img = el('img', { className: 'asset-thumb', attrs: { src: safeUrl, alt: a.name || '' } });
    const meta = el('div', { className: 'asset-meta' }, [
      el('span', { className: 'asset-name', text: isSelected ? t('badge_logo_selected') : (a.name || a.id) }),
    ]);

    if (a.source !== 'preset') {
      meta.appendChild(el('button', {
        type: 'button',
        className: 'asset-del-btn',
        text: '×',
        attrs: {
          'data-action': 'del-asset',
          'data-id': a.id,
          title: t('btn_delete'),
        },
      }));
    }

    const card = el('div', {
      className: isSelected ? 'asset-card is-selected' : 'asset-card',
      attrs: { 'data-action': 'select-logo', 'data-url': safeUrl },
    }, [img, meta]);

    grid.appendChild(card);
  }
}

function renderPreview() {
  const preset = getSelectedPreset();
  const validList = state.presets.filter((p) => String(p.content || '').trim().length > 0);
  const rotIdx = state.auto_rotate && validList.length > 1
    ? Math.max(0, validList.findIndex((p) => p.id === (preset && preset.id)))
    : -1;

  const { qr } = renderQrWidget($('preview-mount'), state, preset, {
    t,
    rotationCount: state.auto_rotate ? validList.length : 0,
    rotationIndex: rotIdx,
  });

  $('meta-version').textContent = qr.ok ? `${t('meta_version')} ${qr.version} (${qr.size}×${qr.size})` : `${t('meta_version')} -`;
  $('meta-ecc').textContent = `${t('meta_ecc')} ${qr.ecc}`;
  $('meta-bytes').textContent = `${qr.byteLength} ${t('meta_bytes')}`;

  const showRot = state.auto_rotate && validList.length > 1;
  $('meta-rot-badge').classList.toggle('hidden', !showRot);
  $('btn-preview-next').classList.toggle('hidden', !showRot);
}

function markMutated() {
  setDirty(true);
  renderPresetList();
  renderPresetEditor();
  renderStyleControls();
  renderAssetGrid();
  renderPreview();
}

async function refreshAssets() {
  try {
    const res = await Dambo.assets.list();
    assets = Array.isArray(res?.assets) ? res.assets : (Array.isArray(res) ? res : []);
  } catch (_) {
    assets = [];
  }
  renderAssetGrid();
}

async function uploadLogoFile(file) {
  if (!file || uploading) return;
  uploading = true;
  $('ui-drop-title').textContent = t('drop_uploading');
  try {
    const res = await runWithAuthRetry(() => Dambo.assets.upload(file, { name: file.name }));
    if (!res) return;
    const uploadedUrl = Dambo.assets.url(res?.asset?.url || res?.url || '');
    await refreshAssets();
    if (uploadedUrl) {
      state.logo_url = uploadedUrl;
      markMutated();
    }
    showToast(t('toast_uploaded'), 'ok');
  } catch (err) {
    showToast(t('toast_upload_failed', { error: err?.message || String(err) }), 'danger');
  } finally {
    uploading = false;
    $('ui-drop-title').textContent = t('drop_title');
  }
}

async function deleteAsset(assetId) {
  const asset = assets.find((a) => a.id === assetId);
  if (!asset) return;
  if (!window.confirm(t('confirm_delete_asset', { name: asset.name || asset.id }))) return;
  try {
    const ok = await runWithAuthRetry(() => Dambo.assets.remove(asset.id).then(() => true));
    if (!ok) return;
    if (state.logo_url && state.logo_url === Dambo.assets.url(asset.url)) {
      state.logo_url = '';
      markMutated();
    }
    await refreshAssets();
    showToast(t('toast_deleted_asset', { name: asset.name || asset.id }), 'ok');
  } catch (err) {
    showToast(t('toast_delete_failed', { error: err?.message || String(err) }), 'danger');
  }
}

async function loadSceneConfig(sceneId) {
  editingSceneId = Number(sceneId || 0);
  const matched = findSceneByRef(scenes, editingSceneId);
  if (matched) updateUrlSceneParam(getSceneKey(matched) || matched.id);

  try {
    const raw = editingSceneId > 0
      ? await Dambo.config.getForScene(editingSceneId)
      : await Dambo.config.get();
    state = normalizeConfig(raw);
  } catch (_) {
    state = normalizeConfig(FALLBACK_CONFIG);
  }

  selectedPresetId = state.active_preset_id;
  setDirty(false);
  renderSceneOptions();
  renderPresetList();
  renderPresetEditor();
  renderStyleControls();
  renderAssetGrid();
  renderPreview();
}

async function saveConfig() {
  if (saving) return;
  saving = true;
  $('ui-save-btn-text').textContent = t('btn_saving');
  $('btn-save-sync').disabled = true;
  try {
    const payload = normalizeConfig(state);
    const ok = await runWithAuthRetry(async () => {
      if (editingSceneId > 0) {
        await Dambo.config.setForScene(editingSceneId, payload);
      } else {
        await Dambo.config.set(payload);
      }
      return true;
    });
    if (!ok) return;
    state = payload;
    setDirty(false);
    showToast(t('toast_saved', { scene: currentSceneName() }), 'ok');
  } catch (err) {
    showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
  } finally {
    saving = false;
    $('ui-save-btn-text').textContent = t('btn_save');
    $('btn-save-sync').disabled = false;
  }
}

async function resetCurrentScene() {
  if (!window.confirm(t('confirm_reset_scene'))) return;
  try {
    const payload = normalizeConfig(FALLBACK_CONFIG);
    const ok = await runWithAuthRetry(async () => {
      if (editingSceneId > 0) {
        await Dambo.config.setForScene(editingSceneId, payload);
      } else {
        await Dambo.config.reset();
      }
      return true;
    });
    if (!ok) return;
    state = payload;
    selectedPresetId = state.active_preset_id;
    setDirty(false);
    renderPresetList();
    renderPresetEditor();
    renderStyleControls();
    renderAssetGrid();
    renderPreview();
    showToast(t('toast_reset_ok', { scene: currentSceneName() }), 'ok');
  } catch (err) {
    showToast(t('toast_save_failed', { error: err?.message || String(err) }), 'danger');
  }
}

function bindEvents() {
  delegateActions(document, {
    'copy-scene-url': () => {
      if (editingSceneId <= 0) return;
      const matched = findSceneByRef(scenes, editingSceneId);
      const url = Dambo.scene.appendToUrl(
        `${window.location.origin}/qr-code/`,
        getSceneKey(matched) || editingSceneId
      );
      copyToClipboard(url).then(
        () => showToast(t('toast_copied', { url }), 'ok'),
        () => showToast(t('toast_copy_failed'), 'danger')
      );
    },
    'copy-follow-url': () => {
      const url = `${window.location.origin}/qr-code/`;
      copyToClipboard(url).then(
        () => showToast(t('toast_copied', { url }), 'ok'),
        () => showToast(t('toast_copy_failed'), 'danger')
      );
    },
    'reset-scene': resetCurrentScene,
    save: saveConfig,
    'add-preset': () => {
      if (state.presets.length >= MAX_PRESETS) {
        showToast(t('toast_max_presets', { max: MAX_PRESETS }), 'danger');
        return;
      }
      const next = {
        id: generatePresetId(),
        title: t('new_preset_title'),
        subtitle: t('new_preset_subtitle'),
        content: 'https://',
      };
      state.presets.push(next);
      selectedPresetId = next.id;
      if (!state.active_preset_id) state.active_preset_id = next.id;
      markMutated();
      $('inp-preset-title').focus();
    },
    'select-preset': (row) => {
      const id = row.dataset.id;
      if (!id || id === selectedPresetId) return;
      selectedPresetId = id;
      renderPresetList();
      renderPresetEditor();
      renderPreview();
    },
    'activate-preset': (btn, ev) => {
      ev.stopPropagation();
      const id = btn.dataset.id;
      if (!id) return;
      state.active_preset_id = id;
      selectedPresetId = id;
      markMutated();
    },
    'move-preset': (btn, ev) => {
      ev.stopPropagation();
      const idx = state.presets.findIndex((p) => p.id === btn.dataset.id);
      const dir = Number(btn.dataset.dir || 0);
      const target = idx + dir;
      if (idx < 0 || target < 0 || target >= state.presets.length) return;
      const [moved] = state.presets.splice(idx, 1);
      state.presets.splice(target, 0, moved);
      markMutated();
    },
    'dup-preset': (btn, ev) => {
      ev.stopPropagation();
      if (state.presets.length >= MAX_PRESETS) {
        showToast(t('toast_max_presets', { max: MAX_PRESETS }), 'danger');
        return;
      }
      const src = state.presets.find((p) => p.id === btn.dataset.id);
      if (!src) return;
      const copy = {
        id: generatePresetId(),
        title: `${src.title} (2)`.slice(0, 80),
        subtitle: src.subtitle,
        content: src.content,
      };
      state.presets.push(copy);
      selectedPresetId = copy.id;
      markMutated();
    },
    'del-preset': (btn, ev) => {
      ev.stopPropagation();
      if (state.presets.length <= 1) {
        showToast(t('toast_min_presets'), 'danger');
        return;
      }
      const id = btn.dataset.id;
      state.presets = state.presets.filter((p) => p.id !== id);
      ensureValidSelection();
      markMutated();
    },
    'clear-logo': () => {
      if (!state.logo_url) return;
      state.logo_url = '';
      markMutated();
    },
    'select-logo': (card) => {
      const url = card.dataset.url || '';
      if (!url) return;
      state.logo_url = state.logo_url === url ? '' : url;
      markMutated();
    },
    'del-asset': (btn, ev) => {
      ev.stopPropagation();
      deleteAsset(btn.dataset.id);
    },
    'reset-colors': () => {
      state.fg_color = '#0f172a';
      state.bg_color = '#ffffff';
      markMutated();
    },
    'module-style': (btn) => {
      state.module_style = btn.dataset.val === 'square' ? 'square' : 'rounded';
      markMutated();
    },
    'container-mode': (btn) => {
      state.container_mode = btn.dataset.val === 'minimal' ? 'minimal' : 'card';
      markMutated();
    },
    'caption-pos': (btn) => {
      state.caption_position = btn.dataset.val === 'top' ? 'top' : 'bottom';
      markMutated();
    },
    pbg: (btn) => {
      previewBg = btn.dataset.val || 'checker';
      ['checker', 'dark', 'light'].forEach((k) => {
        $(`btn-pbg-${k}`).classList.toggle('active', k === previewBg);
      });
      const stage = $('preview-stage');
      stage.classList.remove('pbg-checker', 'pbg-dark', 'pbg-light');
      stage.classList.add(`pbg-${previewBg}`);
    },
    'preview-next': () => {
      const valid = state.presets.filter((p) => String(p.content || '').trim().length > 0);
      if (valid.length <= 1) return;
      const curIdx = valid.findIndex((p) => p.id === selectedPresetId);
      const next = valid[(curIdx + 1) % valid.length];
      selectedPresetId = next.id;
      renderPresetList();
      renderPresetEditor();
      renderPreview();
    },
  });

  $('scene-select').addEventListener('change', (ev) => {
    const nextId = Number(ev.target.value || 0);
    if (nextId === editingSceneId) return;
    if (dirty && !window.confirm(t('confirm_unsaved_switch'))) {
      ev.target.value = String(editingSceneId);
      return;
    }
    loadSceneConfig(nextId);
  });

  $('locale-select').addEventListener('change', (ev) => {
    state.locale = ev.target.value || 'auto';
    setDirty(true);
    applyI18n();
  });

  const bindPresetField = (inputId, field) => {
    $(inputId).addEventListener('input', (ev) => {
      const preset = getSelectedPreset();
      if (!preset) return;
      preset[field] = ev.target.value;
      setDirty(true);
      renderPresetList();
      renderPreview();
    });
  };
  bindPresetField('inp-preset-title', 'title');
  bindPresetField('inp-preset-subtitle', 'subtitle');
  bindPresetField('inp-preset-content', 'content');

  $('chk-auto-rotate').addEventListener('change', (ev) => {
    state.auto_rotate = Boolean(ev.target.checked);
    markMutated();
  });

  $('inp-rotate-interval').addEventListener('input', (ev) => {
    const v = Math.round(Number(ev.target.value));
    if (Number.isFinite(v) && v >= 3 && v <= 3600) {
      state.rotate_interval_sec = v;
      setDirty(true);
    }
  });

  $('rng-logo-scale').addEventListener('input', (ev) => {
    state.logo_scale = Math.round(Number(ev.target.value) * 100) / 100;
    $('val-logo-scale').textContent = `${Math.round(state.logo_scale * 100)}%`;
    setDirty(true);
    renderPreview();
  });

  $('rng-logo-radius').addEventListener('input', (ev) => {
    state.logo_radius = Math.round(Number(ev.target.value));
    $('val-logo-radius').textContent = `${state.logo_radius}%`;
    setDirty(true);
    renderPreview();
  });

  const bindColorPair = (pickerId, hexId, field, fallback) => {
    $(pickerId).addEventListener('input', (ev) => {
      state[field] = normalizeHex(ev.target.value, fallback);
      $(hexId).value = state[field];
      setDirty(true);
      renderPreview();
    });
    $(hexId).addEventListener('change', (ev) => {
      state[field] = normalizeHex(ev.target.value, fallback);
      $(hexId).value = state[field];
      $(pickerId).value = state[field];
      setDirty(true);
      renderPreview();
    });
  };
  bindColorPair('inp-fg-color', 'inp-fg-hex', 'fg_color', '#0f172a');
  bindColorPair('inp-bg-color', 'inp-bg-hex', 'bg_color', '#ffffff');
  bindColorPair('inp-card-bg', 'inp-card-hex', 'card_bg_color', '#0f172a');

  $('rng-card-opacity').addEventListener('input', (ev) => {
    state.card_opacity = Math.round(Number(ev.target.value) * 100) / 100;
    $('val-card-opacity').textContent = `${Math.round(state.card_opacity * 100)}%`;
    setDirty(true);
    renderPreview();
  });

  $('rng-card-padding').addEventListener('input', (ev) => {
    state.card_padding = Math.round(Number(ev.target.value));
    $('val-card-padding').textContent = `${state.card_padding}px`;
    setDirty(true);
    renderPreview();
  });

  $('rng-card-radius').addEventListener('input', (ev) => {
    state.card_radius = Math.round(Number(ev.target.value));
    $('val-card-radius').textContent = `${state.card_radius}px`;
    setDirty(true);
    renderPreview();
  });

  // Dropzone for Center Logo upload
  const dropzone = $('logo-dropzone');
  const fileInput = $('logo-file-input');
  dropzone.addEventListener('click', () => fileInput.click());
  dropzone.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter' || ev.key === ' ') {
      ev.preventDefault();
      fileInput.click();
    }
  });
  fileInput.addEventListener('change', () => {
    if (fileInput.files?.length) {
      uploadLogoFile(fileInput.files[0]);
      fileInput.value = '';
    }
  });
  dropzone.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    dropzone.classList.add('drag-over');
  });
  dropzone.addEventListener('dragleave', () => dropzone.classList.remove('drag-over'));
  dropzone.addEventListener('drop', (ev) => {
    ev.preventDefault();
    dropzone.classList.remove('drag-over');
    if (ev.dataTransfer?.files?.length) uploadLogoFile(ev.dataTransfer.files[0]);
  });

  window.addEventListener('dambo-locale-changed', () => {
    if (state.locale === 'auto') applyI18n();
  });
}

async function boot() {
  bindEvents();

  let activeSceneId = 0;
  try {
    const res = await Dambo.scene.list();
    scenes = Array.isArray(res?.scenes) ? res.scenes : (Array.isArray(res) ? res : []);
    activeSceneId = Number(res?.active_scene_id || 0);
  } catch (_) {
    scenes = [];
  }

  const qsScene = Dambo.utils.getQueryParam('scene');
  const matched = qsScene ? findSceneByRef(scenes, qsScene) : null;
  const initialSceneId = matched
    ? Number(matched.id)
    : (activeSceneId || (scenes[0] ? Number(scenes[0].id) : 0));

  await refreshAssets();
  await loadSceneConfig(initialSceneId);
  applyI18n();
}

boot();
