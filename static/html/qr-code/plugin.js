import {
  FALLBACK_CONFIG,
  I18N,
  normalizeConfig,
  resolveActivePreset,
  renderQrWidget,
} from './shared.js';

const rootEl = document.getElementById('qr-root');

let config = normalizeConfig(FALLBACK_CONFIG);
let rotateIndex = 0;
let rotateTimer = null;
let lastRenderKey = '';

function resolveLocale() {
  if (config.locale && config.locale !== 'auto' && I18N[config.locale]) {
    return config.locale;
  }
  const sdkLocale = typeof Dambo !== 'undefined' && Dambo.i18n ? Dambo.i18n.getLocale() : '';
  if (sdkLocale && I18N[sdkLocale]) return sdkLocale;
  const nav = (navigator.language || 'zh-CN').toLowerCase();
  if (nav.startsWith('ja')) return 'ja';
  if (nav.startsWith('en')) return 'en';
  return 'zh-CN';
}

function t(key) {
  const loc = resolveLocale();
  const dict = I18N[loc] || I18N['zh-CN'];
  return dict[key] || I18N['zh-CN'][key] || key;
}

function getRotatablePresets() {
  return config.presets.filter((p) => String(p.content || '').trim().length > 0);
}

function currentPresetAndRotation() {
  if (config.auto_rotate) {
    const valid = getRotatablePresets();
    if (valid.length > 1) {
      const idx = ((rotateIndex % valid.length) + valid.length) % valid.length;
      return { preset: valid[idx], rotationCount: valid.length, rotationIndex: idx };
    }
  }
  return {
    preset: resolveActivePreset(config),
    rotationCount: 0,
    rotationIndex: -1,
  };
}

function render(animate = false) {
  document.documentElement.lang = resolveLocale();
  document.title = t('plugin_title');

  const { preset, rotationCount, rotationIndex } = currentPresetAndRotation();
  const nextKey = JSON.stringify({
    preset,
    rotationCount,
    rotationIndex,
    logo_url: config.logo_url,
    logo_scale: config.logo_scale,
    logo_radius: config.logo_radius,
    fg_color: config.fg_color,
    bg_color: config.bg_color,
    module_style: config.module_style,
    container_mode: config.container_mode,
    caption_position: config.caption_position,
    card_bg_color: config.card_bg_color,
    card_opacity: config.card_opacity,
    card_padding: config.card_padding,
    card_radius: config.card_radius,
  });

  if (nextKey === lastRenderKey && rootEl.childElementCount > 0) return;
  const shouldAnimate = animate && lastRenderKey !== '';
  lastRenderKey = nextKey;

  const { widget } = renderQrWidget(rootEl, config, preset, {
    t,
    rotationCount,
    rotationIndex,
  });

  if (shouldAnimate && widget) {
    widget.classList.add('is-entering');
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        widget.classList.remove('is-entering');
      });
    });
  }
}

function restartRotationTimer() {
  if (rotateTimer) {
    clearInterval(rotateTimer);
    rotateTimer = null;
  }
  if (!config.auto_rotate) return;
  const valid = getRotatablePresets();
  if (valid.length <= 1) return;

  const ms = Math.max(3000, config.rotate_interval_sec * 1000);
  rotateTimer = setInterval(() => {
    rotateIndex = (rotateIndex + 1) % valid.length;
    render(true);
  }, ms);
}

function applyConfig(rawCfg, animate) {
  const prevActive = config.active_preset_id;
  config = normalizeConfig(rawCfg);

  // Align rotation start index with the active preset when scene or active preset changes
  if (config.auto_rotate) {
    const valid = getRotatablePresets();
    const activeIdx = valid.findIndex((p) => p.id === config.active_preset_id);
    if (prevActive !== config.active_preset_id || rotateIndex >= valid.length) {
      rotateIndex = activeIdx >= 0 ? activeIdx : 0;
    }
  } else {
    rotateIndex = 0;
  }

  render(animate);
  restartRotationTimer();
}

async function boot() {
  try {
    const initial = await Dambo.config.get();
    applyConfig(initial, false);
  } catch (_) {
    applyConfig(FALLBACK_CONFIG, false);
  }

  Dambo.config.watch((nextCfg) => {
    applyConfig(nextCfg, true);
  });

  window.addEventListener('dambo-locale-changed', () => {
    lastRenderKey = '';
    render(false);
  });
}

boot();
