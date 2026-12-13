import { FALLBACK_CONFIG, I18N, normalizeConfig, resolveActivePreset, renderQrWidget } from './shared.js';

const rootEl = document.getElementById('qr-root');
let config = normalizeConfig(FALLBACK_CONFIG);
let rotateIndex = 0, rotateTimer = null, lastRenderKey = '';

const resolveLocale = () => Dambo.utils.resolveLocale(config.locale);
const t = Dambo.utils.createTranslator(I18N, resolveLocale);
const validPresets = () => config.presets.filter((p) => String(p.content || '').trim().length > 0);

function currentPresetAndRotation() {
  if (config.auto_rotate) {
    const valid = validPresets();
    if (valid.length > 1) {
      const idx = ((rotateIndex % valid.length) + valid.length) % valid.length;
      return { preset: valid[idx], rotationCount: valid.length, rotationIndex: idx };
    }
  }
  return { preset: resolveActivePreset(config), rotationCount: 0, rotationIndex: -1 };
}

async function render(animate = false) {
  document.documentElement.lang = resolveLocale();
  document.title = t('plugin_title');
  const { preset, rotationCount, rotationIndex } = currentPresetAndRotation();
  const nextKey = JSON.stringify([preset, rotationCount, rotationIndex, config.logo_url, config.logo_scale, config.logo_radius, config.fg_color, config.bg_color, config.module_style, config.container_mode, config.caption_position, config.card_bg_color, config.card_opacity, config.card_padding, config.card_radius]);
  if (nextKey === lastRenderKey && rootEl.childElementCount > 0) return;
  const shouldAnimate = animate && lastRenderKey !== '';
  lastRenderKey = nextKey;

  const { widget } = await renderQrWidget(rootEl, config, preset, { t, rotationCount, rotationIndex });
  if (shouldAnimate && widget) {
    widget.classList.add('is-entering');
    requestAnimationFrame(() => requestAnimationFrame(() => widget.classList.remove('is-entering')));
  }
}

function restartRotationTimer() {
  if (rotateTimer) { clearInterval(rotateTimer); rotateTimer = null; }
  const valid = config.auto_rotate ? validPresets() : [];
  if (valid.length <= 1) return;
  rotateTimer = setInterval(() => { rotateIndex = (rotateIndex + 1) % valid.length; render(true); }, Math.max(3000, config.rotate_interval_sec * 1000));
}

function applyConfig(rawCfg, animate) {
  const prevActive = config.active_preset_id;
  config = normalizeConfig(rawCfg);
  if (config.auto_rotate) {
    const valid = validPresets(), activeIdx = valid.findIndex((p) => p.id === config.active_preset_id);
    if (prevActive !== config.active_preset_id || rotateIndex >= valid.length) rotateIndex = activeIdx >= 0 ? activeIdx : 0;
  } else rotateIndex = 0;
  render(animate);
  restartRotationTimer();
}

async function boot() {
  try { applyConfig(await Dambo.config.get(), false); } catch (_) { applyConfig(FALLBACK_CONFIG, false); }
  Dambo.config.watch((nextCfg) => applyConfig(nextCfg, true));
  window.addEventListener('dambo-locale-changed', () => { lastRenderKey = ''; render(false); });
}

boot();
