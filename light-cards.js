// ============================================================
// Light and group cards - the ONE copy of the card UI, used by both the
// Lights page (lights.html) and the Home page (index.html).
//
// Change a preset, animation, slider or status message here and both
// pages get it. Don't build light cards in a page's own HTML: the Home
// page used to have its own copy, which is how it fell behind.
//
// Every card carries data-kind ("light" / "group"), data-id (the light or
// group id) and data-card (unique per card on the page, so two Home boxes
// showing the same light open and close separately).
// ============================================================
import {
  auth, rtdb, escapeHtml, writeLightDesired, rgbToHex, pickTextColors
} from "./app-shared.js";
import {
  ref, update, set, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// ============================================================
// "Presets and custom" dropdown - shared by light and group cards
//
// This replaced the native <input type="color"> picker (2026-10-13).
// That picker is a browser popup attached to its input element, and
// both grids are rebuilt with innerHTML on every RTDB update - which
// arrive constantly, because the ESP32 writes "reported" back after
// every change. Each rebuild destroyed the input, so the popup closed
// a moment after opening, or as soon as you picked anything (your
// own write -> echo -> rebuild).
//
// The dropdown lives inside the card, so it survives rebuilds by:
//   1. remembering which cards are expanded (expandedCards), and
//   2. holding back rebuilds while a slider is being dragged
//      (requestRender / drag tracking below), then catching up.
// ============================================================

// Preset scenes. Tapping one also turns the light/group on.
// Edit freely - name, colour (0-255) and brightness (1-100).
const PRESETS = [
  { name: 'Warm white',  r: 255, g: 180, b: 107, brightness: 80 },
  { name: 'Soft white',  r: 255, g: 214, b: 170, brightness: 90 },
  { name: 'Daylight',    r: 240, g: 245, b: 255, brightness: 100 },
  { name: 'Reading',     r: 255, g: 228, b: 196, brightness: 100 },
  { name: 'Relax',       r: 255, g: 150, b: 60,  brightness: 45 },
  { name: 'Night light', r: 255, g: 110, b: 30,  brightness: 10 },
  { name: 'Red',         r: 255, g: 0,   b: 0,   brightness: 100 },
  { name: 'Ocean',       r: 0,   g: 120, b: 255, brightness: 100 },
  { name: 'Forest',      r: 40,  g: 200, b: 80,  brightness: 100 },
  { name: 'Purple',      r: 150, g: 60,  b: 255, brightness: 100 }
];

// Animated presets. These run ON THE ESP32 controller itself, not in
// the browser: tapping one writes desired.effect once, and the ESP32
// animates the bulbs locally over Ethernet - no further Firebase
// traffic while it runs. `effect` is the value written to
// desired.effect ("none" = static colour). A slot with effect: null
// hasn't been built yet and shows a pink/black "missing" checkerboard.
// Tile artwork is set inline (not only in styles.css) and uses plain
// linear gradients only, so it shows in every browser and even if an
// older cached stylesheet is still being used.
const SWATCH_SHINE = 'linear-gradient(145deg, rgba(255,255,255,0.22), rgba(255,255,255,0) 55%, rgba(0,0,0,0.14))';
const RAINBOW_DIAGONAL = 'linear-gradient(135deg, hsl(0,95%,55%), hsl(45,95%,55%), hsl(90,85%,48%), hsl(150,85%,45%), hsl(200,90%,52%), hsl(250,90%,62%), hsl(300,90%,58%), hsl(345,95%,55%))';
const FIRE_GRADIENT = 'linear-gradient(0deg, #5e1002 0%, #b8320a 32%, #ee6f12 62%, #ffb22e 84%, #ffd860 100%)';
const MISSING_CHECKER =
  'background-color:#111111;' +
  'background-image:linear-gradient(45deg,#ff00dc 25%,transparent 25%,transparent 75%,#ff00dc 75%),' +
  'linear-gradient(45deg,#ff00dc 25%,transparent 25%,transparent 75%,#ff00dc 75%);' +
  'background-size:24px 24px;background-position:0 0,12px 12px;';

const ANIMATED_PRESETS = [
  { effect: 'hue_cycle', name: 'Colour cycle', swatchClass: 'lc-swatch-rainbow',
    swatchStyle: `background-color:#888888;background-image:${SWATCH_SHINE},${RAINBOW_DIAGONAL};` },
  { effect: 'fireplace', name: 'Fireplace', swatchClass: 'lc-swatch-fire',
    swatchStyle: `background-color:#b8320a;background-image:${SWATCH_SHINE},${FIRE_GRADIENT};` },
  { effect: null, name: 'Not set up yet' },
  { effect: null, name: 'Not set up yet' },
  { effect: null, name: 'Not set up yet' }
];
const isAnimated = (effect) => !!effect && effect !== 'none';

// Keeps CSS animations in step across re-renders: every rebuild would
// otherwise restart them from 0. A negative delay derived from the
// wall clock puts each fresh element at the same point in its loop.
const phaseDelay = (periodMs) => `-${((Date.now() % periodMs) / 1000).toFixed(2)}s`;

// Which cards have the dropdown open, by their data-card key.
// A Set so several can be open at once.
const expandedCards = new Set();
// Forget a card's open/closed state, e.g. after its group is deleted.
export const forgetCard = (key) => expandedCards.delete(key);
export const cardKey = (kind, id) => `${kind}:${id}`;

// Hue/saturation <-> RGB. Value is fixed at full: brightness is its
// own control, so the colour sliders only pick the colour itself.
function hsToRgb(h, s) {
  const c = s / 100;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = 1 - c;
  let r1, g1, b1;
  if (h < 60)       [r1, g1, b1] = [c, x, 0];
  else if (h < 120) [r1, g1, b1] = [x, c, 0];
  else if (h < 180) [r1, g1, b1] = [0, c, x];
  else if (h < 240) [r1, g1, b1] = [0, x, c];
  else if (h < 300) [r1, g1, b1] = [x, 0, c];
  else              [r1, g1, b1] = [c, 0, x];
  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255)
  };
}

function rgbToHs(r, g, b) {
  const rn = r / 255, gn = g / 255, bn = b / 255;
  const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = 60 * (((gn - bn) / d) % 6);
    else if (max === gn) h = 60 * ((bn - rn) / d + 2);
    else h = 60 * ((rn - gn) / d + 4);
  }
  if (h < 0) h += 360;
  const s = max === 0 ? 0 : d / max;
  return { h: Math.round(h) % 360, s: Math.round(s * 100) };
}

// Each slider's track and thumb are coloured live through CSS
// variables (--track, --thumb - see .lc-range in styles.css):
//   Hue        - fixed rainbow track; thumb shows the pure hue
//   Saturation - white -> current hue; thumb shows the actual colour
//   Brightness - near-black -> current colour; thumb dims with it
function sliderStyles(h, s, bri) {
  const { r, g, b } = hsToRgb(h, s);
  const hex = rgbToHex(r, g, b);
  const k = 0.15 + 0.85 * (bri / 100); // never fully black, so the thumb stays visible
  const dim = rgbToHex(r * k, g * k, b * k);
  return {
    hex,
    hue: `--thumb: hsl(${h} 100% 50%);`,
    sat: `--track: linear-gradient(to right, #ffffff, hsl(${h} 100% 50%)); --thumb: ${hex};`,
    brightness: `--track: linear-gradient(to right, #111111, ${hex}); --thumb: ${dim};`
  };
}

// Re-colours one card's sliders and previews from their current values.
function applySliderStyles(card) {
  const h = Number(card.querySelector('[data-role="hue"]').value);
  const s = Number(card.querySelector('[data-role="sat"]').value);
  const bri = Number(card.querySelector('[data-role="brightness"]').value);
  const st = sliderStyles(h, s, bri);
  ['hue', 'sat', 'brightness'].forEach(role => {
    const el = card.querySelector(`[data-role="${role}"]`);
    if (el) el.style.cssText = st[role];
  });
  card.querySelectorAll('.lc-preview, .lc-summary-swatch').forEach(el => { el.style.background = st.hex; });
}

// The collapsed summary button plus the expandable panel. Used inside
// both light cards and group cards.
function presetsAndCustomHtml(key, name, { on, brightness, r, g, b, effect = 'none' }) {
  const expanded = expandedCards.has(key);
  const hex = rgbToHex(r, g, b);
  const { h, s } = rgbToHs(r, g, b);
  const st = sliderStyles(h, s, brightness);
  const safeName = escapeHtml(name);

  // Presets are plain colour squares; the name shows as a caption
  // next to "Presets" on hover/focus, and as a tooltip.
  let activeName = '';
  const presetTiles = PRESETS.map((p, i) => {
    const active = !isAnimated(effect) && p.r === r && p.g === g && p.b === b && p.brightness === brightness;
    if (active) activeName = p.name;
    const tick = pickTextColors(p.r, p.g, p.b).paper;
    return `
      <button type="button" class="lc-swatch ${active ? 'active' : ''}" data-role="preset" data-preset="${i}"
        data-name="${escapeHtml(p.name)}" title="${escapeHtml(p.name)}" aria-label="${escapeHtml(p.name)} preset"
        aria-pressed="${active}" style="--c: ${rgbToHex(p.r, p.g, p.b)}; --tick: ${tick};">
        <svg class="lc-swatch-tick" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 12.5 10 17.5 19 7"/></svg>
      </button>
    `;
  }).join('');

  const animTiles = ANIMATED_PRESETS.map(p => {
    if (!p.effect) {
      return `
        <button type="button" class="lc-swatch lc-swatch-missing" style="${MISSING_CHECKER}" data-name="${escapeHtml(p.name)}"
          title="${escapeHtml(p.name)}" aria-label="Empty animated preset slot" aria-disabled="true" tabindex="-1"></button>
      `;
    }
    const active = effect === p.effect;
    if (active) activeName = p.name;
    return `
      <button type="button" class="lc-swatch ${p.swatchClass} ${active ? 'active' : ''}" data-role="anim-preset" data-effect="${p.effect}"
        data-name="${escapeHtml(p.name)}" title="${escapeHtml(p.name)}" aria-label="${escapeHtml(p.name)} animated preset"
        aria-pressed="${active}" style="${p.swatchStyle}--tick: #ffffff; animation-delay: ${phaseDelay(20000)};">
        <svg class="lc-swatch-tick" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="5 12.5 10 17.5 19 7"/></svg>
      </button>
    `;
  }).join('');

  const activeAnim = ANIMATED_PRESETS.find(p => p.effect && p.effect === effect);
  const summarySwatch = activeAnim
    ? `<span class="lc-summary-swatch ${activeAnim.swatchClass}" style="${activeAnim.swatchStyle}"></span>`
    : `<span class="lc-summary-swatch" style="background:${hex}"></span>`;

  // Brightness sits on the card face, above the dropdown, so it's
  // always to hand; colour lives inside the dropdown.
  return `
    <div class="lc-slider lc-bri-row ${on ? '' : 'dimmed'}">
      <div class="lc-slider-head"><span class="control-label">Brightness</span><span class="lc-value" data-value-for="brightness">${brightness}%</span></div>
      <input type="range" class="lc-range" data-role="brightness" min="1" max="100" value="${brightness}" style="${st.brightness}" aria-label="Brightness for ${safeName}">
    </div>
    <button type="button" class="lc-summary" data-role="expand" aria-expanded="${expanded}">
      ${summarySwatch}
      <span class="lc-summary-label">Presets and custom</span>
      <svg class="lc-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
    </button>
    <div class="lc-panel ${expanded ? '' : 'hidden'} ${on ? '' : 'dimmed'}">
      <div class="lc-section-label">
        Presets <span class="lc-preset-name" data-active-name="${escapeHtml(activeName)}">${escapeHtml(activeName)}</span>
      </div>
      <div class="lc-swatch-grid">${presetTiles}</div>
      <fieldset class="lc-anim-box">
        <legend>Animated presets</legend>
        <div class="lc-swatch-grid">${animTiles}</div>
      </fieldset>

      <div class="lc-section-label lc-section-label-custom">
        Custom <span class="lc-preview" style="background:${hex}"></span>
      </div>
      <div class="lc-sliders">
        <div class="lc-slider">
          <div class="lc-slider-head"><span class="control-label">Hue</span><span class="lc-value" data-value-for="hue">${h}°</span></div>
          <input type="range" class="lc-range lc-range-hue" data-role="hue" min="0" max="359" value="${h}" style="${st.hue}" aria-label="Hue for ${safeName}">
        </div>
        <div class="lc-slider">
          <div class="lc-slider-head"><span class="control-label">Saturation</span><span class="lc-value" data-value-for="sat">${s}%</span></div>
          <input type="range" class="lc-range" data-role="sat" min="0" max="100" value="${s}" style="${st.sat}" aria-label="Saturation for ${safeName}">
        </div>
      </div>
    </div>
  `;
}

// Wires every light/group card control on one grid: on/off, the dropdown,
// presets, sliders and Rename. `actions` comes from createLightActions.
export function wireLightCards(grid, actions) {
  const CARD = '.light-card[data-card]';
  const write = (card, patch) => {
    if (card.dataset.kind === 'group') actions.writeGroup(card.dataset.id, patch);
    else actions.writeLight(card.dataset.id, patch);
  };

  // On/off switch
  grid.addEventListener('change', (e) => {
    if (!e.target.classList.contains('light-toggle')) return;
    const card = e.target.closest(CARD);
    if (card) write(card, { on: e.target.checked });
  });

  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-role="expand"], [data-role="preset"], [data-role="anim-preset"], [data-role="rename"]');
    if (!btn) return;
    const card = btn.closest(CARD);
    if (!card) return;

    if (btn.dataset.role === 'rename') {
      actions.renameLight(card.dataset.id);
      return;
    }

    if (btn.dataset.role === 'expand') {
      const key = card.dataset.card;
      const nowOpen = !expandedCards.has(key);
      if (nowOpen) expandedCards.add(key); else expandedCards.delete(key);
      // Toggle in place - no rebuild needed just to open/close.
      btn.setAttribute('aria-expanded', String(nowOpen));
      card.querySelector('.lc-panel')?.classList.toggle('hidden', !nowOpen);
      return;
    }

    // Animated preset: just switch the effect on (and the light on).
    // Colour and brightness stay as they are - the ESP32 animates from there.
    if (btn.dataset.role === 'anim-preset') {
      write(card, { on: true, effect: btn.dataset.effect });
      return;
    }

    // Static preset - also stops any running animation.
    const p = PRESETS[Number(btn.dataset.preset)];
    if (p) write(card, { on: true, r: p.r, g: p.g, b: p.b, brightness: p.brightness, effect: 'none' });
  });

  // While dragging: update labels and previews only (no writes).
  grid.addEventListener('input', (e) => {
    const role = e.target.dataset?.role;
    if (role !== 'hue' && role !== 'sat' && role !== 'brightness') return;
    const card = e.target.closest(CARD);
    if (!card) return;

    const label = card.querySelector(`[data-value-for="${role}"]`);
    if (label) label.textContent = role === 'hue' ? `${e.target.value}°` : `${e.target.value}%`;

    applySliderStyles(card);
  });

  // Preset caption: show the hovered/focused square's name, and fall
  // back to the active preset's name (or nothing) when you move away.
  const showPresetName = (e) => {
    const tile = e.target.closest?.('.lc-swatch');
    const card = e.target.closest?.(CARD);
    const caption = card?.querySelector('.lc-preset-name');
    if (!caption) return;
    caption.textContent = tile ? tile.dataset.name : caption.dataset.activeName;
  };
  const resetPresetName = (e) => {
    if (!e.target.closest?.('.lc-swatch')) return;
    const caption = e.target.closest(CARD)?.querySelector('.lc-preset-name');
    if (caption) caption.textContent = caption.dataset.activeName;
  };
  grid.addEventListener('mouseover', showPresetName);
  grid.addEventListener('focusin', showPresetName);
  grid.addEventListener('mouseout', resetPresetName);
  grid.addEventListener('focusout', resetPresetName);

  // On release: one write per change, same as the old controls
  // (keeps RTDB bandwidth down - see README "Known limitations").
  grid.addEventListener('change', (e) => {
    const role = e.target.dataset?.role;
    if (role !== 'hue' && role !== 'sat' && role !== 'brightness') return;
    const card = e.target.closest(CARD);
    if (!card) return;

    if (role === 'brightness') {
      write(card, { brightness: Number(e.target.value) });
    } else {
      const h = Number(card.querySelector('[data-role="hue"]').value);
      const s = Number(card.querySelector('[data-role="sat"]').value);
      write(card, { ...hsToRgb(h, s), effect: 'none' }); // picking a colour stops any animation
    }
  });
}

// ------------------------------------------------------------
// Render guard: never rebuild a grid mid-drag.
// A rebuild during a drag would yank the slider out from under
// your finger. Incoming updates are held while a pointer is down
// on a slider, then applied shortly after release (the delay lets
// the slider's own "change" event fire and write first).
// ------------------------------------------------------------
const RENDER_RESUME_DELAY_MS = 250;

// Returns requestRender(which), which calls render(which) now, or once the
// drag has finished.
export function createRenderGuard(render) {
  let dragging = false;
  let dragToken = 0;
  const pendingRenders = new Set();

  document.addEventListener('pointerdown', (e) => {
    if (e.target.closest?.('input[type="range"].lc-range')) {
      dragging = true;
      dragToken++;
    }
  }, true);

  function endDrag() {
    if (!dragging) return;
    const token = dragToken;
    setTimeout(() => {
      if (token !== dragToken) return; // a new drag started in the meantime
      dragging = false;
      const queued = [...pendingRenders];
      pendingRenders.clear();
      queued.forEach(requestRender);
    }, RENDER_RESUME_DELAY_MS);
  }
  window.addEventListener('pointerup', endDrag, true);
  window.addEventListener('pointercancel', endDrag, true);

  function requestRender(which) {
    if (dragging) { pendingRenders.add(which); return; }
    render(which);
  }
  return requestRender;
}

// Rebuilds a grid but puts keyboard focus back on the same control
// afterwards, so arrow-key adjustments aren't interrupted either.
export function rebuildKeepingFocus(container, html) {
  const active = document.activeElement;
  let selector = null;
  if (active && container.contains(active) && active.dataset?.role) {
    const card = active.closest('.light-card[data-card]');
    if (card) {
      selector = `.light-card[data-card="${CSS.escape(card.dataset.card)}"] [data-role="${active.dataset.role}"]`;
      if (active.dataset.preset !== undefined) selector += `[data-preset="${active.dataset.preset}"]`;
      if (active.dataset.effect !== undefined) selector += `[data-effect="${CSS.escape(active.dataset.effect)}"]`;
    }
  }
  container.innerHTML = html;
  if (selector) container.querySelector(selector)?.focus({ preventScroll: true });
}

// ============================================================
// Whole cards. Options, all optional:
//   key         - data-card value (default "<kind>:<id>")
//   className   - extra classes on the card
//   attrs       - extra attributes, already escaped
//   headerExtra - HTML placed after the on/off switch (Home page's gear)
//   footer      - HTML placed at the bottom of the card
// ============================================================
const cardState = (desired = {}) => ({
  on: desired.on ?? false,
  brightness: desired.brightness ?? 100,
  r: desired.r ?? 255,
  g: desired.g ?? 255,
  b: desired.b ?? 255,
  effect: desired.effect ?? 'none'
});

function cardHtml(kind, id, name, state, body, { key, className = '', style = '', attrs = '', headerExtra = '', footer = '' }) {
  const toggle = `
        <label class="switch">
          <input type="checkbox" class="light-toggle" data-role="power" ${state.on ? 'checked' : ''} aria-label="Turn ${escapeHtml(name)} on or off">
          <span class="slider-track"></span>
        </label>`;
  return `
    <div class="light-card ${className}" data-kind="${kind}" data-id="${escapeHtml(id)}" data-card="${escapeHtml(key)}" ${attrs}${style}>
      <div class="light-card-top">
        <div class="light-name">${escapeHtml(name)}</div>
        ${headerExtra ? `<div class="home-box-top-controls">${toggle}${headerExtra}</div>` : toggle}
      </div>
      ${presetsAndCustomHtml(key, name, state)}
      ${body}
      ${footer}
    </div>
  `;
}

export function lightCardHtml(id, light, options = {}) {
  const { meta = {}, desired = {}, reported = {}, rename } = light;
  const name = meta.name || `Light ${id}`;
  const body = `
      <div class="light-status ${reported.commError === true ? 'error' : ''}">${escapeHtml(reportedStatusLine(desired, reported))}</div>
      <div class="group-edit-row">
        <button type="button" class="assign-lights-btn" data-role="rename">Rename</button>
      </div>
      ${rename ? `<div class="light-status ${rename.error ? 'error' : ''}">${escapeHtml(rename.error || `Renaming to "${rename.name}"…`)}</div>` : ''}`;
  return cardHtml('light', id, name, cardState(desired), body, { key: cardKey('light', id), ...options });
}

export function groupCardHtml(id, group, options = {}) {
  const name = group.name || 'Unnamed group';
  const state = cardState(group.desired);
  const count = Object.keys(group.lightIds || {}).length;
  const metaText = count === 0 ? 'No lights assigned yet' : `${count} light${count === 1 ? '' : 's'} assigned`;

  // Shade the card with the group's own colour when it's on. The
  // readable text colours go in --tint-* variables, which styles.css
  // applies only to the parts sitting directly on the coloured
  // background - the dropdown panel and assign menu keep the theme's
  // normal colours, since they have their own solid background.
  let cardStyle = '';
  let cardClass = `group-card ${options.className || ''}`;
  if (state.on && isAnimated(state.effect)) {
    // Animated: the card background slowly cycles through the hues
    // too (styles.css .group-card-animated), at the same 150 s pace.
    cardStyle = ` style="--tint-paper: #f4f0e4; --tint-paper-dim: #e4ddcc; --anim-delay: ${phaseDelay(150000)};"`;
    // Per-effect class, e.g. group-card-anim-fireplace (styles.css). The
    // effect name comes from the database, so strip anything unexpected.
    cardClass += ' group-card-colored group-card-animated group-card-anim-' + String(state.effect).replace(/[^a-z0-9_-]/gi, '');
  } else if (state.on) {
    const { paper, paperDim } = pickTextColors(state.r, state.g, state.b);
    cardStyle = ` style="background-color: ${rgbToHex(state.r, state.g, state.b)}; --tint-paper: ${paper}; --tint-paper-dim: ${paperDim};"`;
    cardClass += ' group-card-colored';
  }

  return cardHtml('group', id, name, state, `<div class="group-meta">${escapeHtml(metaText)}</div>`,
    { key: cardKey('group', id), ...options, className: cardClass, style: cardStyle });
}

function reportedStatusLine(desired, reported) {
  if (!reported || reported.appliedAt === undefined) return 'Waiting for device…';
  if (reported.commError) return "Bridge can't reach this light — check it's powered on and in range";
  const matches = reported.on === (desired.on ?? false)
    && reported.brightness === (desired.brightness ?? 100)
    && reported.r === (desired.r ?? 255)
    && reported.g === (desired.g ?? 255)
    && reported.b === (desired.b ?? 255)
    && (reported.effect ?? 'none') === (desired.effect ?? 'none');
  if (!matches) return 'Applying…';
  return isAnimated(desired.effect) && desired.on ? 'Applied · animating on the controller' : 'Applied';
}

// ============================================================
// Writes. getLights/getGroups return the page's current /lights and
// /groups data; onError(message) shows an error ('' clears it);
// onToast(message) shows a short confirmation.
//
// Nothing here talks to the ESP32 or Hue Bridge directly - a group change
// is the same write fanned out to each member light's own "desired" node.
// ============================================================
const GROUP_APPLY_GIVE_UP_MS = 20000; // stop waiting silently if nothing ever reports back

export function createLightActions({ getLights, getGroups, onError, onToast }) {
  const pendingGroupApplications = new Map(); // groupId -> { target, memberIds, startedAt }
  const saveFailed = () => onError('Could not save that change — check your connection and try again.');

  function writeLight(hueId, patch) {
    onError('');
    writeLightDesired(hueId, patch).catch(saveFailed);
  }

  function writeGroup(groupId, patch) {
    onError('');
    const group = getGroups()[groupId] || {};
    const target = { ...group.desired, ...patch }; // the full state we expect every member light to reach

    // The group's own "last set" values, for the group card's display.
    update(ref(rtdb, `groups/${groupId}/desired`), {
      ...patch,
      updatedBy: auth?.currentUser?.email || 'unknown',
      updatedAt: serverTimestamp()
    }).catch(saveFailed);

    const memberIds = Object.keys(group.lightIds || {});
    memberIds.forEach(lightId => writeLight(lightId, patch));

    // Watch for confirmation that this change reached every contactable
    // light. A later change to the same group overwrites this entry, so
    // only the final settled state gets a toast.
    if (memberIds.length > 0) {
      pendingGroupApplications.set(groupId, { target, memberIds, startedAt: Date.now() });
    }
  }

  function renameLight(id) {
    const current = getLights()[id]?.meta?.name || '';
    const name = prompt('New name for this bulb (up to 32 characters)', current)?.trim();
    if (!name || name === current) return;
    if (name.length > 32) {
      onError('That name is too long — use 32 characters or fewer.');
      return;
    }
    onError('');
    set(ref(rtdb, `lights/${id}/rename`), {
      name,
      requestedBy: auth?.currentUser?.email || 'unknown',
      requestedAt: serverTimestamp()
    }).catch(() => onError('Could not send that rename — check your connection and try again.'));
  }

  // Call after every /lights update. Fires the "applied" toast once every
  // member light of a pending group change has either matched the target
  // state or reported it can't be reached (commError).
  function checkPendingGroupApplications() {
    const now = Date.now();
    for (const [groupId, pending] of pendingGroupApplications.entries()) {
      if (now - pending.startedAt > GROUP_APPLY_GIVE_UP_MS) {
        pendingGroupApplications.delete(groupId); // give up quietly - e.g. the whole unit is offline
        continue;
      }

      const { target, memberIds } = pending;
      let allResolved = true;
      let matchedCount = 0;
      let errorCount = 0;

      for (const lightId of memberIds) {
        const reported = getLights()[lightId]?.reported;
        if (!reported || reported.appliedAt === undefined) { allResolved = false; continue; }
        if (reported.commError) { errorCount++; continue; }
        const matches = reported.on === (target.on ?? false)
          && reported.brightness === (target.brightness ?? 100)
          && reported.r === (target.r ?? 255)
          && reported.g === (target.g ?? 255)
          && reported.b === (target.b ?? 255)
          && (reported.effect ?? 'none') === (target.effect ?? 'none');
        if (matches) matchedCount++;
        else allResolved = false;
      }

      if (!allResolved) continue;

      pendingGroupApplications.delete(groupId);
      const groupName = getGroups()[groupId]?.name || 'Group';
      const total = memberIds.length;
      const message = errorCount === 0
        ? `${groupName}: applied to all ${matchedCount} light${matchedCount === 1 ? '' : 's'}`
        : `${groupName}: applied to ${matchedCount} of ${total} light${total === 1 ? '' : 's'} (${errorCount} unreachable)`;
      onToast(message);
    }
  }

  return { writeLight, writeGroup, renameLight, checkPendingGroupApplications };
}
