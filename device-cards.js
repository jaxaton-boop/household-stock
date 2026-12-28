// ============================================================
// Zigbee device cards - the ONE copy of the card UI, used by both the
// Devices page (devices.html) and the Home page (index.html). Change the
// card here and both pages get it.
//
// The hub's bridge (mqtt_firebase_bridge.py) keeps, for each device:
//   /zigbee/devices/{ieee}/meta     - name, model, which value is the
//                                     on/off switch (meta.toggle) and
//                                     which readings it has (meta.fields)
//   /zigbee/devices/{ieee}/reported - latest values (readings at most
//                                     every 30 s; on/off straight away)
// The switch writes a one-shot command to
//   /zigbee/control/desired/{ieee} = { on, requestedAt, requestedBy }
// and the card follows what the device reports back.
//
// Cards are generic: any new Zigbee device shows up with its own
// readings - no page changes needed.
// ============================================================
import { rtdb, state, escapeHtml } from "./app-shared.js";
import {
  ref, set, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

const SWITCH_TIMEOUT_MS = 10000;   // how long to wait for a device to confirm on/off

const expanded = new Set();        // data-card keys with details open
const pending = new Map();         // ieee -> { on, at } - switched here, not yet confirmed
const cardErrors = new Map();      // ieee -> message shown under the name

// Opens a card's details, e.g. when arriving from Device Health.
export const openDeviceCard = (key) => expanded.add(key);

// Forget errors for devices that have since been removed.
export function forgetRemovedDevices(devices) {
  for (const id of [...cardErrors.keys()]) {
    if (!devices[id]) cardErrors.delete(id);
  }
}

// A device's own name, or its address if it has none.
export const deviceName = (ieee, device) => String(device?.meta?.name || ieee);

const isNum = (v) => typeof v === 'number' && isFinite(v);
const asList = (v) => Array.isArray(v) ? v : (v && typeof v === 'object' ? Object.values(v) : []);

function formatAgo(ms) {
  if (!isNum(ms)) return '—';
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 172800) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

function formatValue(v, unit) {
  if (v === undefined || v === null) return '—';
  if (typeof v === 'boolean') return v ? 'On' : 'Off';
  if (typeof v === 'number') {
    let text = Number.isInteger(v) ? String(v)
      : (Math.abs(v) >= 100 ? v.toFixed(1) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toFixed(3)).replace(/\.?0+$/, '');
    return unit ? `${text} ${unit}` : text;
  }
  const s = String(v).replace(/_/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

// Options, all optional:
//   key         - data-card value (default the device's address)
//   className   - extra classes on the card
//   attrs       - extra attributes, already escaped
//   headerExtra - HTML placed after the on/off switch (Home page's gear)
//   footer      - HTML placed at the bottom of the card
export function deviceCardHtml(ieee, device, { key = ieee, className = '', attrs = '', headerExtra = '', footer = '' } = {}) {
  const meta = device.meta || {};
  const reported = device.reported || {};
  const name = String(meta.name || ieee);
  const toggle = meta.toggle && typeof meta.toggle === 'object' ? meta.toggle : null;
  const offline = reported.online === false;
  const setUp = meta.interview === undefined || meta.interview === 'SUCCESSFUL';

  // Switch position: what the device reports, or what was just asked for.
  let on = toggle ? reported[toggle.property] === toggle.on : false;
  const p = pending.get(ieee);
  if (p && toggle) {
    if (on === p.on) pending.delete(ieee);
    else on = p.on;
  }

  // "Updated 2m ago": when the hub last heard from the device. Mains devices
  // can take up to 10 min to be marked Offline, so this shows freshness sooner.
  // (The bridge refreshes it at least every 5 min while the device is talking.)
  const ago = isNum(reported.lastSeen) ? `updated ${formatAgo(reported.lastSeen)}` : 'no update yet';
  let sub = '', subError = false;
  if (cardErrors.has(ieee)) { sub = cardErrors.get(ieee); subError = true; }
  else if (!setUp) sub = meta.interview === 'FAILED' ? 'Setup failed — reset it and pair again' : 'Setting up…';
  else if (meta.supported === false) { sub = "Not recognised yet — needs a Zigbee2MQTT converter"; subError = true; }
  else if (offline) sub = isNum(reported.lastSeen) ? `Offline · last updated ${formatAgo(reported.lastSeen)}` : 'Offline';
  else if (pending.has(ieee)) sub = 'Switching…';
  else sub = ago.charAt(0).toUpperCase() + ago.slice(1);

  const disabled = !toggle || offline || !setUp;
  const disabledWhy = !toggle ? 'This device has no on/off switch'
    : offline ? 'Device is offline' : !setUp ? 'Still being set up' : '';
  const safeName = escapeHtml(name);
  const open = expanded.has(key);

  return `
    <div class="light-card device-card ${offline ? 'offline' : ''} ${className}" data-ieee="${escapeHtml(ieee)}" data-card="${escapeHtml(key)}" ${attrs}>
      <div class="light-card-top">
        <div class="dev-title">
          <div class="light-name">${safeName}</div>
          ${sub ? `<div class="dev-sub ${subError ? 'error' : ''}">${escapeHtml(sub)}</div>` : ''}
        </div>
        <div class="dev-controls">
          <button type="button" class="dev-expand" data-role="dev-expand" aria-expanded="${open}"
            aria-label="${open ? 'Hide' : 'Show'} details for ${safeName}" title="${open ? 'Hide' : 'Show'} details">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>
          </button>
          ${toggle ? `
          <label class="switch" title="${escapeHtml(disabledWhy)}">
            <input type="checkbox" class="dev-toggle" data-role="dev-toggle" ${on ? 'checked' : ''} ${disabled ? 'disabled' : ''}
              aria-label="Turn ${safeName} on or off">
            <span class="slider-track"></span>
          </label>` : ''}
          ${headerExtra}
        </div>
      </div>
      ${open ? detailsHtml(ieee, meta, reported) : ''}
      ${footer}
    </div>`;
}

function rowsHtml(rows) {
  return `<dl class="dev-info">${rows.map(([label, value]) =>
    `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>`).join('')}</dl>`;
}

function detailsHtml(ieee, meta, reported) {
  const fields = asList(meta.fields).filter(f => f && typeof f.property === 'string');
  const valueOf = (f) => formatValue(reported[f.property], f.unit);
  const readings = fields.filter(f => f.category !== 'diagnostic' && f.category !== 'config');
  const diagnostic = fields.filter(f => f.category === 'diagnostic');
  const settings = fields.filter(f => f.category === 'config');

  let html = '';
  if (readings.length) {
    html += `<div class="dev-section-label">Readings</div>${rowsHtml(readings.map(f => [String(f.label || f.property), valueOf(f)]))}`;
  }

  const status = reported.online === true ? 'Online' : reported.online === false ? 'Offline' : 'Unknown';
  const roles = { Router: 'Router (strengthens the network)', EndDevice: 'End device' };
  const deviceRows = [
    ['Status', status],
    ['Signal', isNum(reported.linkquality) ? `LQI ${reported.linkquality} of 255` : '—'],
    ['Last update', formatAgo(reported.lastSeen)],
    ...diagnostic.map(f => [String(f.label || f.property), valueOf(f)]),
    ['Model', [meta.vendor, meta.model].filter(Boolean).join(' ') || '—'],
  ];
  if (meta.description) deviceRows.push(['Type', String(meta.description)]);
  if (meta.zigbeeType) deviceRows.push(['Zigbee role', roles[meta.zigbeeType] || String(meta.zigbeeType)]);
  if (meta.powerSource) deviceRows.push(['Power', String(meta.powerSource)]);
  deviceRows.push(['Address', ieee]);
  html += `<div class="dev-section-label">Device</div>${rowsHtml(deviceRows)}`;

  if (settings.length) {
    html += `<div class="dev-section-label">Settings</div>${rowsHtml(settings.map(f => [String(f.label || f.property), valueOf(f)]))}
      <div class="dev-note">Settings are shown here for reference; change them in Zigbee2MQTT for now.</div>`;
  }
  if (!readings.length && meta.toggle) {
    html += `<div class="dev-note">This device doesn't send any readings beyond on/off.</div>`;
  }
  return `<div class="dev-panel">${html}</div>`;
}

// Wires the arrow and the on/off switch on one grid. render() redraws the
// page's cards; onError(message) shows a page-level error ('' clears it).
export function wireDeviceCards(grid, { render, onError }) {
  grid.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-role="dev-expand"]');
    if (!btn) return;
    const key = btn.closest('[data-ieee]').dataset.card;
    if (expanded.has(key)) expanded.delete(key); else expanded.add(key);
    render();
  });

  grid.addEventListener('change', async (e) => {
    if (e.target.dataset.role !== 'dev-toggle') return;
    const ieee = e.target.closest('[data-ieee]').dataset.ieee;
    const on = e.target.checked;
    onError('');
    cardErrors.delete(ieee);
    const started = Date.now();
    pending.set(ieee, { on, at: started });
    render();

    // If the device hasn't confirmed in time, put the switch back and say so.
    setTimeout(() => {
      const p = pending.get(ieee);
      if (p && p.at === started) {
        pending.delete(ieee);
        cardErrors.set(ieee, "Didn't respond — check it's plugged in and the hub is running");
        render();
      }
    }, SWITCH_TIMEOUT_MS);

    try {
      await set(ref(rtdb, `zigbee/control/desired/${ieee}`), {
        on,
        requestedAt: serverTimestamp(),
        requestedBy: state.userEmail || 'unknown'
      });
    } catch (err) {
      pending.delete(ieee);
      cardErrors.set(ieee, err.code === 'PERMISSION_DENIED'
        ? "Not allowed — the database rules need the 'zigbee' section"
        : "Couldn't send — check your connection");
      render();
    }
  });
}
