import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, sendPasswordResetEmail,
  onAuthStateChanged, signOut
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, collection, addDoc, doc, onSnapshot
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";
import {
  getDatabase, ref, update, serverTimestamp
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-database.js";

// ---------------------------------------------------------------
// PASTE YOUR OWN FIREBASE CONFIG HERE (see README.md, Step 1-3)
// This is the ONLY place it needs to go — every page imports it from here.
//
// databaseURL is new: it's needed for the Lights page (Firebase Realtime
// Database). After enabling Realtime Database in the Firebase console
// (Build > Realtime Database > Create Database), the console shows this
// URL at the top of the Data tab, e.g.
//   "https://your-project-default-rtdb.europe-west1.firebasedatabase.app"
// If you're not using the Lights page, you can leave this as-is.
// ---------------------------------------------------------------
export const firebaseConfig = {
  apiKey: "AIzaSyCGxrfmHY-w_O3rbjBdh64P8HL0nZlYLEA",
  authDomain: "household-stock-c9d78.firebaseapp.com",
  projectId: "household-stock-c9d78",
  storageBucket: "household-stock-c9d78.firebasestorage.app",
  messagingSenderId: "829926014511",
  appId: "1:829926014511:web:1a11af405e25a7555dd0da",
  databaseURL: "https://household-stock-c9d78-default-rtdb.europe-west1.firebasedatabase.app"
};

// "database name" tags each history line so multiple lists can share one
// history collection and still be told apart. One constant per list.
export const DATABASE_NAME = 'meal_prep';
export const COMPONENTS_DATABASE_NAME = 'components';

// Pages shown in the sidebar. Add a new { href, label, icon } entry here
// whenever you add a new page — every page's sidebar updates automatically.
export const PAGES = [
  { href: 'index.html', label: 'Home', icon: 'home' },
  { href: 'stock.html', label: 'Stock List', icon: 'list' },
  { href: 'components.html', label: 'Components', icon: 'chip' },
  { href: 'lights.html', label: 'Lights', icon: 'bulb' },
  { href: 'devices.html', label: 'Devices', icon: 'plug' },
  { href: 'history.html', label: 'History Log', icon: 'clock' },
  { href: 'health.html', label: 'Device Health', icon: 'pulse' }
];

const ICONS = {
  list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 16 14"/></svg>',
  chip: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="1"/><line x1="9" y1="2" x2="9" y2="6"/><line x1="15" y1="2" x2="15" y2="6"/><line x1="9" y1="18" x2="9" y2="22"/><line x1="15" y1="18" x2="15" y2="22"/><line x1="2" y1="9" x2="6" y2="9"/><line x1="2" y1="15" x2="6" y2="15"/><line x1="18" y1="9" x2="22" y2="9"/><line x1="18" y1="15" x2="22" y2="15"/></svg>',
  bulb: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18h6"/><path d="M10 22h4"/><path d="M12 2a7 7 0 0 0-4 12.7c.6.5 1 1.2 1 2.3h6c0-1.1.4-1.8 1-2.3A7 7 0 0 0 12 2z"/></svg>',
  plug: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 2v6"/><path d="M15 2v6"/><path d="M6 8h12v3a6 6 0 0 1-12 0z"/><path d="M12 17v5"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v10a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V10"/><path d="M9.5 21v-6h5v6"/></svg>',
  pulse: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l3 8 4-16 3 8h4"/></svg>'
};

export let db, auth, rtdb;
try {
  const app = initializeApp(firebaseConfig);
  db = getFirestore(app);
  auth = getAuth(app);
  rtdb = getDatabase(app); // used by the Lights page only
} catch (err) {
  console.error('Firebase init failed:', err);
}

export const state = { userEmail: null };

export function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// ---------------------------------------------------------------
// Shared light-control helpers - used by the Lights page (individual
// lights and groups) and the Home page (light/group-bound boxes), so
// all three write to Firebase and render colour the exact same way.
// ---------------------------------------------------------------

// Writes a patch to a single light's own "desired" node in Realtime
// Database. Both the Lights page and Home page's light-bound boxes call
// this directly; Home page's group-bound boxes and the Lights page's
// Groups tab call it once per member light to fan a group change out.
export function writeLightDesired(hueId, patch) {
  if (!rtdb) return Promise.reject(new Error('Realtime Database not configured'));
  const desiredRef = ref(rtdb, `lights/${hueId}/desired`);
  return update(desiredRef, {
    ...patch,
    updatedBy: state.userEmail || 'unknown',
    updatedAt: serverTimestamp()
  });
}

export function rgbToHex(r, g, b) {
  const c = (n) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  return {
    r: parseInt(clean.substring(0, 2), 16),
    g: parseInt(clean.substring(2, 4), 16),
    b: parseInt(clean.substring(4, 6), 16)
  };
}

// Picks a readable text/label colour pair for a given background colour,
// using perceived brightness (ITU-R BT.601) rather than a straight
// average - the eye reads green as brighter than blue at the same
// numeric value, so this avoids picking dark text on a background
// that's actually a deep, dark blue. Used wherever a card is shaded with
// a light or group's own colour (Groups tab, Home page boxes).
export function pickTextColors(r, g, b) {
  const perceivedBrightness = (r * 299 + g * 587 + b * 114) / 1000;
  return perceivedBrightness > 150
    ? { paper: '#1a1e15', paperDim: '#3f453a' } // dark text on a light/bright colour
    : { paper: '#f4f0e4', paperDim: '#c9c2ae' }; // light text on a dark/deep colour
}

// ---------------------------------------------------------------
// Device health — shared thresholds and status logic for the Home
// Device Health Report page. Every reporting device writes to its own
// `system/{deviceId}/reported` node in Realtime Database (see
// ARCHITECTURE.md's device contract) with whichever of these fields it
// has available; the Health page (and any future device-specific page)
// calls evaluateHealthStatus() so every device is judged the same way
// rather than each page inventing its own thresholds.
// ---------------------------------------------------------------
export const HEALTH_THRESHOLDS = {
  ramPercent: { warning: 75, critical: 90 },
  cpuLoadPercent: { warning: 75, critical: 90 }, // 1-min load average, normalised to 0-100% of core count
  cpuTempC: { warning: 70, critical: 80 }
};

// A device is considered offline if it hasn't reported in this long -
// three times the hub's own 60s report interval, so one missed/slow
// write doesn't flash a false offline state.
export const HEALTH_STALE_AFTER_MS = 3 * 60 * 1000;

// Returns 'ok' | 'warning' | 'critical' | 'offline' for one device's
// reported metrics. `reported` may be missing individual fields (not
// every device reports every metric) - only fields that are present
// are checked. `throttled` (Pi-specific, from vcgencmd) forces
// 'critical' when true, regardless of other readings.
export function evaluateHealthStatus(reported) {
  if (!reported || !reported.lastSeen) return 'offline';
  if (Date.now() - reported.lastSeen > HEALTH_STALE_AFTER_MS) return 'offline';
  if (reported.throttled) return 'critical';

  let worst = 'ok';
  for (const [field, { warning, critical }] of Object.entries(HEALTH_THRESHOLDS)) {
    const value = reported[field];
    if (value === undefined || value === null) continue;
    if (value >= critical) return 'critical';
    if (value >= warning) worst = 'warning';
  }
  return worst;
}

// ---------------------------------------------------------------
// Site-wide colour themes. Each entry beyond "standard" corresponds to
// a [data-theme="id"] block in styles.css that overrides the same set
// of CSS custom properties the default :root already defines, so every
// existing component (cards, buttons, sidebar, etc.) re-themes for free
// with no per-component changes. "standard" is just the default :root
// palette - selecting it removes the data-theme attribute entirely
// rather than duplicating those values in a redundant CSS block.
//
// The theme choice lives in the same per-user homeLayouts/{uid}
// Firestore document as the Home page's box layout (a "settings.theme"
// field), and applies everywhere - not just the Home page - because
// every page imports this file and calls initAuthGate, which starts
// the listener below as soon as sign-in resolves. Signed-out visitors
// always see "standard": nothing sets the attribute until a signed-in
// user's own preference is read back.
export const THEMES = [
  { id: 'standard', label: 'Standard (Olive)' },
  { id: 'slate', label: 'Slate' },
  { id: 'terracotta', label: 'Terracotta' },
  { id: 'plum', label: 'Plum' },
  { id: 'navy', label: 'Navy' },
  { id: 'copper', label: 'Copper' },
  { id: 'forest', label: 'Forest' },
  { id: 'charcoal', label: 'Charcoal' }
];

export function applyTheme(themeId) {
  if (!themeId || themeId === 'standard') {
    document.documentElement.removeAttribute('data-theme');
  } else {
    document.documentElement.setAttribute('data-theme', themeId);
  }
}

let themeUnsubscribe = null;

function startThemeListener(uid) {
  if (!db) return;
  if (themeUnsubscribe) { themeUnsubscribe(); themeUnsubscribe = null; }
  themeUnsubscribe = onSnapshot(doc(db, 'homeLayouts', uid),
    (snapshot) => {
      const theme = snapshot.exists() ? snapshot.data()?.settings?.theme : null;
      applyTheme(theme);
    },
    () => {
      // Couldn't read the preference (e.g. rules not published yet) -
      // fall back to standard rather than leaving a stale theme applied.
      applyTheme(null);
    }
  );
}

// Builds one history log line from a Firestore history entry (as returned
// by onSnapshot, e.g. { date, time, user, database, item, prevQty, newQty,
// category?, partNumber? }). Base format (unchanged, used by the Stock List):
//   date, time, user, database name, item name, prev quantity, new quantity
// When an entry carries a category and/or part number (currently just the
// Components list), two extra trailing columns are appended:
//   ..., new quantity, category, part number
// Older/plain entries have no category/partNumber fields, so they render
// exactly as before — this is backwards compatible with existing logs.
export function formatHistoryLine(entry) {
  const { date, time, user, database, item, prevQty, newQty, category, partNumber } = entry;
  let line = `${date}, ${time}, ${user}, ${database}, ${item}, ${prevQty}, ${newQty}`;
  if (category !== undefined || partNumber !== undefined) {
    line += `, ${category || ''}, ${partNumber || ''}`;
  }
  return line;
}

// Writes one entry to the shared "history" collection. `extra` lets callers
// tag which list this belongs to (defaults to the Stock List) and, for the
// Components list, attach the item's category and part/model number so
// they show up as extra columns in the log. Notes are deliberately left out
// of history lines — free text with commas/newlines would break the
// line-per-entry .txt format; notes only live on the item itself.
export async function logChange(itemName, prevQty, newQty, extra = {}) {
  if (!db) return;
  const now = new Date();
  const dateStr = now.toLocaleDateString('en-GB'); // dd/mm/yyyy
  const timeStr = now.toLocaleTimeString('en-GB', { hour12: false }); // HH:MM:SS
  const entry = {
    date: dateStr,
    time: timeStr,
    user: state.userEmail || 'unknown',
    database: extra.database || DATABASE_NAME,
    item: itemName,
    prevQty,
    newQty,
    sortKey: now.getTime()
  };
  if (extra.category !== undefined) entry.category = extra.category;
  if (extra.partNumber !== undefined) entry.partNumber = extra.partNumber;
  try {
    await addDoc(collection(db, "history"), entry);
  } catch (err) {
    console.error('Could not write history entry:', err);
  }
}

// ---------------------------------------------------------------
// Sidebar: injects the nav markup into #sidebarNav and wires the
// mobile hamburger toggle. Call once per page with the current page's
// filename (e.g. 'history.html') so it can highlight the active link.
// ---------------------------------------------------------------
export function renderSidebar(activeHref) {
  const nav = document.getElementById('sidebarNav');
  if (!nav) return;
  nav.innerHTML = PAGES.map(p => `
    <a class="nav-link ${p.href === activeHref ? 'active' : ''}" href="${p.href}">
      ${ICONS[p.icon] || ''}<span>${p.label}</span>
    </a>
  `).join('');

  const menuBtn = document.getElementById('menuBtn');
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (menuBtn && sidebar && backdrop) {
    const close = () => { sidebar.classList.remove('open'); backdrop.classList.remove('open'); };
    menuBtn.addEventListener('click', () => {
      sidebar.classList.toggle('open');
      backdrop.classList.toggle('open');
    });
    backdrop.addEventListener('click', close);
    nav.querySelectorAll('a').forEach(a => a.addEventListener('click', close));
  }
}

// ---------------------------------------------------------------
// Auth gate: wires the sign-in form (shared markup across pages),
// shows/hides #authCard vs #appWrap, and calls onSignedIn() every
// time a user is authenticated so the page can start its own
// Firestore listeners.
// ---------------------------------------------------------------
export function initAuthGate({ activePage, onSignedIn }) {
  renderSidebar(activePage);

  const authCard = document.getElementById('authCard');
  const authSub = document.getElementById('authSub');
  const authEmail = document.getElementById('authEmail');
  const authPassword = document.getElementById('authPassword');
  const authBtn = document.getElementById('authBtn');
  const authError = document.getElementById('authError');
  const appWrap = document.getElementById('appWrap');
  const signedInAs = document.getElementById('signedInAs');
  const signOutBtn = document.getElementById('signOutBtn');
  const forgotPasswordLink = document.getElementById('forgotPasswordLink');

  if (!auth) {
    if (authError) authError.textContent = 'Firebase config missing or invalid — see README.md to finish setup.';
    return;
  }

  authBtn.addEventListener('click', async () => {
    const email = authEmail.value.trim();
    const password = authPassword.value;
    authError.textContent = '';
    if (!email || !password) { authError.textContent = 'Enter both your email and password.'; return; }

    authBtn.disabled = true;
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      if (['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].includes(err.code)) {
        authError.textContent = "That email/password combination isn't recognised — check with whoever set this up.";
      } else if (err.code === 'auth/too-many-requests') {
        authError.textContent = 'Too many attempts — wait a few minutes and try again.';
      } else {
        authError.textContent = 'Could not sign in — check your connection and try again.';
      }
    } finally {
      authBtn.disabled = false;
    }
  });

  if (forgotPasswordLink) {
    forgotPasswordLink.addEventListener('click', async (e) => {
      e.preventDefault();
      const email = authEmail.value.trim();
      authError.textContent = '';
      if (!email) { authError.textContent = 'Enter your email above first, then click "Forgot your password?" again.'; return; }
      try {
        await sendPasswordResetEmail(auth, email);
        authSub.textContent = `A password reset link has been sent to ${email}.`;
      } catch (err) {
        authError.textContent = 'Could not send a reset email for that address.';
      }
    });
  }

  signOutBtn.addEventListener('click', () => signOut(auth));

  onAuthStateChanged(auth, (user) => {
    if (user) {
      state.userEmail = user.email;
      authCard.classList.add('hidden');
      appWrap.classList.remove('hidden');
      if (signedInAs) signedInAs.textContent = `Signed in as ${user.email}`;
      startThemeListener(user.uid);
      onSignedIn(user);
    } else {
      state.userEmail = null;
      appWrap.classList.add('hidden');
      authCard.classList.remove('hidden');
      if (themeUnsubscribe) { themeUnsubscribe(); themeUnsubscribe = null; }
      applyTheme(null); // standard for signed-out visitors
    }
  });
}
