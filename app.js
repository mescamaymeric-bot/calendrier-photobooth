'use strict';

/* =========================================================
   Booth Planner — gestion des réservations de photobooth
   Deux calendriers dans la même appli :
     📸 Photobooth : toutes les prestations (anniversaires, entreprises…)
     💍 Mariages   : fiches dédiées (mariés, lieu de réception, options,
                     suivi devis / contrat / acompte / template…)
   consultables séparément ou ensemble (« Tous »).
   Données stockées localement sur l'appareil (localStorage).
   ========================================================= */

const STORE_KEY = 'boothplanner.reservations.v1';
const SETTINGS_KEY = 'boothplanner.settings.v1';

const STATUS = {
  booked: { label: 'Loué', cls: 'booked' },
  pending: { label: 'En attente', cls: 'pending' },
  free: { label: 'Libre', cls: 'free' },
};

// Les réservations enregistrées avant l'arrivée des deux calendriers n'ont
// pas de champ "cal" : elles appartiennent au calendrier Photobooth.
const CALENDARS = {
  booth: {
    label: 'Photobooth', icon: '📸', newTitle: 'Nouvelle réservation', free: 'Photobooth libre',
    upcoming: 'Prochaines prestations', none: 'Aucune prestation à venir',
  },
  wedding: {
    label: 'Mariages', icon: '💍', newTitle: 'Nouveau mariage', free: 'Pas de mariage ce jour-là',
    upcoming: 'Prochains mariages', none: 'Aucun mariage à venir',
  },
};
const CAL_MODES = ['all', 'booth', 'wedding'];

const EVENT_TYPES = ['Mariage', 'Anniversaire', 'Soirée d\'entreprise', 'Baptême', 'Communion', 'Salon / Séminaire', 'Soirée privée', 'Autre'];

const WEDDING_OPTIONS = [
  'Impressions illimitées', 'Livre d\'or', 'Template prénoms + date', 'Fond personnalisé',
  'Accessoires', 'Galerie en ligne / QR code', 'GIF / Boomerang', 'Installation la veille',
];

// Pour les mariages, l'étape remplace « En attente / Loué ». Chaque étape
// donne la couleur du calendrier (orange = en attente, rouge = réservé).
const WEDDING_STAGES = [
  { key: 'request', label: 'Demande reçue', icon: '📩', status: 'pending' },
  { key: 'quote', label: 'Devis envoyé', icon: '📝', status: 'pending' },
  { key: 'signed', label: 'Devis signé', icon: '✍️', status: 'booked' },
  { key: 'deposit', label: 'Acompte reçu', icon: '💶', status: 'booked' },
  { key: 'validated', label: 'Mariage validé', icon: '💍', status: 'booked' },
];

// Points à cocher en plus de l'étape
const WEDDING_TODOS = [
  ['template', 'Template photo validé par les mariés'],
  ['balance', 'Solde réglé'],
];

// Grille tarifaire (édition 2026, TTC) : forfaits photos + déplacement.
// Modifiable dans Réglages → Grille tarifaire.
const PACK_SIZES = [100, 150, 200, 250, 300, 400, 500, 600];
const TRAVEL_TIERS = [20, 40, 50, 70]; // bornes hautes en km ; au-delà : sur devis
const DEFAULT_PRICING = {
  packs: { 100: 229, 150: 249, 200: 279, 250: 299, 300: 329, 400: 379, 500: 429, 600: 479 },
  travel: [0, 25, 35, 45],
};

// Matériel à cocher sur la fiche « Jour J »
const GEAR_ITEMS = [
  ['booth', 'Borne photobooth + pied'],
  ['printer', 'Imprimante'],
  ['paper', 'Papier et cartouches'],
  ['template', 'Cadre / template chargé dans la borne'],
  ['backdrop', 'Fond / décor'],
  ['props', 'Accessoires'],
  ['power', 'Rallonge et multiprise'],
  ['light', 'Éclairage'],
  ['qr', 'QR code de la galerie'],
  ['guestbook', 'Livre d\'or'],
];
const BACKUP_REMIND_DAYS = 14;

const state = {
  reservations: [],
  settings: { company: 'Mon Photobooth', cal: 'all' },
  cal: 'all', // calendrier affiché : 'all', 'booth' ou 'wedding'
  tab: 'calendar',
  month: startOfMonth(new Date()),
  listFilter: 'upcoming',
  listSearch: '',
  clientSearch: '',
  statsYear: new Date().getFullYear(),
};

/* ---------------- Storage ---------------- */

const DEFAULT_SETTINGS = { company: 'Mon Photobooth', cal: 'all' };

// Validation stricte de tout ce qui est lu (stockage ou fichier de
// sauvegarde) : seuls les champs connus sont gardés, avec une longueur
// maximale. Un fichier piégé ou corrompu ne peut donc rien injecter.
const TEXT_FIELDS = {
  clientName: 300, company: 200, phone: 60, email: 200, address: 500, eventType: 100, location: 300,
  venueAddress: 500, package: 200, guests: 12, price: 20, deposit: 20, notes: 20000,
  partner1: 150, partner2: 150, planner: 200, plannerPhone: 60, theme: 300, templateText: 300,
};
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/; // caractères sûrs uniquement
const CHECKLIST_KEYS = ['quote', 'contract', 'depositPaid', 'template', 'balance'];

function cleanReservation(raw) {
  if (!raw || typeof raw !== 'object' || typeof raw.start !== 'string' || !DATE_RE.test(raw.start)) return null;
  const r = {
    id: typeof raw.id === 'string' && ID_RE.test(raw.id) ? raw.id : uid(),
    cal: raw.cal === 'wedding' ? 'wedding' : 'booth',
    status: raw.status === 'booked' ? 'booked' : 'pending',
    start: raw.start,
    end: typeof raw.end === 'string' && DATE_RE.test(raw.end) && raw.end > raw.start ? raw.end : '',
    options: Array.isArray(raw.options) ? raw.options.filter((o) => WEDDING_OPTIONS.includes(o)) : [],
    checklist: {},
  };
  if (raw.photos === 'devis' || PACK_SIZES.includes(Number(raw.photos))) r.photos = String(raw.photos);
  if (/^\d{1,4}(\.\d{1,2})?$/.test(String(raw.km ?? ''))) r.km = String(raw.km);
  if (raw.gear && typeof raw.gear === 'object') {
    const gear = {};
    GEAR_ITEMS.forEach(([k]) => { if (raw.gear[k] === true) gear[k] = true; });
    if (Object.keys(gear).length) r.gear = gear;
  }
  if (WEDDING_STAGES.some((st) => st.key === raw.stage)) r.stage = raw.stage;
  Object.entries(TEXT_FIELDS).forEach(([f, max]) => {
    if (raw[f] !== undefined && raw[f] !== null && raw[f] !== '') r[f] = String(raw[f]).slice(0, max);
  });
  ['timeStart', 'timeEnd'].forEach((f) => { if (typeof raw[f] === 'string' && TIME_RE.test(raw[f])) r[f] = raw[f]; });
  if (raw.checklist && typeof raw.checklist === 'object') {
    CHECKLIST_KEYS.forEach((k) => { if (raw.checklist[k] === true) r.checklist[k] = true; });
  }
  ['createdAt', 'updatedAt'].forEach((f) => { if (typeof raw[f] === 'string' && raw[f].length <= 40) r[f] = raw[f]; });
  return normalize(r);
}

function cleanList(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : []).map(cleanReservation).filter(Boolean).map((r) => {
    if (seen.has(r.id)) r.id = uid();
    seen.add(r.id);
    return r;
  });
}

function cleanSettings(raw) {
  const out = { ...DEFAULT_SETTINGS };
  if (raw && typeof raw === 'object') {
    if (typeof raw.company === 'string' && raw.company.trim()) out.company = raw.company.trim().slice(0, 80);
    if (CAL_MODES.includes(raw.cal)) out.cal = raw.cal;
    if (typeof raw.lastBackup === 'string' && raw.lastBackup.length <= 40 && !Number.isNaN(Date.parse(raw.lastBackup))) out.lastBackup = raw.lastBackup;
    if (raw.pricing && typeof raw.pricing === 'object') out.pricing = cleanPricing(raw.pricing);
  }
  return out;
}

function cleanPricing(raw) {
  const num = (v, dflt) => {
    const n = Number(v);
    return v !== '' && v !== null && Number.isFinite(n) && n >= 0 && n <= 100000 ? Math.round(n * 100) / 100 : dflt;
  };
  const packs = {};
  PACK_SIZES.forEach((n) => { packs[n] = num(raw.packs && raw.packs[n], DEFAULT_PRICING.packs[n]); });
  const travel = TRAVEL_TIERS.map((_, i) => num(Array.isArray(raw.travel) ? raw.travel[i] : undefined, DEFAULT_PRICING.travel[i]));
  return { packs, travel };
}

function pricing() { return state.settings.pricing || DEFAULT_PRICING; }

// Prix selon la grille : forfait photos + déplacement (km aller).
function quote(r) {
  const photos = String(r.photos || '');
  if (!photos) return { none: true };
  const p = pricing();
  const kmTxt = String(r.km ?? '').trim();
  const km = kmTxt === '' ? 0 : Number(kmTxt);
  const pack = photos === 'devis' ? null : p.packs[photos] ?? null;
  const tier = Number.isFinite(km) ? TRAVEL_TIERS.findIndex((t) => km <= t) : -1;
  const travel = tier === -1 ? null : p.travel[tier];
  const notes = [];
  if (pack === null) notes.push('700 photos et + : sur devis');
  if (travel === null) notes.push('plus de 70 km : déplacement sur devis');
  return { pack, travel, km, kmSet: kmTxt !== '', total: pack !== null && travel !== null ? pack + travel : null, notes };
}

function photosLabel(r) {
  if (!r.photos) return '';
  return r.photos === 'devis' ? '700 photos et +' : `${r.photos} photos`;
}
function travelLabel(r) {
  if (!r.km) return '';
  const q = quote({ photos: '100', km: r.km });
  return `${r.km} km${q.travel === null ? ' (sur devis)' : q.travel === 0 ? ' (offert)' : ` (${fmt.money(q.travel)})`}`;
}

// Jours écoulés depuis la dernière sauvegarde (null : jamais)
function backupAge() {
  const t = Date.parse(state.settings.lastBackup || '');
  return Number.isNaN(t) ? null : Math.max(0, Math.floor((Date.now() - t) / 86400000));
}
function ageLabel(days) {
  if (days === null) return 'jamais';
  if (days === 0) return 'aujourd\'hui';
  if (days === 1) return 'hier';
  return `il y a ${days} jours`;
}
function gearFor(r) { return GEAR_ITEMS.filter(([k]) => k !== 'guestbook' || (r.options || []).includes('Livre d\'or') || (r.gear || {}).guestbook); }

function applyPayload(p) {
  state.reservations = cleanList(p && p.reservations);
  state.settings = cleanSettings(p && p.settings);
  state.cal = state.settings.cal;
}

function readJSON(key) {
  try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; }
}

function load() {
  applyPayload({ reservations: readJSON(STORE_KEY), settings: readJSON(SETTINGS_KEY) });
}

// Un mariage a toujours une étape, et son statut (couleur) en découle.
function normalize(r) {
  if (isWedding(r)) {
    r.stage = stageOf(r);
    r.status = stageInfo(r).status;
  }
  return r;
}

/* ---------- Verrouillage par code, Face ID et chiffrement ----------
   Quand le verrouillage est activé, rien n'est stocké en clair :
   - réservations et réglages sont chiffrés en AES-GCM 256 bits avec une clé
     aléatoire (la « clé des données »), qui n'existe en clair qu'en mémoire,
     pendant que l'appli est déverrouillée ;
   - cette clé est elle-même enveloppée (AES-KW) :
       · par une clé dérivée du code (PBKDF2-SHA-256, 600 000 itérations,
         sel aléatoire) ;
       · et, si Face ID est activé, par une clé produite par la puce sécurisée
         de l'iPhone via une clé d'accès (passkey, extension WebAuthn « PRF »).
         Face ID ne connaît donc jamais le code, et le code n'est jamais stocké.
   Les sauvegardes sont chiffrées avec un mot de passe à part (10 caractères
   minimum), pour qu'un fichier perdu ne puisse pas être « deviné ». */

const VAULT_KEY = 'boothplanner.vault.v1';
const LOCK_STATE_KEY = 'boothplanner.lockstate.v1';
const KDF_ITERATIONS = 600000;
const CODE_LENGTH = 6;
const AUTO_LOCK_MS = 60 * 1000; // hors de l'appli
const IDLE_LOCK_MS = 5 * 60 * 1000; // dans l'appli, sans toucher l'écran
const utf8 = (s) => new TextEncoder().encode(s);
const VAULT_AAD = utf8('boothplanner.vault.v1');
const BACKUP_AAD = utf8('boothplanner.backup.v1');
const BIO_INFO = utf8('boothplanner.faceid.v1');
// key : clé des données (non exportable) ; meta : enveloppes { pin, bio }
const vault = { key: null, meta: null };

const cryptoOK = () => !!(window.isSecureContext && window.crypto && crypto.subtle);
const hasVault = () => { try { return localStorage.getItem(VAULT_KEY) !== null; } catch (e) { return false; } };
const isLocked = () => hasVault() && !vault.key;
const bioSupported = () => !!(cryptoOK() && window.PublicKeyCredential && navigator.credentials);
const hasBio = () => !!(vault.meta && vault.meta.bio) && bioSupported();

function toB64(buf) {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
function fromB64(str) {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const okB64 = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && B64_RE.test(s);
const okIter = (n) => Number.isInteger(n) && n >= 100000 && n <= 5000000;

// Boîte chiffrée « simple » (ancien coffre v1 et sauvegardes)
function validBox(b) {
  return !!b && typeof b === 'object' && b.v === 1 && okIter(b.iter) && okB64(b.salt, 64) && okB64(b.iv, 32) && okB64(b.ct, 40000000);
}
function validVault(b) {
  if (!b || typeof b !== 'object') return false;
  if (b.v === 1) return validBox(b);
  const pinOK = !!b.pin && okIter(b.pin.iter) && okB64(b.pin.salt, 64) && okB64(b.pin.wk, 80);
  const bioOK = b.bio === undefined || (!!b.bio && okB64(b.bio.cred, 1400) && okB64(b.bio.salt, 64) && okB64(b.bio.wk, 80));
  return b.v === 2 && pinOK && bioOK && okB64(b.iv, 32) && okB64(b.ct, 40000000);
}

async function pbkdf2(secret, salt, iter, alg, usages) {
  const base = await crypto.subtle.importKey('raw', utf8(secret), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, base, alg, false, usages);
}
// Clé de chiffrement directe (ancien coffre et sauvegardes)
const deriveKey = (secret, salt, iter) => pbkdf2(secret, salt, iter, { name: 'AES-GCM', length: 256 }, ['encrypt', 'decrypt']);
// Clé qui enveloppe la clé des données
const pinKek = (code, salt, iter) => pbkdf2(code, salt, iter, { name: 'AES-KW', length: 256 }, ['wrapKey', 'unwrapKey']);
async function prfKek(secret) {
  const base = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: BIO_INFO },
    base, { name: 'AES-KW', length: 256 }, false, ['wrapKey', 'unwrapKey'],
  );
}
const newDataKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
async function wrapDataKey(kek, key) { return toB64(await crypto.subtle.wrapKey('raw', key, kek, 'AES-KW')); }
// Une mauvaise clé fait échouer le déballage (contrôle d'intégrité AES-KW)
function unwrapDataKey(kek, wk, extractable = false) {
  return crypto.subtle.unwrapKey('raw', fromB64(wk), kek, 'AES-KW', { name: 'AES-GCM', length: 256 }, extractable, ['encrypt', 'decrypt']);
}
// Copie non exportable de la clé, pour la session
async function sessionKey(key) {
  return crypto.subtle.importKey('raw', await crypto.subtle.exportKey('raw', key), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}
async function sealData(key, obj, aad = VAULT_AAD) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, utf8(JSON.stringify(obj)));
  return { iv: toB64(iv), ct: toB64(ct) };
}
async function openData(key, box, aad = VAULT_AAD) {
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(box.iv), additionalData: aad }, key, fromB64(box.ct));
  return JSON.parse(new TextDecoder().decode(pt));
}
async function newPinWrap(code, dataKey) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { iter: KDF_ITERATIONS, salt: toB64(salt), wk: await wrapDataKey(await pinKek(code, salt, KDF_ITERATIONS), dataKey) };
}
function snapshot() { return JSON.parse(JSON.stringify({ reservations: state.reservations, settings: state.settings })); }
async function writeVault(key, meta, payload) {
  const data = await sealData(key, payload);
  const box = { v: 2, pin: meta.pin, ...(meta.bio ? { bio: meta.bio } : {}), ...data };
  localStorage.setItem(VAULT_KEY, JSON.stringify(box));
}

// Ouvre le coffre avec le code. extractable : pour ré-envelopper la clé
// (changement de code, activation de Face ID), jamais pour la session.
async function openWithCode(code, extractable = false) {
  const box = readJSON(VAULT_KEY);
  if (!validVault(box)) throw new Error('format');
  if (box.v === 1) {
    const payload = await openData(await deriveKey(code, fromB64(box.salt), box.iter), box);
    return { box, payload, legacy: true };
  }
  const key = await unwrapDataKey(await pinKek(code, fromB64(box.pin.salt), box.pin.iter), box.pin.wk, extractable);
  return { box, key, payload: await openData(key, box) };
}

// Face ID : la clé d'accès renvoie un secret (PRF) propre à cette appli.
async function bioKek(bio, signal) {
  const cred = await navigator.credentials.get({
    signal,
    publicKey: {
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      rpId: location.hostname,
      allowCredentials: [{ type: 'public-key', id: fromB64(bio.cred) }],
      userVerification: 'required',
      timeout: 60000,
      extensions: { prf: { eval: { first: fromB64(bio.salt) } } },
    },
  });
  const prf = cred && cred.getClientExtensionResults().prf;
  if (!prf || !prf.results || !prf.results.first) throw new Error('prf');
  return prfKek(prf.results.first);
}
async function openWithBio(signal) {
  const box = readJSON(VAULT_KEY);
  if (!validVault(box) || box.v !== 2 || !box.bio) throw new Error('nobio');
  const key = await unwrapDataKey(await bioKek(box.bio, signal), box.bio.wk);
  return { box, key, payload: await openData(key, box) };
}

// Les écritures chiffrées sont mises en file pour garder leur ordre.
let saveChain = Promise.resolve();
function save() {
  if (hasVault()) {
    if (!vault.key) return saveChain; // verrouillé : on n'écrit jamais rien, et surtout rien en clair
    const snap = snapshot();
    const { key, meta } = vault;
    saveChain = saveChain
      .then(() => writeVault(key, meta, snap))
      .catch(() => toast('⚠️ Impossible d\'enregistrer'));
    return saveChain;
  }
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state.reservations));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
  } catch (e) {
    toast('⚠️ Impossible d\'enregistrer');
  }
  return saveChain;
}

// Anti-essais à répétition : après 5 erreurs, attente de 30 s, puis
// doublée à chaque nouvelle erreur (15 min au maximum).
function lockState() {
  const st = readJSON(LOCK_STATE_KEY);
  return st && Number.isFinite(st.fails) && Number.isFinite(st.until) ? st : { fails: 0, until: 0 };
}
function registerFail() {
  const st = lockState();
  st.fails += 1;
  if (st.fails >= 5) st.until = Date.now() + Math.min(15 * 60000, 30000 * 2 ** (st.fails - 5));
  try { localStorage.setItem(LOCK_STATE_KEY, JSON.stringify(st)); } catch (e) { /* rien */ }
  return st;
}
function resetFails() { try { localStorage.removeItem(LOCK_STATE_KEY); } catch (e) { /* rien */ } }
function throttleLeft() { return Math.max(0, lockState().until - Date.now()); }
function fmtWait(ms) { const sec = Math.ceil(ms / 1000); return sec >= 60 ? `${Math.ceil(sec / 60)} min` : `${sec} s`; }

function weakCode(c) {
  if (/^(\d)\1+$/.test(c)) return 'Code trop simple (chiffres identiques)';
  const d = c.split('').map(Number);
  const step = (k) => d.every((x, i) => i === 0 || x === (d[i - 1] + k) % 10);
  if (step(1) || step(9)) return 'Code trop simple (suite de chiffres)';
  if (/^(\d\d)\1\1$/.test(c) || /^(\d{3})\1$/.test(c)) return 'Code trop simple (motif répété)';
  if (/^(19|20)\d\d$/.test(c.slice(2)) && Number(c.slice(0, 2)) <= 31) return 'Évitez une date (anniversaire…)';
  return null;
}

function weakPassword(p) {
  if (p.length < 10) return 'Au moins 10 caractères';
  if (/^(.)\1+$/.test(p)) return 'Mot de passe trop simple';
  if (/^(azerty|qwerty|motdepasse|password|123456|photobooth|boothplanner)/i.test(p)) return 'Mot de passe trop courant';
  const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((re) => re.test(p)).length;
  if (kinds < 2 && p.length < 16) return 'Mélangez lettres et chiffres (ou 16 caractères minimum)';
  return null;
}

// Écran de saisie d'un code (plein écran, pavé numérique). Résout avec le
// code quand `validate` l'accepte (retourne null), 'bio' si Face ID a
// réussi, ou null si annulé.
function askCode({ title, subtitle, cancellable = true, forgot = false, validate, bio = null, autoBio = false }) {
  return new Promise((resolve) => {
    const el = document.createElement('div');
    el.className = 'lock';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.innerHTML = `
      <div class="lock-inner">
        <img class="lock-icon" src="icons/icon-192.png" alt="">
        <h2>${esc(title)}</h2>
        <p class="lock-sub">${esc(subtitle)}</p>
        <div class="pin-dots" aria-hidden="true">${'<i></i>'.repeat(CODE_LENGTH)}</div>
        <p class="lock-err" role="status" aria-live="assertive"></p>
        ${bio ? `<button type="button" class="bio-btn" data-pin-bio>${ICON.faceid}Utiliser Face ID</button>` : ''}
        <div class="pin-pad">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `<button type="button" data-pin="${n}">${n}</button>`).join('')}
          ${cancellable ? '<button type="button" class="pin-ghost" data-pin-cancel>Annuler</button>' : '<span></span>'}
          <button type="button" data-pin="0">0</button>
          <button type="button" class="pin-ghost" data-pin="del" aria-label="Effacer">${ICON.backspace}</button>
        </div>
        ${forgot ? '<button type="button" class="lock-link" data-pin-forgot>Code oublié ?</button>' : ''}
      </div>`;
    document.body.append(el);

    let code = '';
    let busy = false;
    let closed = false;
    let bioCtl = null; // Face ID en cours (annulé dès qu'on tape le code)
    const dotsBox = el.querySelector('.pin-dots');
    const dots = el.querySelectorAll('.pin-dots i');
    const err = el.querySelector('.lock-err');
    const paint = () => dots.forEach((dot, i) => dot.classList.toggle('on', i < code.length));
    const onKey = (e) => {
      if (/^\d$/.test(e.key)) press(e.key);
      else if (e.key === 'Backspace') press('del');
      else if (e.key === 'Escape' && cancellable) close(null);
    };
    function close(value) {
      if (closed) return;
      closed = true;
      if (bioCtl) bioCtl.abort();
      document.removeEventListener('keydown', onKey);
      el.remove();
      resolve(value);
    }
    el.cancel = () => close(null);
    function shake(msg) {
      err.textContent = msg;
      code = '';
      paint();
      dotsBox.classList.remove('shake');
      void dotsBox.offsetWidth; // relance l'animation
      dotsBox.classList.add('shake');
      haptic();
    }
    async function submit() {
      busy = true;
      el.classList.add('busy');
      err.textContent = 'Vérification…';
      let msg;
      try { msg = validate ? await validate(code) : null; } catch (e) { msg = 'Erreur, réessayez'; }
      busy = false;
      el.classList.remove('busy');
      if (!msg) { close(code); return; }
      shake(msg);
    }
    // Le pavé reste utilisable pendant Face ID : taper le code l'annule.
    async function useBio(silent) {
      if (busy || closed) return;
      if (bioCtl) bioCtl.abort();
      const ctl = new AbortController();
      bioCtl = ctl;
      if (!silent) err.textContent = 'Face ID…';
      try {
        await bio(ctl.signal);
        if (!ctl.signal.aborted) close('bio');
      } catch (e) {
        if (!ctl.signal.aborted && !closed && !silent) err.textContent = 'Face ID non reconnu : tapez votre code';
      } finally {
        if (bioCtl === ctl) bioCtl = null;
      }
    }
    function press(k) {
      if (bioCtl) { bioCtl.abort(); bioCtl = null; if (err.textContent === 'Face ID…') err.textContent = ''; }
      if (busy) return;
      if (k === 'del') { code = code.slice(0, -1); paint(); return; }
      if (code.length >= CODE_LENGTH) return;
      code += k;
      err.textContent = '';
      paint();
      if (code.length === CODE_LENGTH) setTimeout(submit, 120);
    }
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-pin],[data-pin-cancel],[data-pin-forgot],[data-pin-bio]');
      if (!b) return;
      if (b.hasAttribute('data-pin-cancel')) { close(null); return; }
      if (b.hasAttribute('data-pin-bio')) { useBio(false); return; }
      if (b.hasAttribute('data-pin-forgot')) {
        if (confirm('Code oublié ?\n\nVos données sont chiffrées : sans le code, personne ne peut les lire.\n\nLa seule solution est de TOUT EFFACER sur cet iPhone, puis de restaurer une sauvegarde (Réglages → Restaurer une sauvegarde).')
          && confirm('Effacer définitivement toutes les données de l\'appli sur cet iPhone ?')) {
          wipeEverything();
          close(null);
        }
        return;
      }
      press(b.dataset.pin);
    });
    document.addEventListener('keydown', onKey);
    // Face ID se propose tout seul (si l'iPhone l'autorise sans toucher l'écran)
    if (bio && autoBio) setTimeout(() => useBio(true), 350);
  });
}

function wipeEverything() {
  [VAULT_KEY, LOCK_STATE_KEY, STORE_KEY, SETTINGS_KEY].forEach((k) => { try { localStorage.removeItem(k); } catch (e) { /* rien */ } });
  vault.key = null;
  vault.meta = null;
}

function metaOf(box) { return { pin: box.pin, ...(box.bio ? { bio: box.bio } : {}) }; }

// Ancien coffre (clé tirée directement du code) → nouveau format, au
// premier déverrouillage. Les données ne sont jamais écrites en clair.
async function migrateVault(code, payload) {
  const dataKey = await newDataKey();
  const meta = { pin: await newPinWrap(code, dataKey) };
  const key = await sessionKey(dataKey);
  await writeVault(key, meta, payload);
  Object.assign(vault, { key, meta });
}

async function tryUnlock(code) {
  const wait = throttleLeft();
  if (wait) return `Trop d'essais. Réessayez dans ${fmtWait(wait)}.`;
  if (!validVault(readJSON(VAULT_KEY))) return 'Données illisibles. Utilisez « Code oublié ».';
  let res;
  try {
    res = await openWithCode(code);
  } catch (e) {
    const st = registerFail();
    return st.until > Date.now() ? `Code incorrect. Trop d'essais : attendez ${fmtWait(st.until - Date.now())}.` : 'Code incorrect';
  }
  resetFails();
  if (res.legacy) await migrateVault(code, res.payload);
  else Object.assign(vault, { key: res.key, meta: metaOf(res.box) });
  applyPayload(res.payload);
  return null;
}

async function bioUnlock(signal) {
  const res = await openWithBio(signal);
  if (vault.key || (signal && signal.aborted)) return; // déjà ouvert avec le code
  Object.assign(vault, { key: res.key, meta: metaOf(res.box) });
  applyPayload(res.payload);
  resetFails();
}

function vaultHasBio() { const b = readJSON(VAULT_KEY); return !!(b && b.v === 2 && b.bio) && bioSupported(); }

let lockOpen = false;
async function showLock() {
  if (lockOpen) return;
  lockOpen = true;
  document.querySelectorAll('.lock').forEach((n) => n.cancel && n.cancel());
  closeAllSheets();
  view.innerHTML = '';
  document.body.classList.add('is-locked');
  const withBio = vaultHasBio();
  const code = await askCode({
    title: 'Booth Planner',
    subtitle: withBio ? 'Face ID ou votre code pour ouvrir l\'appli' : 'Entrez votre code pour ouvrir l\'appli',
    cancellable: false,
    forgot: true,
    validate: tryUnlock,
    bio: withBio ? bioUnlock : null,
    autoBio: true,
  });
  document.body.classList.remove('is-locked');
  lockOpen = false;
  if (code === null) load(); // « Code oublié » : tout a été effacé
  render();
}

function lockNow() {
  if (!vault.key) return;
  vault.key = null;
  vault.meta = null;
  state.reservations = [];
  state.settings = { ...DEFAULT_SETTINGS };
  showLock();
}

// Redemande le code (ou Face ID si allowBio) avant une action sensible.
// Résout avec le code, 'bio', ou null si annulé.
function confirmCurrentCode(title, { allowBio = false, subtitle } = {}) {
  const bio = allowBio && hasBio();
  return askCode({
    title,
    subtitle: subtitle || (bio ? 'Face ID ou votre code' : 'Entrez votre code actuel'),
    validate: async (c) => {
      const wait = throttleLeft();
      if (wait) return `Trop d'essais. Réessayez dans ${fmtWait(wait)}.`;
      try {
        await openWithCode(c);
        resetFails();
        return null;
      } catch (e) {
        registerFail();
        return 'Code incorrect';
      }
    },
    bio: bio ? (signal) => openWithBio(signal) : null,
    autoBio: bio,
  });
}

// Avant d'exporter des données en clair ou de tout effacer : l'appli
// redemande le code (ou Face ID), comme les applis bancaires.
async function reauth(title) {
  if (!hasVault()) return true;
  return !!(await confirmCurrentCode(title, { allowBio: true }));
}

async function chooseNewCode() {
  const code = await askCode({ title: 'Choisissez un code', subtitle: `${CODE_LENGTH} chiffres que vous seul connaissez`, validate: weakCode });
  if (!code) return null;
  const again = await askCode({
    title: 'Confirmez le code', subtitle: 'Tapez-le une seconde fois', validate: (c) => (c === code ? null : 'Les deux codes ne correspondent pas'),
  });
  return again ? code : null;
}

async function enableLock() {
  if (!cryptoOK()) { toast('Verrouillage indisponible sur cette page'); return; }
  if (!confirm(`Protéger l'appli par un code à ${CODE_LENGTH} chiffres ?\n\nVos données seront chiffrées sur l'iPhone. Sans le code, elles seront IRRÉCUPÉRABLES : exportez d'abord une sauvegarde.`)) return;
  const code = await chooseNewCode();
  if (!code) return;
  try {
    const dataKey = await newDataKey();
    const meta = { pin: await newPinWrap(code, dataKey) };
    const key = await sessionKey(dataKey);
    await saveChain;
    await writeVault(key, meta, snapshot()); // d'abord le coffre…
    Object.assign(vault, { key, meta });
    localStorage.removeItem(STORE_KEY); // …ensuite seulement on efface la version en clair
    localStorage.removeItem(SETTINGS_KEY);
    resetFails();
    toast('🔒 Appli protégée par code');
  } catch (e) {
    toast('⚠️ Échec du verrouillage');
  }
  render();
}

async function changeLockCode() {
  const old = await confirmCurrentCode('Changer le code');
  if (!old) return;
  const code = await chooseNewCode();
  if (!code) return;
  try {
    const { key: dataKey } = await openWithCode(old, true);
    vault.meta = { ...vault.meta, pin: await newPinWrap(code, dataKey) };
    await save();
    toast('🔑 Nouveau code enregistré');
  } catch (e) {
    toast('⚠️ Échec du changement de code');
  }
  render();
}

async function disableLock() {
  if (!(await confirmCurrentCode('Désactiver le verrouillage'))) return;
  if (!confirm('Désactiver le verrouillage ?\nVos données seront de nouveau stockées en clair sur l\'iPhone, et Face ID sera désactivé.')) return;
  await saveChain;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state.reservations)); // d'abord la version en clair…
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
    localStorage.removeItem(VAULT_KEY); // …ensuite on supprime le coffre
    vault.key = null;
    vault.meta = null;
    resetFails();
    toast('Verrouillage désactivé');
  } catch (e) {
    toast('⚠️ Échec');
  }
  render();
}

/* ---------- Face ID ---------- */

async function enableBio() {
  if (!hasVault()) { toast('Activez d\'abord le code'); return; }
  let available = bioSupported();
  try { available = available && await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch (e) { available = false; }
  if (!available) { alert('Face ID n\'est pas disponible ici.\n\nIl faut l\'appli installée sur l\'écran d\'accueil d\'un iPhone avec Face ID (iOS 18 ou plus récent).'); return; }
  const code = await confirmCurrentCode('Activer Face ID');
  if (!code) return;
  let dataKey;
  try { ({ key: dataKey } = await openWithCode(code, true)); } catch (e) { toast('⚠️ Échec'); return; }
  const prfSalt = crypto.getRandomValues(new Uint8Array(32));
  let bio = null;

  // iOS n'autorise Face ID qu'après un toucher : chaque étape a son bouton.
  openSheet({
    title: 'Face ID',
    left: '<button class="txt-btn" data-close>Annuler</button>',
    body: `<div class="day-hero"><div class="dnum bio-hero">${ICON.faceid}</div>
      <p class="hint" id="bioText">L'iPhone va créer une <b>clé d'accès</b> « Booth Planner » protégée par Face ID. Elle sert uniquement à déverrouiller l'appli : votre code reste valable.</p></div>
      <button class="btn" id="bioGo">${ICON.faceid} Activer Face ID</button>`,
    onMount(sheet, entry) {
      const btn = sheet.querySelector('#bioGo');
      const text = sheet.querySelector('#bioText');
      const finish = async (kek) => {
        bio.wk = await wrapDataKey(kek, dataKey);
        vault.meta = { ...vault.meta, bio };
        await save();
        closeSheet(entry);
        toast('✅ Face ID activé');
        render();
      };
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          if (!bio) {
            const cred = await navigator.credentials.create({
              publicKey: {
                rp: { name: 'Booth Planner', id: location.hostname },
                user: { id: crypto.getRandomValues(new Uint8Array(16)), name: 'Booth Planner', displayName: 'Booth Planner' },
                challenge: crypto.getRandomValues(new Uint8Array(32)),
                pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
                authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
                attestation: 'none',
                timeout: 60000,
                extensions: { prf: { eval: { first: prfSalt } } },
              },
            });
            const prf = cred.getClientExtensionResults().prf;
            if (!prf || prf.enabled === false) throw new Error('noprf');
            bio = { cred: toB64(cred.rawId), salt: toB64(prfSalt) };
            if (prf.results && prf.results.first) { await finish(await prfKek(prf.results.first)); return; }
            // Certains iPhone ne donnent le secret qu'à la première utilisation
            text.textContent = 'Clé créée. Dernière étape : confirmez une fois avec Face ID.';
            btn.innerHTML = `${ICON.faceid} Confirmer avec Face ID`;
            btn.disabled = false;
            return;
          }
          await finish(await bioKek(bio));
        } catch (e) {
          btn.disabled = false;
          if (e && e.message === 'noprf') {
            closeSheet(entry);
            alert('Votre iPhone ne permet pas encore de chiffrer avec Face ID.\n\nMettez-le à jour (iOS 18 ou plus récent) et vérifiez que le Trousseau iCloud est activé. Votre code continue de protéger l\'appli.');
          } else {
            text.textContent = 'Face ID n\'a pas abouti. Réessayez, ou annulez : votre code reste actif.';
          }
        }
      });
    },
  });
}

async function disableBio() {
  if (!confirm('Désactiver Face ID ?\nL\'appli se déverrouillera uniquement avec votre code.')) return;
  const { bio, ...rest } = vault.meta || {};
  vault.meta = rest;
  await save();
  toast('Face ID désactivé');
  alert('Face ID est désactivé dans l\'appli.\n\nPour supprimer aussi la clé d\'accès de l\'iPhone : Réglages → Mots de passe → « Booth Planner ».');
  render();
}

function setCal(mode) {
  state.cal = CAL_MODES.includes(mode) ? mode : 'all';
  state.settings.cal = state.cal;
  save();
  haptic();
  render();
}

/* ---------------- Dates ---------------- */

function pad(n) { return String(n).padStart(2, '0'); }
function toKey(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return new Date(y, m - 1, d); }
function startOfMonth(d) { return new Date(d.getFullYear(), d.getMonth(), 1); }
function addDays(k, n) { const d = parseKey(k); d.setDate(d.getDate() + n); return toKey(d); }
function todayKey() { return toKey(new Date()); }
function dayDiff(a, b) { return Math.round((parseKey(b) - parseKey(a)) / 86400000); }

const fmt = {
  longDay: (k) => parseKey(k).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
  weekday: (k) => parseKey(k).toLocaleDateString('fr-FR', { weekday: 'long' }),
  dayMonthYear: (k) => parseKey(k).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
  short: (k) => parseKey(k).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }),
  monthShort: (k) => parseKey(k).toLocaleDateString('fr-FR', { month: 'short' }).replace('.', ''),
  monthYear: (d) => d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }),
  money: (n) => (Number(n) || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }),
};

function rangeLabel(r) {
  if (!r.end || r.end === r.start) return fmt.longDay(r.start);
  return `Du ${fmt.short(r.start)} au ${fmt.dayMonthYear(r.end)}`;
}

// "J-42", "Demain", "Aujourd'hui" (vide si la date est passée)
function countdown(k) {
  const d = dayDiff(todayKey(), k);
  if (d < 0) return '';
  if (d === 0) return 'Aujourd\'hui';
  if (d === 1) return 'Demain';
  return `J-${d}`;
}

/* ---------------- Queries ---------------- */

function calOf(r) { return r.cal === 'wedding' ? 'wedding' : 'booth'; }
function isWedding(r) { return calOf(r) === 'wedding'; }
function inView(r) { return state.cal === 'all' || calOf(r) === state.cal; }

function endOf(r) { return r.end && r.end >= r.start ? r.end : r.start; }
function onDayAll(k) { return state.reservations.filter((r) => r.start <= k && k <= endOf(r)); }
function onDay(k) { return onDayAll(k).filter(inView); }
// Réservations de l'AUTRE calendrier ce jour-là (quand un seul est affiché)
function otherOnDay(k) { return state.cal === 'all' ? [] : onDayAll(k).filter((r) => !inView(r)); }
function statusOf(list) {
  if (list.some((r) => r.status === 'booked')) return 'booked';
  if (list.length) return 'pending';
  return 'free';
}
function dayStatus(k) { return statusOf(onDay(k)); }
function byId(id) { return state.reservations.find((r) => r.id === id); }
function sortByDate(list) { return list.slice().sort((a, b) => a.start.localeCompare(b.start) || (a.timeStart || '').localeCompare(b.timeStart || '')); }
// Doubles réservations : vérifiées dans le même calendrier seulement. Une
// location et un mariage peuvent avoir lieu le même jour.
function overlaps(r) {
  return state.reservations.filter((o) => o.id !== r.id && calOf(o) === calOf(r) && o.start <= endOf(r) && r.start <= endOf(o));
}

function stageOf(r) {
  if (WEDDING_STAGES.some((st) => st.key === r.stage)) return r.stage;
  // Mariages enregistrés avant les étapes : déduite de l'ancien suivi
  const c = r.checklist || {};
  if (r.status === 'booked') return c.depositPaid ? 'deposit' : (c.contract ? 'signed' : 'validated');
  return c.quote ? 'quote' : 'request';
}
function stageInfo(r) { return WEDDING_STAGES.find((st) => st.key === stageOf(r)); }
// Libellé affiché dans les pastilles : l'étape pour un mariage
function statusLabel(r) { return isWedding(r) ? stageInfo(r).label : (STATUS[r.status] || STATUS.pending).label; }
function bookedWord() { return state.cal === 'wedding' ? 'Confirmés' : 'Loués'; }

function coupleName(r) {
  return [r.partner1, r.partner2].map((s) => String(s || '').trim()).filter(Boolean).join(' & ');
}
function displayName(r) {
  return (isWedding(r) && coupleName(r)) || r.clientName || 'Client sans nom';
}

function clientKey(r) { return (r.clientName || '').trim().toLowerCase(); }

function clients() {
  const map = new Map();
  sortByDate(state.reservations).forEach((r) => {
    const k = clientKey(r);
    if (!k) return;
    const c = map.get(k) || { key: k, name: r.clientName.trim(), reservations: [], total: 0 };
    c.reservations.push(r);
    // Les coordonnées les plus récentes l'emportent
    ['phone', 'email', 'address', 'company', 'partner1', 'partner2'].forEach((f) => { if (r[f]) c[f] = r[f]; });
    c.cal = calOf(r);
    if (r.status === 'booked') c.total += Number(r.price) || 0;
    map.set(k, c);
  });
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
}

/* ---------------- Utils ---------------- */

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]));
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
function initials(name) {
  const parts = String(name || '?').trim().split(/\s+/);
  return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}
function telHref(p) { return String(p || '').replace(/[^\d+]/g, ''); }
function haptic() { try { navigator.vibrate && navigator.vibrate(8); } catch (e) { /* iOS: pas de vibration */ } }

let toastTimer;
function toast(msg, ms = 2200) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

const ICON = {
  chevL: '<svg viewBox="0 0 24 24"><path d="M15 18l-6-6 6-6"/></svg>',
  chevR: '<svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  search: '<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>',
  phone: '<svg viewBox="0 0 24 24"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>',
  msg: '<svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-11.8 7L3 21l2-6A8 8 0 1 1 21 12z"/></svg>',
  mail: '<svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3.5 7l8.5 6 8.5-6"/></svg>',
  map: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/></svg>',
  cal: '<svg viewBox="0 0 24 24"><rect x="3" y="4.5" width="18" height="16.5" rx="3.5"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4M12 13v5M9.5 15.5h5"/></svg>',
  clock: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z"/></svg>',
  trash: '<svg viewBox="0 0 24 24"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  upload: '<svg viewBox="0 0 24 24"><path d="M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>',
  download: '<svg viewBox="0 0 24 24"><path d="M12 3v12M7 10l5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/></svg>',
  table: '<svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 10h18M9 10v10"/></svg>',
  lock: '<svg viewBox="0 0 24 24"><rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/></svg>',
  unlock: '<svg viewBox="0 0 24 24"><rect x="4.5" y="10.5" width="15" height="10.5" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 7.6-1.7"/></svg>',
  key: '<svg viewBox="0 0 24 24"><circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l2.5 2.5M14 9l2 2"/></svg>',
  backspace: '<svg viewBox="0 0 24 24"><path d="M21 5H9l-6 7 6 7h12a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1z"/><path d="M17 9l-6 6M11 9l6 6"/></svg>',
  doc: '<svg viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>',
  faceid: '<svg viewBox="0 0 24 24"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1.5M15 9v1.5M12 9v4h-1M9.5 15.5c1.4 1 3.6 1 5 0"/></svg>',
  tag: '<svg viewBox="0 0 24 24"><path d="M20.6 13.4L13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/></svg>',
  shield: '<svg viewBox="0 0 24 24"><path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/></svg>',
  van: '<svg viewBox="0 0 24 24"><path d="M2 7h11v9H2zM13 10h4l4 3.5V16h-8z"/><circle cx="6" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/></svg>',
};

/* ---------------- Rendering: tabs ---------------- */

const view = document.getElementById('view');

function render() {
  if (isLocked()) return;
  document.body.dataset.mode = state.cal; // thème doré en mode Mariages
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === state.tab));
  if (state.tab === 'calendar') renderCalendar();
  else if (state.tab === 'list') renderList();
  else if (state.tab === 'clients') renderClients();
  else if (state.tab === 'stats') renderStats();
  else renderSettings();
}

function renderFab() {
  return `<button class="fab" data-act="new" aria-label="Nouvelle réservation">${ICON.plus}</button>`;
}

function calSwitchHTML() {
  const opts = [['all', 'Tous'], ['booth', '📸 Photobooth'], ['wedding', '💍 Mariages']];
  return `<div class="segmented calswitch" role="tablist" aria-label="Calendrier affiché">
    ${opts.map(([v, l]) => `<button data-setcal="${v}" class="${state.cal === v ? 'on' : ''}" role="tab" aria-selected="${state.cal === v}">${l}</button>`).join('')}
  </div>`;
}

/* ---------- Calendrier ---------- */

function renderCalendar() {
  const m = state.month;
  const y = m.getFullYear();
  const mo = m.getMonth();
  const first = (new Date(y, mo, 1).getDay() + 6) % 7; // lundi = 0
  const days = new Date(y, mo + 1, 0).getDate();
  const today = todayKey();
  const other = state.cal === 'booth' ? 'wedding' : 'booth';
  let hasOther = false;

  let cells = '';
  for (let i = 0; i < first; i++) cells += '<div class="day out"></div>';
  for (let d = 1; d <= days; d++) {
    const k = `${y}-${pad(mo + 1)}-${pad(d)}`;
    const list = onDay(k);
    const st = statusOf(list);
    let marks = '';
    if (state.cal === 'all') {
      // Une pastille par calendrier présent ce jour-là
      marks = [...new Set(list.map(calOf))].sort().map((c) => `<i class="mk ${c}"></i>`).join('');
    } else {
      if (list.length) marks += '<i class="mk cur"></i>';
      if (otherOnDay(k).length) { marks += '<i class="mk other"></i>'; hasOther = true; }
    }
    const cls = ['day', st !== 'free' ? st : '', k < today ? 'past' : '', k === today ? 'today' : ''].join(' ');
    cells += `<button class="${cls}" data-day="${k}" aria-label="${esc(fmt.longDay(k))} — ${STATUS[st].label}">
      ${d}${list.length > 1 ? `<span class="count">×${list.length}</span>` : ''}${marks ? `<span class="marks">${marks}</span>` : ''}
    </button>`;
  }

  const mStart = `${y}-${pad(mo + 1)}-01`;
  const mEnd = `${y}-${pad(mo + 1)}-${pad(days)}`;
  const inMonth = state.reservations.filter((r) => inView(r) && r.start <= mEnd && endOf(r) >= mStart);
  const booked = inMonth.filter((r) => r.status === 'booked');
  const pending = inMonth.filter((r) => r.status === 'pending');
  const revenue = booked.filter((r) => r.start >= mStart).reduce((s, r) => s + (Number(r.price) || 0), 0);

  const week = weekBlock(today);
  const upcoming = sortByDate(state.reservations.filter((r) => inView(r) && endOf(r) >= today && !week.ids.has(r.id))).slice(0, 4);
  const calInfo = state.cal === 'all' ? null : CALENDARS[state.cal];

  let legend2 = '';
  if (state.cal === 'all') {
    legend2 = '<div class="legend cals"><span><i class="mk booth"></i>📸 Photobooth</span><span><i class="mk wedding"></i>💍 Mariages</span></div>';
  } else if (hasOther) {
    legend2 = `<div class="legend cals"><span><i class="mk other"></i>Réservation côté ${CALENDARS[other].icon} ${CALENDARS[other].label}</span></div>`;
  }

  view.innerHTML = `
    <header class="header">
      <div>
        <div class="eyebrow">${esc(state.settings.company || 'Photobooth')} · ${y}</div>
        <h1 class="title">${esc(m.toLocaleDateString('fr-FR', { month: 'long' }))}</h1>
      </div>
      <div class="header-actions">
        <button class="icon-btn" data-act="prev" aria-label="Mois précédent">${ICON.chevL}</button>
        <button class="pill-btn" data-act="today">Auj.</button>
        <button class="icon-btn" data-act="next" aria-label="Mois suivant">${ICON.chevR}</button>
      </div>
    </header>

    ${calSwitchHTML()}

    ${alertsHTML()}

    <div class="stats">
      <div class="stat booked"><div class="v">${booked.length}</div><div class="l">${bookedWord()}</div></div>
      <div class="stat pending"><div class="v">${pending.length}</div><div class="l">En attente</div></div>
      <div class="stat money"><div class="v">${fmt.money(revenue)}</div><div class="l">CA du mois</div></div>
    </div>

    <section class="cal" id="cal">
      <div class="cal-head">${['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'].map((d) => `<div>${d}</div>`).join('')}</div>
      <div class="cal-grid">${cells}</div>
      <div class="legend">
        <span class="free"><i></i>Libre</span>
        <span class="pending"><i></i>En attente</span>
        <span class="booked"><i></i>${state.cal === 'wedding' ? 'Confirmé' : 'Loué'}</span>
      </div>
      ${legend2}
    </section>

    ${week.html}

    <h2 class="section-title">${week.html ? 'Et ensuite' : (calInfo ? calInfo.upcoming : 'Prochaines prestations')}</h2>
    ${upcoming.length
    ? upcoming.map((r) => cardHTML(r)).join('')
    : week.html ? '' : emptyHTML(calInfo ? calInfo.icon : '📸', calInfo ? calInfo.none : 'Aucune prestation à venir', 'Touchez une date du calendrier pour ajouter une réservation.')}
    ${renderFab()}
  `;

  // Balayage gauche/droite pour changer de mois
  const cal = document.getElementById('cal');
  let sx = null; let sy = null;
  cal.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
  cal.addEventListener('touchend', (e) => {
    if (sx === null) return;
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) shiftMonth(dx < 0 ? 1 : -1);
    sx = null;
  });
}

// Bandeaux d'alerte : appli non protégée, sauvegarde trop ancienne
function alertsHTML() {
  if (!state.reservations.length) return '';
  let html = '';
  if (!hasVault()) {
    html += `<button class="alert danger" data-act="lock-on">${ICON.unlock}<span><b>Appli non protégée</b><small>Activez le code : vos données seront chiffrées</small></span></button>`;
  }
  const age = backupAge();
  if (age === null || age >= BACKUP_REMIND_DAYS) {
    html += `<button class="alert" data-act="export">${ICON.upload}<span><b>Dernière sauvegarde : ${ageLabel(age)}</b><small>Vos données ne vivent que sur cet iPhone. Touchez pour sauvegarder.</small></span></button>`;
  }
  return html;
}

// « Ce week-end » / « Cette semaine » : d'aujourd'hui jusqu'à dimanche
function weekBlock(today) {
  const wd = (parseKey(today).getDay() + 6) % 7; // lundi = 0
  const end = addDays(today, 6 - wd);
  const list = sortByDate(state.reservations.filter((r) => inView(r) && r.start <= end && endOf(r) >= today));
  if (!list.length) return { html: '', ids: new Set() };
  const weekend = list.every((r) => (parseKey(r.start < today ? today : r.start).getDay() + 6) % 7 >= 4);
  return {
    ids: new Set(list.map((r) => r.id)),
    html: `<h2 class="section-title">${ICON.van}${weekend ? 'Ce week-end' : 'Cette semaine'}</h2>${list.map((r) => jjCardHTML(r)).join('')}`,
  };
}

function gearProgress(r) {
  const items = gearFor(r);
  return { done: items.filter(([k]) => (r.gear || {})[k]).length, total: items.length };
}

function jjCardHTML(r) {
  const st = STATUS[r.status] || STATUS.pending;
  const g = gearProgress(r);
  const sub = [[r.timeStart, r.timeEnd].filter(Boolean).join('–'), r.location].filter(Boolean).join(' · ') || fmt.weekday(r.start);
  const icon = state.cal === 'all' ? `<span class="cal-ic">${CALENDARS[calOf(r)].icon}</span>` : '';
  return `<button class="card jj" data-jourj="${esc(r.id)}">
    <div class="datebox ${st.cls}"><span class="d">${parseKey(r.start).getDate()}</span><span class="m">${esc(fmt.monthShort(r.start))}</span></div>
    <div class="main">
      <div class="name">${icon}${esc(displayName(r))}</div>
      <div class="sub">${esc(sub)}</div>
    </div>
    <div class="right">
      <span class="badge ${r.status === 'pending' ? 'pending' : 'count'}">${esc(r.status === 'pending' ? statusLabel(r) : countdown(r.start) || 'En cours')}</span>
      <div class="gear-mini ${g.done === g.total ? 'ok' : ''}">🧰 ${g.done}/${g.total}</div>
    </div>
  </button>`;
}

function shiftMonth(n) {
  state.month = new Date(state.month.getFullYear(), state.month.getMonth() + n, 1);
  render();
}

// showIcon : affiche 📸 / 💍 devant le nom (vue « Tous », ou réservation de
// l'autre calendrier). Toujours appeler via (r) => cardHTML(r), jamais
// .map(cardHTML) : l'index serait pris pour showIcon.
function cardHTML(r, showIcon = state.cal === 'all' || !inView(r)) {
  const st = STATUS[r.status] || STATUS.pending;
  const multi = r.end && r.end !== r.start;
  const parts = isWedding(r)
    ? [r.location, r.guests ? `${r.guests} invités` : '', endOf(r) >= todayKey() ? countdown(r.start) : '']
    : [r.eventType, r.location, r.timeStart];
  const sub = parts.filter(Boolean).join(' · ') || (multi ? `Jusqu'au ${fmt.short(r.end)}` : fmt.weekday(r.start));
  const icon = showIcon ? `<span class="cal-ic">${CALENDARS[calOf(r)].icon}</span>` : '';
  return `<button class="card" data-open="${esc(r.id)}">
    <div class="datebox ${st.cls}"><span class="d">${parseKey(r.start).getDate()}</span><span class="m">${esc(fmt.monthShort(r.start))}</span></div>
    <div class="main">
      <div class="name">${icon}${esc(displayName(r))}</div>
      <div class="sub">${esc(sub)}</div>
    </div>
    <div class="right">
      <span class="badge ${st.cls}">${esc(statusLabel(r))}</span>
      ${r.price ? `<div class="price">${fmt.money(r.price)}</div>` : ''}
    </div>
  </button>`;
}

function emptyHTML(emoji, title, text) {
  return `<div class="empty"><div class="big">${emoji}</div><b>${esc(title)}</b>${esc(text)}</div>`;
}

/* ---------- Liste ---------- */

function renderList() {
  const total = state.reservations.filter(inView).length;
  view.innerHTML = `
    <header class="header"><div><div class="eyebrow">${total} au total</div><h1 class="title">${state.cal === 'wedding' ? 'Mariages' : 'Réservations'}</h1></div></header>
    ${calSwitchHTML()}
    <label class="search">${ICON.search}<input id="listSearch" type="search" placeholder="Client, mariés, lieu, type…" value="${esc(state.listSearch)}" autocomplete="off"></label>
    <div class="segmented" id="listSeg">
      ${[['upcoming', 'À venir'], ['pending', 'En attente'], ['booked', bookedWord()], ['past', 'Passées']]
    .map(([v, l]) => `<button data-v="${v}" class="${state.listFilter === v ? 'on' : ''}">${l}</button>`).join('')}
    </div>
    <div id="listBody"></div>
    ${renderFab()}
  `;
  document.getElementById('listSearch').addEventListener('input', (e) => { state.listSearch = e.target.value; renderListBody(); });
  document.getElementById('listSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    state.listFilter = b.dataset.v; renderList();
  });
  renderListBody();
}

function renderListBody() {
  const today = todayKey();
  const q = state.listSearch.trim().toLowerCase();
  let list = state.reservations.filter((r) => {
    if (!inView(r)) return false;
    const upcoming = endOf(r) >= today;
    switch (state.listFilter) {
      case 'upcoming': return upcoming;
      case 'pending': return upcoming && r.status === 'pending';
      case 'booked': return upcoming && r.status === 'booked';
      default: return !upcoming;
    }
  });
  if (q) {
    list = list.filter((r) => [r.clientName, r.partner1, r.partner2, r.location, r.venueAddress, r.eventType, r.phone,
      r.email, r.notes, r.company, r.planner, r.theme]
      .some((v) => String(v || '').toLowerCase().includes(q)));
  }
  list = sortByDate(list);
  if (state.listFilter === 'past') list.reverse();

  const body = document.getElementById('listBody');
  if (!list.length) {
    body.innerHTML = emptyHTML(q ? '🔍' : '🗓️', q ? 'Aucun résultat' : 'Rien ici pour le moment', q ? 'Essayez une autre recherche.' : 'Ajoutez une réservation avec le bouton +.');
    return;
  }
  let html = ''; let current = '';
  list.forEach((r) => {
    const label = fmt.monthYear(parseKey(r.start));
    if (label !== current) { html += `<div class="month-label">${esc(label)}</div>`; current = label; }
    html += cardHTML(r);
  });
  body.innerHTML = html;
}

/* ---------- Clients ---------- */

function avatarHTML(c) {
  return c.cal === 'wedding' ? '<div class="avatar wed">💍</div>' : `<div class="avatar">${esc(initials(c.name))}</div>`;
}

function renderClients() {
  const all = clients();
  view.innerHTML = `
    <header class="header"><div><div class="eyebrow">${all.length} client${all.length > 1 ? 's' : ''}</div><h1 class="title">Clients</h1></div></header>
    <label class="search">${ICON.search}<input id="clientSearch" type="search" placeholder="Nom, téléphone, email…" value="${esc(state.clientSearch)}" autocomplete="off"></label>
    <div id="clientBody"></div>
    ${renderFab()}
  `;
  document.getElementById('clientSearch').addEventListener('input', (e) => { state.clientSearch = e.target.value; renderClientBody(); });
  renderClientBody();
}

function renderClientBody() {
  const q = state.clientSearch.trim().toLowerCase();
  const list = clients().filter((c) => !q || [c.name, c.phone, c.email, c.company].some((v) => String(v || '').toLowerCase().includes(q)));
  const body = document.getElementById('clientBody');
  if (!list.length) {
    body.innerHTML = emptyHTML('👥', q ? 'Aucun résultat' : 'Aucun client', q ? 'Essayez une autre recherche.' : 'Les clients apparaissent ici dès votre première réservation.');
    return;
  }
  body.innerHTML = list.map((c) => `
    <button class="card" data-client="${esc(c.key)}">
      ${avatarHTML(c)}
      <div class="main">
        <div class="name">${esc(c.name)}</div>
        <div class="sub">${esc(c.phone || c.email || c.company || '—')}</div>
      </div>
      <div class="right">
        <div class="sub">${c.reservations.length} résa.</div>
        ${c.total ? `<div class="price">${fmt.money(c.total)}</div>` : ''}
      </div>
    </button>`).join('');
}

/* ---------- Chiffres ---------- */

// Type de prestation : le calendrier Mariages forme un type à lui seul ;
// les réservations Photobooth sont regroupées par type d'événement.
function prestaType(r) {
  if (isWedding(r)) return { key: 'wedding', label: 'Mariages', icon: '💍', cal: 'wedding' };
  const t = (r.eventType || '').trim();
  return { key: `b:${t}`, label: t || 'Type non précisé', icon: '📸', cal: 'booth' };
}

function shortMoney(n) {
  if (!n) return '';
  return n >= 1000 ? `${(n / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} k` : String(Math.round(n));
}

// Chiffre d'affaires = prix des réservations louées / confirmées dont la date
// tombe dans l'année choisie ; les demandes en attente sont comptées à part.
function renderStats() {
  const y = state.statsYear;
  const price = (r) => Number(r.price) || 0;
  const ofYear = (yr) => state.reservations.filter((r) => inView(r) && r.start.slice(0, 4) === String(yr));
  const sum = (list, f) => list.reduce((acc, r) => acc + f(r), 0);
  const list = ofYear(y);
  const booked = list.filter((r) => r.status === 'booked');
  const pending = list.filter((r) => r.status === 'pending');
  const total = sum(booked, price);
  const deposits = sum(booked, (r) => Math.min(Number(r.deposit) || 0, price(r)));
  const pendingTotal = sum(pending, price);
  const prevTotal = sum(ofYear(y - 1).filter((r) => r.status === 'booked'), price);

  const types = new Map();
  list.forEach((r) => {
    const t = prestaType(r);
    const e = types.get(t.key) || { ...t, n: 0, ca: 0, pn: 0, pca: 0 };
    if (r.status === 'booked') { e.n += 1; e.ca += price(r); } else { e.pn += 1; e.pca += price(r); }
    types.set(t.key, e);
  });
  const rows = [...types.values()].sort((a, b) => b.ca - a.ca || b.pca - a.pca);
  const maxCa = Math.max(1, ...rows.map((t) => t.ca));

  const months = Array.from({ length: 12 }, (_, m) => sum(booked.filter((r) => Number(r.start.slice(5, 7)) === m + 1), price));
  const maxMonth = Math.max(1, ...months);
  const now = new Date();
  const thisMonth = now.getFullYear() === y ? now.getMonth() : -1;

  let delta = '';
  if (prevTotal > 0) {
    const pct = Math.round(((total - prevTotal) / prevTotal) * 100);
    delta = `<span class="ca-delta ${pct > 0 ? 'up' : pct < 0 ? 'down' : ''}">${pct > 0 ? '+' : ''}${pct} % par rapport à ${y - 1} (${fmt.money(prevTotal)})</span>`;
  }

  const typeRows = rows.map((t) => `
    <div class="type-row">
      <div class="tl">${t.icon} ${esc(t.label)}</div>
      <div class="tv">${fmt.money(t.ca)}</div>
      <div class="tm">${t.n} prestation${t.n > 1 ? 's' : ''}${t.n ? ` · moy. ${fmt.money(t.ca / t.n)}` : ''}${t.pn ? ` · + ${fmt.money(t.pca)} en attente (${t.pn})` : ''}</div>
      <div class="tp">${total ? Math.round((t.ca / total) * 100) : 0} %</div>
      <div class="type-bar ${t.cal}"><i style="width:${Math.round((t.ca / maxCa) * 100)}%"></i></div>
    </div>`).join('');

  const monthCols = months.map((v, m) => `
    <div class="month ${m === thisMonth ? 'now' : ''}" title="${esc(fmt.monthYear(new Date(y, m, 1)))} : ${fmt.money(v)}">
      <b>${shortMoney(v)}</b>
      <i class="${v ? '' : 'zero'}" style="height:${v ? Math.max(4, Math.round((v / maxMonth) * 100)) : 2}%"></i>
      <span>${'JFMAMJJASOND'[m]}</span>
    </div>`).join('');

  view.innerHTML = `
    <header class="header">
      <div><div class="eyebrow">${esc(state.settings.company || 'Photobooth')}</div><h1 class="title">Chiffres ${y}</h1></div>
      <div class="header-actions">
        <button class="icon-btn" data-act="stats-prev" aria-label="Année précédente">${ICON.chevL}</button>
        <button class="icon-btn" data-act="stats-next" aria-label="Année suivante">${ICON.chevR}</button>
      </div>
    </header>

    ${calSwitchHTML()}

    <div class="ca-hero">
      <div class="ca-big">${fmt.money(total)}</div>
      <div class="ca-sub">de chiffre d'affaires ${state.cal === 'all' ? '' : `${CALENDARS[state.cal].icon} `}en ${y} · ${booked.length} prestation${booked.length > 1 ? 's' : ''}${booked.length ? ` · panier moyen ${fmt.money(total / booked.length)}` : ''}</div>
      ${delta}
    </div>

    <div class="stats">
      <div class="stat"><div class="v sm">${fmt.money(deposits)}</div><div class="l">Acomptes reçus</div></div>
      <div class="stat booked"><div class="v sm">${fmt.money(total - deposits)}</div><div class="l">Reste à encaisser</div></div>
      <div class="stat pending"><div class="v sm">${fmt.money(pendingTotal)}</div><div class="l">En attente (${pending.length})</div></div>
    </div>

    <h2 class="section-title">Par type de prestation</h2>
    ${rows.length ? `<div class="group">${typeRows}</div>` : emptyHTML('📊', `Aucune réservation en ${y}`, 'Les chiffres apparaissent dès qu\'une réservation a un prix.')}

    <h2 class="section-title">Mois par mois</h2>
    <div class="group months" aria-label="Chiffre d'affaires par mois">${monthCols}</div>

    <p class="hint">Chiffre d'affaires : prix des réservations louées ou confirmées dont la date tombe en ${y}. Les demandes en attente sont comptées à part. Le type vient du champ « Type » des réservations Photobooth.</p>
  `;
}

/* ---------- Réglages ---------- */

function renderSettings() {
  const booked = state.reservations.filter((r) => r.status === 'booked');
  const year = String(new Date().getFullYear());
  const yearRevenue = booked.filter((r) => r.start.startsWith(year)).reduce((s, r) => s + (Number(r.price) || 0), 0);
  const nWedding = state.reservations.filter(isWedding).length;
  const nBooth = state.reservations.length - nWedding;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone;
  const locked = !!vault.key;
  const bio = hasBio();
  const age = backupAge();
  const row = (act, color, icon, title, small = '', cls = '') => `
      <button class="setting-row ${cls}" data-act="${act}">
        <span class="ic" style="background:${color}">${icon}</span>
        <span class="t">${title}${small ? `<small>${small}</small>` : ''}</span>
      </button>`;
  const security = locked
    ? row('lock-now', '#1d1d1f', ICON.lock, 'Verrouiller maintenant', 'Automatique après 1 min hors de l\'appli ou 5 min sans y toucher')
      + (bio
        ? row('bio-off', '#30b158', ICON.faceid, 'Face ID activé', 'Touchez pour le désactiver')
        : row('bio-on', '#30b158', ICON.faceid, 'Déverrouiller avec Face ID', 'Plus rapide, aussi sûr : la clé reste dans la puce de l\'iPhone'))
      + row('lock-change', '#8e8e93', ICON.key, 'Changer le code')
      + row('lock-off', '#ff3b30', ICON.unlock, 'Désactiver le verrouillage', '', 'danger')
    : row('lock-on', '#1d1d1f', ICON.lock, 'Protéger l\'appli par un code', `Code à ${CODE_LENGTH} chiffres · données chiffrées · Face ID ensuite`);
  const check = (ok, label, value) => `<div class="row"><span class="k">${ok ? '✅' : '⚠️'} ${label}</span><span class="v">${esc(value)}</span></div>`;

  view.innerHTML = `
    <header class="header"><div><div class="eyebrow">Booth Planner</div><h1 class="title">Réglages</h1></div></header>

    <div class="stats">
      <div class="stat"><div class="v">${nBooth}</div><div class="l">📸 Photobooth</div></div>
      <div class="stat"><div class="v">${nWedding}</div><div class="l">💍 Mariages</div></div>
      <div class="stat money"><div class="v">${fmt.money(yearRevenue)}</div><div class="l">CA ${year}</div></div>
    </div>

    <div class="group-title">Entreprise</div>
    <div class="group">
      <div class="field"><label for="company">Nom</label><input id="company" value="${esc(state.settings.company)}" placeholder="Mon Photobooth"></div>
      ${row('pricing', '#ff9500', ICON.tag, 'Grille tarifaire', 'Forfaits photos et déplacement : le prix se calcule tout seul')}
    </div>

    <div class="group-title">Sécurité</div>
    <div class="group security-check">
      ${check(locked, 'Code de verrouillage', locked ? 'Activé' : 'Désactivé')}
      ${locked ? check(bio, 'Face ID', bio ? 'Activé' : 'Non activé') : ''}
      ${check(age !== null && age < BACKUP_REMIND_DAYS, 'Dernière sauvegarde', ageLabel(age))}
      ${check(true, 'Sauvegardes', 'Chiffrées par mot de passe')}
    </div>
    <div class="group">${security}
    </div>
    <p class="hint">${locked
    ? '🔐 Vos réservations sont chiffrées (AES-256) sur cet iPhone. Sans le code ou votre visage, elles sont illisibles.'
    : 'Conseillé : sans code, toute personne qui a votre iPhone déverrouillé en main peut ouvrir l\'appli.'}
    Booth Planner n'a ni compte, ni serveur, ni espace « admin » en ligne : rien n'est envoyé sur Internet, il n'y a donc rien à pirater à distance.</p>

    <div class="group-title">Sauvegarde et exports</div>
    <div class="group">
      ${row('export', '#6c5ce7', ICON.upload, 'Exporter une sauvegarde', `Chiffrée par mot de passe · dernière : ${ageLabel(age)}`)}
      ${row('import', '#0a84ff', ICON.download, 'Restaurer ou ajouter une sauvegarde', 'Ajoute les réservations du fichier, ou remplace tout')}
      ${row('ics-all', '#ff2d55', ICON.cal, 'Envoyer au calendrier de l\'iPhone', 'Toutes les dates en une fois')}
      ${row('csv', '#30b158', ICON.table, 'Exporter en tableau (CSV)', `Pour Excel / Numbers / compta${locked ? ' · fichier non chiffré' : ''}`)}
      ${row('wipe', '#ff3b30', ICON.trash, 'Tout effacer', '', 'danger')}
    </div>
    <p class="hint">Vos données (les deux calendriers) sont enregistrées uniquement sur cet iPhone. Un rappel apparaît si la dernière sauvegarde a plus de ${BACKUP_REMIND_DAYS} jours.</p>

    ${standalone ? '' : `
    <div class="group-title">Installer sur l'iPhone</div>
    <div class="group"><div class="notes">1. Ouvrez cette page dans <b>Safari</b>.
2. Touchez le bouton <b>Partager</b> ⬆︎.
3. Choisissez <b>« Sur l'écran d'accueil »</b>.
L'appli s'ouvrira alors en plein écran, comme une app de l'App Store, même sans connexion.</div></div>`}

    <div class="brand"><img src="icons/icon-192.png" alt="">Booth Planner · v4.0</div>
    <input type="file" id="importFile" accept="application/json,.json" hidden>
  `;

  document.getElementById('company').addEventListener('change', (e) => {
    state.settings.company = e.target.value.trim().slice(0, 80) || 'Mon Photobooth';
    save(); toast('Nom enregistré');
  });
  document.getElementById('importFile').addEventListener('change', importBackup);
}

function openPricing() {
  const body = () => {
    const p = pricing();
    const bounds = ['0 à 20 km', '21 à 40 km', '41 à 50 km', '51 à 70 km'];
    return `
      <p class="hint" style="margin-top:0">Prix TTC utilisés pour calculer automatiquement le prix d'une réservation (forfait + déplacement).</p>
      <div class="group-title">Forfaits photos</div>
      <div class="group">
        ${PACK_SIZES.map((n) => `<div class="field"><label for="pk-${n}">${n} photos</label><input id="pk-${n}" data-pack="${n}" type="number" inputmode="decimal" min="0" step="1" value="${p.packs[n]}"><span class="suffix">€</span></div>`).join('')}
        <div class="field"><label>700 et +</label><span class="v-muted">Sur devis</span></div>
      </div>
      <div class="group-title">Déplacement (trajet aller)</div>
      <div class="group">
        ${bounds.map((l, i) => `<div class="field"><label for="tr-${i}">${l}</label><input id="tr-${i}" data-travel="${i}" type="number" inputmode="decimal" min="0" step="1" value="${p.travel[i]}"><span class="suffix">€</span></div>`).join('')}
        <div class="field"><label>Plus de 70 km</label><span class="v-muted">Sur devis</span></div>
      </div>
      <button class="btn secondary" id="pricingReset">Revenir à la grille 2026</button>`;
  };
  openSheet({
    title: 'Grille tarifaire',
    right: '<button class="txt-btn r" data-close>OK</button>',
    body: body(),
    full: true,
    onMount(sheet) {
      const bodyEl = sheet.querySelector('.sheet-body');
      bodyEl.addEventListener('change', (e) => {
        const inp = e.target;
        const p = JSON.parse(JSON.stringify(pricing()));
        if (inp.dataset.pack) p.packs[inp.dataset.pack] = inp.value;
        else if (inp.dataset.travel) p.travel[Number(inp.dataset.travel)] = inp.value;
        else return;
        state.settings.pricing = cleanPricing(p);
        inp.value = inp.dataset.pack ? state.settings.pricing.packs[inp.dataset.pack] : state.settings.pricing.travel[Number(inp.dataset.travel)];
        save();
        toast('Tarif enregistré');
      });
      bodyEl.addEventListener('click', (e) => {
        if (!e.target.closest('#pricingReset')) return;
        if (!confirm('Remettre les tarifs de la grille 2026 ?')) return;
        delete state.settings.pricing;
        save();
        bodyEl.innerHTML = body();
        toast('Grille 2026 rétablie');
      });
    },
  });
}

/* ---------------- Sheets (panneaux) ---------------- */

const sheets = [];

function openSheet({ title = '', left = '', right = '', body = '', full = false, onMount, onClose }) {
  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  const sheet = document.createElement('section');
  sheet.className = `sheet${full ? ' full' : ''}`;
  sheet.setAttribute('role', 'dialog');
  sheet.innerHTML = `
    <div class="sheet-top">
      <div class="grabber"></div>
      <div class="sheet-bar">
        <div style="min-width:76px">${left}</div>
        <h2>${esc(title)}</h2>
        <div style="min-width:76px;text-align:right">${right}</div>
      </div>
    </div>
    <div class="sheet-body">${body}</div>`;
  document.body.append(backdrop, sheet);
  const entry = { sheet, backdrop, onClose };
  sheets.push(entry);

  requestAnimationFrame(() => { backdrop.classList.add('show'); sheet.classList.add('show'); });
  backdrop.addEventListener('click', () => closeSheet(entry));

  // Glisser vers le bas pour fermer
  const top = sheet.querySelector('.sheet-top');
  let startY = null; let dy = 0;
  top.addEventListener('touchstart', (e) => { startY = e.touches[0].clientY; sheet.style.transition = 'none'; }, { passive: true });
  top.addEventListener('touchmove', (e) => {
    if (startY === null) return;
    dy = Math.max(0, e.touches[0].clientY - startY);
    sheet.style.transform = `translateY(${dy}px)`;
  }, { passive: true });
  top.addEventListener('touchend', () => {
    sheet.style.transition = '';
    sheet.style.transform = '';
    if (dy > 110) closeSheet(entry);
    startY = null; dy = 0;
  });

  if (onMount) onMount(sheet, entry);
  return entry;
}

function closeSheet(entry) {
  const i = sheets.indexOf(entry);
  if (i === -1) return;
  sheets.splice(i, 1);
  if (entry.onClose) entry.onClose();
  entry.sheet.classList.remove('show');
  entry.backdrop.classList.remove('show');
  setTimeout(() => { entry.sheet.remove(); entry.backdrop.remove(); }, 340);
}

function closeAllSheets() { sheets.slice().forEach(closeSheet); }

/* ---------- Jour ---------- */

function choicesHTML(k, cal) {
  if (cal === 'wedding') {
    return `<p class="hint stage-hint">Où en êtes-vous avec les mariés ?</p>
    <div class="group stage-list">
      ${WEDDING_STAGES.map((st) => `<button class="row stage-row ${st.status}" data-new-on="${k}" data-ncal="wedding" data-stage="${st.key}">
        <span class="st-ic">${st.icon}</span><span class="st-label">${st.label}</span>${ICON.chevR}</button>`).join('')}
    </div>`;
  }
  return `<div class="choice-grid">
    <button class="choice pending" data-new-on="${k}" data-status="pending" data-ncal="booth">
      <span class="ic">${ICON.clock}</span><b>En attente</b><small>Devis envoyé, réponse attendue</small>
    </button>
    <button class="choice booked" data-new-on="${k}" data-status="booked" data-ncal="booth">
      <span class="ic">${ICON.check}</span><b>Loué</b><small>Réservation confirmée</small>
    </button>
  </div>`;
}

function openDay(k) {
  haptic();
  const all = sortByDate(onDayAll(k));
  const past = k < todayKey();
  const ofCal = (cal) => all.filter((r) => calOf(r) === cal);

  const badge = (cal) => {
    const list = ofCal(cal);
    if (!list.length) return `<span class="badge free">${state.cal === 'all' ? `${CALENDARS[cal].icon} ` : ''}${CALENDARS[cal].free}</span>`;
    const main = list.find((r) => r.status === 'booked') || list[0];
    const label = list.length > 1 ? `${list.length} ${cal === 'wedding' ? 'mariages' : 'réservations'}` : statusLabel(main);
    return `<span class="badge ${main.status}">${state.cal === 'all' ? `${CALENDARS[cal].icon} ` : ''}${esc(label)}</span>`;
  };

  // Réservations d'un calendrier + de quoi en ajouter une (même s'il y a
  // déjà quelque chose dans l'autre calendrier ce jour-là)
  const section = (cal, withTitle) => {
    const list = ofCal(cal);
    const title = withTitle ? `<div class="group-title">${CALENDARS[cal].icon} ${CALENDARS[cal].label}</div>` : '';
    const add = list.length
      ? `<button class="btn secondary" data-new-on="${k}" data-ncal="${cal}">${ICON.plus} ${cal === 'wedding' ? 'Ajouter un autre mariage' : 'Ajouter une autre réservation'}</button>`
      : choicesHTML(k, cal);
    return title + list.map((r) => cardHTML(r, false)).join('') + add;
  };

  let content;
  let badges;
  if (state.cal === 'all') {
    badges = `${badge('booth')}${badge('wedding')}`;
    content = section('booth', true) + section('wedding', true);
  } else {
    const other = state.cal === 'booth' ? 'wedding' : 'booth';
    const others = ofCal(other);
    badges = badge(state.cal);
    content = section(state.cal, false)
      + (others.length ? `<div class="group-title">Aussi ce jour-là · ${CALENDARS[other].icon} ${CALENDARS[other].label}</div>${others.map((r) => cardHTML(r, true)).join('')}` : '');
  }

  const body = `
    <div class="day-hero">
      <div class="dname">${esc(fmt.weekday(k))}</div>
      <div class="dnum">${esc(fmt.dayMonthYear(k))}</div>
      <div class="badges">${badges}</div>
    </div>
    ${content}
    ${past ? '<p class="hint" style="text-align:center">Cette date est passée.</p>' : ''}
  `;
  openSheet({ title: '', right: '<button class="txt-btn r" data-close>OK</button>', body });
}

/* ---------- Détail ---------- */

function detailHTML(r) {
  const wed = isWedding(r);
  const st = STATUS[r.status] || STATUS.pending;
  const name = displayName(r);
  const tel = telHref(r.phone);
  const price = Number(r.price) || 0;
  const deposit = Number(r.deposit) || 0;
  const pct = price ? Math.min(100, Math.round((deposit / price) * 100)) : 0;
  const place = wed ? [r.location, r.venueAddress].filter(Boolean).join(', ') : (r.location || r.address || '');
  const mapsQ = encodeURIComponent(place);
  const company = state.settings.company || '';
  const smsBody = encodeURIComponent(r.status === 'pending'
    ? (wed
      ? `Bonjour ${name}, je reviens vers vous concernant le photobooth pour votre mariage du ${fmt.dayMonthYear(r.start)}. Souhaitez-vous confirmer la réservation ? ${company}`
      : `Bonjour ${name}, je reviens vers vous concernant la location du photobooth pour le ${fmt.dayMonthYear(r.start)}. Souhaitez-vous confirmer la réservation ? ${company}`)
    : `Bonjour ${name}, `);
  const time = [r.timeStart, r.timeEnd].filter(Boolean).join(' – ');
  const cd = endOf(r) >= todayKey() ? countdown(r.start) : '';
  let nextAction = '';
  if (wed) {
    const next = WEDDING_STAGES[WEDDING_STAGES.findIndex((st) => st.key === stageOf(r)) + 1];
    if (next) nextAction = `<button class="btn" data-setstage="${esc(r.id)}|${next.key}" style="margin:0 0 16px">${next.icon} Passer à « ${next.label} »</button>`;
  } else if (r.status === 'pending') {
    nextAction = `<button class="btn" data-confirm="${esc(r.id)}" style="margin:0 0 16px">${ICON.check} Confirmer la location</button>`;
  }

  const rows = (items) => items.filter(([, v]) => v).map(([k, v, cls]) => `<div class="row"><span class="k">${k}</span><span class="v ${cls || ''}">${v}</span></div>`).join('');
  const group = (title, items, emptyLabel, extra = '') => {
    const html = rows(items) + extra;
    if (!html && !emptyLabel) return '';
    return `<div class="group-title">${title}</div><div class="group">${html || `<div class="row"><span class="k">${emptyLabel}</span></div>`}</div>`;
  };
  const link = (scheme, value, shown) => (value ? `<a href="${scheme}:${esc(value)}">${esc(shown)}</a>` : '');

  const head = wed
    ? `<div class="avatar wed">💍</div>
      <h3>${esc(name)}</h3>
      <p>${esc(rangeLabel(r))}</p>
      <div class="badges"><span class="badge ${st.cls}">${esc(statusLabel(r))}</span>${cd ? `<span class="badge count">${cd}</span>` : ''}</div>`
    : `<div class="avatar">${esc(initials(r.clientName))}</div>
      <h3>${esc(name)}</h3>
      <p>${esc(rangeLabel(r))}</p>
      <span class="badge ${st.cls}">${st.label}</span>`;

  let sections;
  if (wed) {
    const todos = r.checklist || {};
    const idx = WEDDING_STAGES.findIndex((st) => st.key === stageOf(r));
    const opts = r.options || [];
    sections = `
      <div class="group-title">Avancement</div>
      <div class="group stage-list">
        ${WEDDING_STAGES.map((st, i) => `<button class="row stage-row ${st.status} ${i < idx ? 'past' : ''} ${i === idx ? 'on' : ''}" data-setstage="${esc(r.id)}|${st.key}">
          <span class="st-ic">${st.icon}</span><span class="st-label">${st.label}</span><span class="radio">${ICON.check}</span></button>`).join('')}
      </div>
      <div class="group-title">À faire</div>
      <div class="group">
        ${WEDDING_TODOS.map(([k, l]) => `<button class="row step ${todos[k] ? 'done' : ''}" data-step="${esc(r.id)}|${k}"><span class="tick">${ICON.check}</span><span>${l}</span></button>`).join('')}
      </div>
      ${group('Mariage', [
    ['Date', esc(rangeLabel(r))],
    ['Horaires', esc(time)],
    ['Lieu', esc(r.location)],
    ['Adresse', esc(r.venueAddress)],
    ['Invités', esc(r.guests)],
  ])}
      ${group('Prestation', [
    ['Forfait', esc(photosLabel(r))],
    ['Formule', esc(r.package)],
    ['Déplacement', esc(travelLabel(r))],
    ['Thème', esc(r.theme)],
    ['Texte photo', esc(r.templateText)],
  ], '', opts.length ? `<div class="chips in-group">${opts.map((o) => `<span class="chip on">${esc(o)}</span>`).join('')}</div>` : '')}
      ${group('Contacts', [
    ['Mariés', esc(name)],
    ['Téléphone', link('tel', tel, r.phone)],
    ['Email', link('mailto', r.email, r.email)],
    ['Adresse', esc(r.address)],
    ['Organisateur', esc(r.planner)],
    ['Tél. orga.', link('tel', telHref(r.plannerPhone), r.plannerPhone)],
  ], 'Aucune coordonnée')}`;
  } else {
    sections = `
      ${group('Prestation', [
    ['Type', esc(r.eventType)],
    ['Date', esc(rangeLabel(r))],
    ['Horaires', esc(time)],
    ['Lieu', esc(r.location)],
    ['Forfait', esc(photosLabel(r))],
    ['Formule', esc(r.package)],
    ['Déplacement', esc(travelLabel(r))],
    ['Invités', esc(r.guests)],
  ], 'Aucun détail')}
      ${group('Client', [
    ['Nom', esc(r.clientName)],
    ['Société', esc(r.company)],
    ['Téléphone', link('tel', tel, r.phone)],
    ['Email', link('mailto', r.email, r.email)],
    ['Adresse', esc(r.address)],
  ], 'Aucune coordonnée')}`;
  }

  return `
    <div class="detail-head">${head}</div>

    <div class="actions">
      <a class="action ${tel ? '' : 'disabled'}" href="tel:${esc(tel)}">${ICON.phone}Appeler</a>
      <a class="action ${tel ? '' : 'disabled'}" href="sms:${esc(tel)}&body=${smsBody}">${ICON.msg}${r.status === 'pending' ? 'Relancer' : 'Message'}</a>
      <a class="action ${r.email ? '' : 'disabled'}" href="mailto:${esc(r.email || '')}">${ICON.mail}Email</a>
      <a class="action ${mapsQ ? '' : 'disabled'}" href="https://maps.apple.com/?q=${mapsQ}" target="_blank" rel="noopener">${ICON.map}Itinéraire</a>
    </div>

    ${nextAction}

    ${sections}

    ${price || deposit ? `
    <div class="group-title">Paiement</div>
    <div class="group">
      ${rows([
    ['Prix total', price ? fmt.money(price) : '', 'strong'],
    ['Acompte versé', deposit ? fmt.money(deposit) : ''],
    ['Reste à payer', price ? fmt.money(Math.max(0, price - deposit)) : '', 'strong'],
  ])}
      ${price ? `<div class="progress"><i style="width:${pct}%"></i></div>` : ''}
    </div>` : ''}

    ${r.notes ? `<div class="group-title">Notes</div><div class="group"><div class="notes">${esc(r.notes)}</div></div>` : ''}

    ${endOf(r) >= todayKey() ? `<button class="btn secondary" data-jourj="${esc(r.id)}">${ICON.van} Fiche Jour J (préparation)</button>` : ''}
    <button class="btn secondary" data-contract="${esc(r.id)}">${ICON.doc} Copier pour le contrat (Mac)</button>
    <button class="btn secondary" data-ics="${esc(r.id)}">${ICON.cal} Ajouter à mon calendrier</button>
    <button class="btn danger" data-delete="${esc(r.id)}">${ICON.trash} Supprimer (remettre libre)</button>
  `;
}

function openDetail(id) {
  const r = byId(id);
  if (!r) return;
  openSheet({
    title: '',
    left: '<button class="txt-btn" data-close>Fermer</button>',
    right: `<button class="txt-btn r" data-edit="${esc(r.id)}">Modifier</button>`,
    body: detailHTML(r),
    full: true,
  });
}

/* ---------- Fiche Jour J ---------- */

// Tout ce qu'il faut le jour de la prestation, sur un seul écran
function jourJHTML(r) {
  const wed = isWedding(r);
  const name = displayName(r);
  const tel = telHref(r.phone);
  const place = wed ? [r.location, r.venueAddress].filter(Boolean).join(', ') : (r.location || r.address || '');
  const time = [r.timeStart, r.timeEnd].filter(Boolean).join(' – ');
  const price = Number(r.price) || 0;
  const due = Math.max(0, price - (Number(r.deposit) || 0));
  const cd = countdown(r.start) || 'En cours';
  const g = gearProgress(r);
  const rows = (items) => items.filter(([, v]) => v).map(([k, v, cls]) => `<div class="row"><span class="k">${k}</span><span class="v ${cls || ''}">${v}</span></div>`).join('');
  const link = (scheme, value, shown) => (value ? `<a href="${scheme}:${esc(value)}">${esc(shown)}</a>` : '');
  const opts = r.options || [];
  const sur = rows([
    ['Horaires', esc(time)],
    ['Lieu', esc(r.location)],
    ['Adresse', esc(wed ? r.venueAddress : (r.location ? '' : r.address))],
    ['Invités', esc(r.guests)],
    ['Contact', link('tel', tel, r.phone)],
    ['Organisateur', esc(r.planner)],
    ['Tél. orga.', link('tel', telHref(r.plannerPhone), r.plannerPhone)],
  ]);
  const presta = rows([
    ['Forfait', esc(photosLabel(r))],
    ['Formule', esc(r.package)],
    ['Type', wed ? '' : esc(r.eventType)],
    ['Texte photo', esc(r.templateText)],
    ['Thème', esc(r.theme)],
  ]);
  return `
    <div class="jj-hero ${r.status}">
      <div class="jj-when">${ICON.van}${esc(cd)}${time ? ` · ${esc(time)}` : ''}</div>
      <h3>${CALENDARS[calOf(r)].icon} ${esc(name)}</h3>
      <p>${esc(rangeLabel(r))}</p>
      ${r.status === 'pending' ? `<span class="badge pending">${esc(statusLabel(r))}</span>` : ''}
    </div>

    <div class="actions">
      <a class="action ${place ? '' : 'disabled'}" href="https://maps.apple.com/?q=${encodeURIComponent(place)}" target="_blank" rel="noopener">${ICON.map}Y aller</a>
      <a class="action ${tel ? '' : 'disabled'}" href="tel:${esc(tel)}">${ICON.phone}Appeler</a>
      <a class="action ${tel ? '' : 'disabled'}" href="sms:${esc(tel)}">${ICON.msg}Message</a>
      <a class="action ${r.email ? '' : 'disabled'}" href="mailto:${esc(r.email || '')}">${ICON.mail}Email</a>
    </div>

    ${price ? `<div class="jj-due ${due ? '' : 'paid'}"><span>${due ? 'À encaisser' : 'Tout est réglé'}</span><b>${due ? fmt.money(due) : '✓'}</b>${due && r.deposit ? `<small>Acompte de ${fmt.money(r.deposit)} déjà reçu sur ${fmt.money(price)}</small>` : ''}</div>` : ''}

    <div class="group-title">Sur place</div>
    <div class="group">${sur || '<div class="row"><span class="k">Aucun détail</span></div>'}</div>

    ${presta || opts.length ? `<div class="group-title">Prestation</div><div class="group">${presta}${opts.length ? `<div class="chips in-group">${opts.map((o) => `<span class="chip on">${esc(o)}</span>`).join('')}</div>` : ''}</div>` : ''}

    <div class="group-title">Matériel · ${g.done}/${g.total}</div>
    <div class="group">
      <div class="progress top"><i style="width:${Math.round((g.done / g.total) * 100)}%"></i></div>
      ${gearFor(r).map(([k, l]) => `<button class="row step acc ${(r.gear || {})[k] ? 'done' : ''}" data-gear="${esc(r.id)}|${k}"><span class="tick">${ICON.check}</span><span>${esc(l)}</span></button>`).join('')}
    </div>
    ${g.done === g.total ? '<p class="hint" style="text-align:center">✅ Tout est chargé. Bonne prestation !</p>' : ''}

    ${r.notes ? `<div class="group-title">Notes</div><div class="group"><div class="notes">${esc(r.notes)}</div></div>` : ''}

    <button class="btn secondary" data-open="${esc(r.id)}">${ICON.doc} Fiche complète</button>
  `;
}

function openJourJ(id) {
  const r = byId(id);
  if (!r) return;
  haptic();
  openSheet({
    title: 'Jour J',
    right: '<button class="txt-btn r" data-close>OK</button>',
    body: jourJHTML(r),
    full: true,
  });
}

function toggleGear(btn, value) {
  const [id, key] = value.split('|');
  const r = byId(id);
  if (!r || !GEAR_ITEMS.some(([k]) => k === key)) return;
  r.gear = { ...(r.gear || {}), [key]: !(r.gear || {})[key] };
  if (!r.gear[key]) delete r.gear[key];
  r.updatedAt = new Date().toISOString();
  save();
  haptic();
  const body = btn.closest('.sheet-body');
  const scroll = body.scrollTop;
  body.innerHTML = jourJHTML(r);
  body.scrollTop = scroll;
  if (state.tab === 'calendar') render(); // compteur 🧰 de la carte
}

// Coche / décoche une étape du suivi d'un mariage directement depuis la fiche
function toggleStep(btn, value) {
  const [id, key] = value.split('|');
  const r = byId(id);
  if (!r) return;
  r.checklist = { ...(r.checklist || {}), [key]: !(r.checklist || {})[key] };
  r.updatedAt = new Date().toISOString();
  save();
  haptic();
  const body = btn.closest('.sheet-body');
  const scroll = body.scrollTop;
  body.innerHTML = detailHTML(r);
  body.scrollTop = scroll;
}

// Change l'étape d'un mariage depuis sa fiche
function setStage(btn, value) {
  const [id, key] = value.split('|');
  const r = byId(id);
  const st = WEDDING_STAGES.find((x) => x.key === key);
  if (!r || !st || r.stage === key) return;
  r.stage = key;
  r.status = st.status;
  r.updatedAt = new Date().toISOString();
  save();
  haptic();
  const body = btn.closest('.sheet-body');
  const scroll = body.scrollTop;
  body.innerHTML = detailHTML(r);
  body.scrollTop = scroll;
  render(); // la couleur du jour peut changer
  toast(`${st.icon} ${st.label}`);
}

/* ---------- Formulaire ---------- */

function formHTML(r, allClients, existing) {
  const field = (label, name, attrs = '') => `<div class="field"><label for="f-${name}">${label}</label><input id="f-${name}" name="${name}" value="${esc(r[name] || '')}" ${attrs}></div>`;
  const wed = isWedding(r);

  const top = `
    <div class="group-title" style="margin-top:6px">Calendrier</div>
    <div class="cal-pick" id="calPick">
      <button type="button" data-v="booth" class="${wed ? '' : 'on'}">📸 Photobooth</button>
      <button type="button" data-v="wedding" class="${wed ? 'on' : ''}">💍 Mariage</button>
    </div>

    ${wed ? `
    <div class="group-title">Étape</div>
    <div class="group stage-list" id="stagePick">
      ${WEDDING_STAGES.map((st) => `<button type="button" class="row stage-row ${st.status} ${stageOf(r) === st.key ? 'on' : ''}" data-v="${st.key}">
        <span class="st-ic">${st.icon}</span><span class="st-label">${st.label}</span><span class="radio">${ICON.check}</span></button>`).join('')}
    </div>` : `
    <div class="group-title">Statut</div>
    <div class="status-pick" id="statusPick">
      <button type="button" data-v="pending" class="${r.status === 'pending' ? 'on' : ''}">En attente</button>
      <button type="button" data-v="booked" class="${r.status === 'booked' ? 'on' : ''}">Loué</button>
    </div>`}

    <div class="group-title">${wed ? 'Date du mariage' : 'Date'}</div>
    <div class="group">
      ${field('Date', 'start', 'type="date" required')}
      ${field('Fin (option.)', 'end', 'type="date"')}
      ${field('Début', 'timeStart', 'type="time"')}
      ${field('Fin', 'timeEnd', 'type="time"')}
    </div>
    <div id="overlapWarn"></div>`;

  const middle = wed ? `
    <div class="group-title">Les mariés</div>
    <div class="group">
      ${field('Marié(e) 1', 'partner1', 'placeholder="Prénom Nom" autocapitalize="words"')}
      ${field('Marié(e) 2', 'partner2', 'placeholder="Prénom Nom" autocapitalize="words"')}
      ${field('Téléphone', 'phone', 'type="tel" inputmode="tel" placeholder="06 12 34 56 78"')}
      ${field('Email', 'email', 'type="email" inputmode="email" autocapitalize="off" placeholder="maries@mail.com"')}
      ${field('Adresse', 'address', 'placeholder="Adresse de facturation"')}
    </div>

    <div class="group-title">Réception</div>
    <div class="group">
      ${field('Lieu', 'location', 'placeholder="Domaine, château, salle…"')}
      ${field('Adresse', 'venueAddress', 'placeholder="Adresse du lieu"')}
      ${field('Invités', 'guests', 'type="number" inputmode="numeric" placeholder="0"')}
      ${field('Organisateur', 'planner', 'placeholder="Wedding planner, traiteur…"')}
      ${field('Tél. orga.', 'plannerPhone', 'type="tel" inputmode="tel" placeholder="06…"')}
    </div>

    <div class="group-title">Prestation</div>
    <div class="group">
      ${field('Formule', 'package', 'placeholder="Ex : Formule Mariage"')}
      ${field('Thème', 'theme', 'placeholder="Couleurs, ambiance…"')}
      ${field('Texte photo', 'templateText', 'placeholder="Léa &amp; Thomas · 12.06.2027"')}
    </div>
    <div class="group-title">Options</div>
    <div class="chips" id="optChips">
      ${WEDDING_OPTIONS.map((o) => `<button type="button" class="chip ${(r.options || []).includes(o) ? 'on' : ''}" data-opt="${esc(o)}">${esc(o)}</button>`).join('')}
    </div>` : `
    <div class="group-title">Client</div>
    <div class="group">
      ${field('Nom', 'clientName', 'placeholder="Prénom Nom" list="clientList" autocapitalize="words"')}
      ${field('Société', 'company', 'placeholder="Facultatif"')}
      ${field('Téléphone', 'phone', 'type="tel" inputmode="tel" placeholder="06 12 34 56 78"')}
      ${field('Email', 'email', 'type="email" inputmode="email" autocapitalize="off" placeholder="client@mail.com"')}
      ${field('Adresse', 'address', 'placeholder="Adresse de facturation"')}
    </div>
    <datalist id="clientList">${allClients.map((c) => `<option value="${esc(c.name)}"></option>`).join('')}</datalist>

    <div class="group-title">Événement</div>
    <div class="group">
      <div class="field"><label for="f-eventType">Type</label>
        <select id="f-eventType" name="eventType">
          <option value="">Choisir…</option>
          ${EVENT_TYPES.map((t) => `<option ${r.eventType === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}
        </select>
      </div>
      ${field('Lieu', 'location', 'placeholder="Salle, ville…"')}
      ${field('Formule', 'package', 'placeholder="Ex : Formule Premium"')}
      ${field('Invités', 'guests', 'type="number" inputmode="numeric" placeholder="0"')}
    </div>`;

  const packs = pricing().packs;
  const tarif = `
    <div class="group-title">Tarif</div>
    <div class="group">
      <div class="field"><label for="f-photos">Forfait</label>
        <select id="f-photos" name="photos">
          <option value="">Choisir…</option>
          ${PACK_SIZES.map((n) => `<option value="${n}" ${String(r.photos) === String(n) ? 'selected' : ''}>${n} photos · ${fmt.money(packs[n])}</option>`).join('')}
          <option value="devis" ${r.photos === 'devis' ? 'selected' : ''}>700 photos et + · sur devis</option>
        </select>
      </div>
      ${field('Distance km', 'km', 'type="number" inputmode="decimal" min="0" max="9999" step="any" placeholder="Trajet aller (0–20 km offerts)"')}
      <div class="quote" id="quoteLine"></div>
      ${field('Prix total €', 'price', 'type="number" inputmode="decimal" step="0.01" placeholder="0"')}
      ${field('Acompte €', 'deposit', 'type="number" inputmode="decimal" step="0.01" placeholder="0"')}
    </div>`;

  const steps = wed ? `
    <div class="group-title">À faire</div>
    <div class="group" id="stepList">
      ${WEDDING_TODOS.map(([k, l]) => `<button type="button" class="row step ${(r.checklist || {})[k] ? 'done' : ''}" data-fstep="${k}"><span class="tick">${ICON.check}</span><span>${l}</span></button>`).join('')}
    </div>` : '';

  return `
    <form id="resForm" autocomplete="off">
      ${top}
      ${middle}
      ${tarif}
      ${steps}
      <div class="group-title">Notes</div>
      <div class="group">
        <div class="field area full"><textarea name="notes" placeholder="${wed ? 'Déroulé de la soirée, contraintes du lieu, demandes des mariés…' : 'Options, fond, livraison, contraintes…'}">${esc(r.notes || '')}</textarea></div>
      </div>

      <button class="btn" type="submit">${ICON.check} Enregistrer</button>
      ${existing ? `<button class="btn danger" type="button" data-delete="${esc(r.id)}">${ICON.trash} Supprimer</button>` : ''}
    </form>`;
}

function openForm({ id, date, status, stage, cal, prefill } = {}) {
  const existing = id ? byId(id) : null;
  const draft = existing
    ? { ...existing, options: [...(existing.options || [])], checklist: { ...(existing.checklist || {}) } }
    : {
      id: uid(), status: status || 'pending', start: date || todayKey(), end: '',
      cal: cal || (state.cal === 'wedding' ? 'wedding' : 'booth'), stage, options: [], checklist: {}, ...prefill,
    };
  draft.cal = calOf(draft);
  normalize(draft);
  const allClients = clients();
  const titleOf = () => (existing ? 'Modifier' : CALENDARS[draft.cal].newTitle);

  openSheet({
    title: titleOf(),
    left: '<button class="txt-btn" data-close>Annuler</button>',
    right: '<button class="txt-btn r" data-submit>OK</button>',
    body: formHTML(draft, allClients, existing),
    full: true,
    onMount(sheet) {
      const formEl = () => sheet.querySelector('#resForm');
      // Reprend les champs texte saisis (options et suivi sont déjà dans draft)
      const collect = () => Object.assign(draft, Object.fromEntries(new FormData(formEl()).entries()));

      const mount = () => {
        sheet.querySelector('.sheet-body').innerHTML = formHTML(draft, allClients, existing);
        sheet.querySelector('.sheet-bar h2').textContent = titleOf();
        bind();
      };

      const submit = (e) => {
        if (e) e.preventDefault();
        const form = formEl();
        collect();
        if (!draft.start) { toast('Choisissez une date'); return; }
        if (isWedding(draft)) {
          normalize(draft);
          draft.partner1 = (draft.partner1 || '').trim();
          draft.partner2 = (draft.partner2 || '').trim();
          if (!draft.partner1 && !draft.partner2) { toast('Indiquez le nom des mariés'); form.elements.partner1.focus(); return; }
          draft.clientName = coupleName(draft);
        } else {
          draft.clientName = (draft.clientName || '').trim();
          if (!draft.clientName) { toast('Indiquez le nom du client'); form.elements.clientName.focus(); return; }
        }
        if (draft.end && draft.end < draft.start) { toast('La date de fin est avant le début'); return; }
        if (draft.end === draft.start) draft.end = '';
        const now = new Date().toISOString();
        const rec = { ...draft, updatedAt: now, createdAt: draft.createdAt || now };
        const clash = overlaps(rec);
        if (clash.length && !confirm(`Cette date est déjà occupée dans ${CALENDARS[calOf(rec)].icon} ${CALENDARS[calOf(rec)].label} : ${clash.map((o) => displayName(o)).join(', ')}.\nEnregistrer quand même ?`)) return;
        const i = state.reservations.findIndex((x) => x.id === rec.id);
        if (i >= 0) state.reservations[i] = rec; else state.reservations.push(rec);
        if (!inView(rec)) { state.cal = 'all'; state.settings.cal = 'all'; } // sinon elle disparaîtrait de l'écran
        save();
        haptic();
        closeAllSheets();
        state.month = startOfMonth(parseKey(rec.start));
        render();
        const booked = rec.status === 'booked';
        toast(existing ? 'Réservation modifiée'
          : isWedding(rec) ? `${stageInfo(rec).icon} ${stageInfo(rec).label}`
            : (booked ? 'Date réservée ✓' : 'Mise en attente ✓'));
      };

      function bind() {
        const form = formEl();

        sheet.querySelector('#calPick').addEventListener('click', (e) => {
          const b = e.target.closest('button');
          if (!b || b.dataset.v === draft.cal) return;
          collect();
          if (b.dataset.v === 'wedding' && !draft.partner1 && !draft.partner2 && draft.clientName) draft.partner1 = draft.clientName;
          if (b.dataset.v === 'booth' && coupleName(draft)) draft.clientName = coupleName(draft);
          draft.cal = b.dataset.v;
          if (draft.cal === 'wedding') draft.stage = draft.status === 'booked' ? 'validated' : 'request';
          normalize(draft);
          haptic();
          mount();
        });

        const statusPick = sheet.querySelector('#statusPick');
        if (statusPick) {
          statusPick.addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            draft.status = b.dataset.v; haptic();
            statusPick.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
          });
        }

        const stagePick = sheet.querySelector('#stagePick');
        if (stagePick) {
          stagePick.addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            draft.stage = b.dataset.v;
            normalize(draft);
            haptic();
            stagePick.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
          });
        }

        const chips = sheet.querySelector('#optChips');
        if (chips) {
          chips.addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const o = b.dataset.opt;
            draft.options = draft.options.includes(o) ? draft.options.filter((x) => x !== o) : [...draft.options, o];
            b.classList.toggle('on', draft.options.includes(o));
            haptic();
          });
        }

        const stepList = sheet.querySelector('#stepList');
        if (stepList) {
          stepList.addEventListener('click', (e) => {
            const b = e.target.closest('button'); if (!b) return;
            const k = b.dataset.fstep;
            draft.checklist[k] = !draft.checklist[k];
            b.classList.toggle('done', draft.checklist[k]);
            haptic();
          });
        }

        const checkOverlap = () => {
          const s = form.elements.start.value; const en = form.elements.end.value;
          const warn = sheet.querySelector('#overlapWarn');
          if (!s) { warn.innerHTML = ''; return; }
          const others = overlaps({ id: draft.id, cal: draft.cal, start: s, end: en && en >= s ? en : '' });
          warn.innerHTML = others.length
            ? `<div class="warn">⚠️ Date déjà prise : ${others.map((o) => `${esc(displayName(o))} (${esc(statusLabel(o).toLowerCase())})`).join(', ')}</div>`
            : '';
        };
        form.elements.start.addEventListener('change', checkOverlap);
        form.elements.end.addEventListener('change', checkOverlap);
        checkOverlap();

        // Prix calculé avec la grille tarifaire. Il se met à jour tout seul
        // tant qu'il n'a pas été modifié à la main.
        const qLine = sheet.querySelector('#quoteLine');
        const priceEl = form.elements.price;
        const auto = quote(draft);
        let lastAuto = auto.total !== null && auto.total !== undefined && Number(draft.price) === auto.total ? auto.total : null;
        const refreshQuote = (apply) => {
          const photos = form.elements.photos.value;
          const q = quote({ photos, km: form.elements.km.value });
          if (q.none) { qLine.innerHTML = ''; return; }
          if (q.total !== null && (apply || priceEl.value === '' || Number(priceEl.value) === lastAuto)) {
            priceEl.value = q.total;
            lastAuto = q.total;
          }
          const pkg = form.elements.package;
          const label = photosLabel({ photos });
          if (pkg && label && (!pkg.value.trim() || /^\d+ photos( et \+)?$/.test(pkg.value.trim()))) pkg.value = label;
          const travel = q.travel === null ? 'déplacement sur devis' : q.travel ? `déplacement ${fmt.money(q.travel)}` : 'déplacement offert';
          const applied = q.total !== null && Number(priceEl.value) === q.total;
          qLine.innerHTML = q.total === null
            ? `<span>📋 ${esc(q.notes.join(' · '))}</span>`
            : `<span>Grille : ${fmt.money(q.pack)} + ${travel} = <b>${fmt.money(q.total)}</b></span>${applied ? '<em>✓ appliqué</em>' : '<button type="button" class="mini-btn" data-apply>Appliquer</button>'}`;
        };
        form.elements.photos.addEventListener('change', () => refreshQuote(false));
        form.elements.km.addEventListener('input', () => refreshQuote(false));
        priceEl.addEventListener('input', () => refreshQuote(false));
        qLine.addEventListener('click', (e) => { if (e.target.closest('[data-apply]')) { refreshQuote(true); haptic(); } });
        refreshQuote(false);

        // Remplissage automatique des coordonnées d'un client existant
        if (form.elements.clientName) {
          form.elements.clientName.addEventListener('change', () => {
            const c = allClients.find((x) => x.key === form.elements.clientName.value.trim().toLowerCase());
            if (!c) return;
            ['phone', 'email', 'address', 'company'].forEach((f) => { if (!form.elements[f].value && c[f]) form.elements[f].value = c[f]; });
          });
        }

        form.addEventListener('submit', submit);
      }

      bind();
      sheet.querySelector('[data-submit]').addEventListener('click', submit);
    },
  });
}

/* ---------------- Actions ---------------- */

function deleteReservation(id) {
  const r = byId(id);
  if (!r) return;
  if (!confirm(`Supprimer la réservation de ${displayName(r)} ?\nLa date redeviendra libre.`)) return;
  state.reservations = state.reservations.filter((x) => x.id !== id);
  save();
  closeAllSheets();
  render();
  toast('Réservation supprimée');
}

function confirmReservation(id) {
  const r = byId(id);
  if (!r) return;
  r.status = 'booked';
  r.updatedAt = new Date().toISOString();
  save();
  haptic();
  closeAllSheets();
  render();
  toast('Location confirmée ✓');
}

// Résout true si le fichier a été partagé / téléchargé, false si annulé
async function shareOrDownload(filename, content, type) {
  const blob = new Blob([content], { type });
  try {
    const file = new File([blob], filename, { type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return true;
    }
  } catch (e) {
    if (e && e.name === 'AbortError') return false;
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
  return true;
}

// Fichier prêt, partagé par un nouveau toucher (iOS l'exige après un calcul
// ou après la saisie du code).
function offerFile({ title, icon = '📄', text, filename, content, type, onDone }) {
  openSheet({
    title,
    right: '<button class="txt-btn r" data-close>OK</button>',
    body: `<div class="day-hero"><div class="dnum">${icon}</div><p class="hint">${text}</p></div>
      <button class="btn" id="shareFile">${ICON.upload} Enregistrer / partager le fichier</button>`,
    onMount(sheet, entry) {
      sheet.querySelector('#shareFile').addEventListener('click', async () => {
        if (await shareOrDownload(filename, content, type)) {
          if (onDone) onDone();
          closeSheet(entry);
        }
      });
    },
  });
}

// Export de données en clair : code ou Face ID redemandé si l'appli est protégée
async function guardedExport({ title, icon, text, filename, build, type }) {
  if (!hasVault()) { shareOrDownload(filename, build(), type); return; }
  if (!(await reauth(title))) return;
  offerFile({ title, icon, text, filename, content: build(), type });
}

function icsEscape(s) { return String(s || '').replace(/\r/g, '').replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, (c) => `\\${c}`); }

function icsEvent(r, stamp) {
  const wed = isWedding(r);
  const d = (k) => k.replace(/-/g, '');
  let dtStart; let dtEnd;
  if (r.timeStart && (!r.end || r.end === r.start)) {
    const endTime = r.timeEnd || r.timeStart;
    const endDay = r.timeEnd && r.timeEnd < r.timeStart ? addDays(r.start, 1) : r.start;
    dtStart = `DTSTART:${d(r.start)}T${r.timeStart.replace(':', '')}00`;
    dtEnd = `DTEND:${d(endDay)}T${endTime.replace(':', '')}00`;
  } else {
    dtStart = `DTSTART;VALUE=DATE:${d(r.start)}`;
    dtEnd = `DTEND;VALUE=DATE:${d(addDays(endOf(r), 1))}`;
  }
  const pendingTag = r.status === 'pending' ? '(En attente) ' : '';
  const summary = wed
    ? `💍 Mariage ${coupleName(r)} – Photobooth (${stageInfo(r).label})`
    : `📸 ${pendingTag}Photobooth – ${r.clientName || ''}${r.eventType ? ` (${r.eventType})` : ''}`;
  const location = wed ? [r.location, r.venueAddress].filter(Boolean).join(', ') : r.location;
  const desc = [
    `Statut : ${statusLabel(r)}`,
    r.phone && `Tél : ${r.phone}`,
    r.email && `Email : ${r.email}`,
    wed && r.planner && `Organisateur : ${r.planner}${r.plannerPhone ? ` (${r.plannerPhone})` : ''}`,
    r.guests && `Invités : ${r.guests}`,
    r.photos && `Forfait : ${photosLabel(r)}`,
    r.package && `Formule : ${r.package}`,
    wed && (r.options || []).length && `Options : ${r.options.join(', ')}`,
    wed && r.templateText && `Texte photo : ${r.templateText}`,
    r.price && `Prix : ${fmt.money(r.price)}`,
    r.notes,
  ].filter(Boolean).join('\n');
  return [
    'BEGIN:VEVENT', `UID:${r.id}@boothplanner`, `DTSTAMP:${stamp}`, dtStart, dtEnd,
    `SUMMARY:${icsEscape(summary)}`,
    location ? `LOCATION:${icsEscape(location)}` : '',
    `DESCRIPTION:${icsEscape(desc)}`,
    'END:VEVENT',
  ].filter(Boolean);
}

function icsDoc(list) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Booth Planner//FR', 'CALSCALE:GREGORIAN',
    'X-WR-CALNAME:Booth Planner', ...list.flatMap((r) => icsEvent(r, stamp)), 'END:VCALENDAR'].join('\r\n');
}

function exportIcs(id) {
  const r = byId(id);
  if (!r) return;
  shareOrDownload(`${isWedding(r) ? 'mariage' : 'photobooth'}-${r.start}.ics`, icsDoc([r]), 'text/calendar');
}

// Tout le planning en un seul fichier .ics (l'iPhone propose « Tout ajouter »)
async function openIcsExport() {
  if (hasVault() && !(await reauth('Envoyer au calendrier'))) return;
  const opt = { cal: state.cal, pending: true, past: false };
  const pick = () => sortByDate(state.reservations.filter((r) => (opt.cal === 'all' || calOf(r) === opt.cal)
    && (opt.pending || r.status === 'booked') && (opt.past || endOf(r) >= todayKey())));
  const body = () => {
    const n = pick().length;
    return `
      <div class="day-hero"><div class="dnum">🗓️</div>
        <p class="hint">Crée un fichier avec toutes vos dates. Ouvrez-le : l'iPhone propose de <b>tout ajouter</b> à l'app Calendrier.</p></div>
      <div class="segmented" id="icsCal">
        ${[['all', 'Tous'], ['booth', '📸 Photobooth'], ['wedding', '💍 Mariages']].map(([v, l]) => `<button data-v="${v}" class="${opt.cal === v ? 'on' : ''}">${l}</button>`).join('')}
      </div>
      <div class="group">
        <button class="row step acc ${opt.pending ? 'done' : ''}" data-opt="pending"><span class="tick">${ICON.check}</span><span>Inclure les demandes en attente</span></button>
        <button class="row step acc ${opt.past ? 'done' : ''}" data-opt="past"><span class="tick">${ICON.check}</span><span>Inclure les dates passées</span></button>
      </div>
      <button class="btn" id="icsGo" ${n ? '' : 'disabled'}>${ICON.cal} Créer le fichier (${n} date${n > 1 ? 's' : ''})</button>
      <p class="hint">Astuce : avant de réimporter plus tard, supprimez les anciens événements « Booth Planner » du Calendrier pour éviter les doublons.</p>`;
  };
  openSheet({
    title: 'Calendrier de l\'iPhone',
    right: '<button class="txt-btn r" data-close>OK</button>',
    body: body(),
    onMount(sheet, entry) {
      const el = sheet.querySelector('.sheet-body');
      el.addEventListener('click', async (e) => {
        const seg = e.target.closest('#icsCal button');
        const o = e.target.closest('[data-opt]');
        if (seg) opt.cal = seg.dataset.v;
        else if (o) opt[o.dataset.opt] = !opt[o.dataset.opt];
        else if (e.target.closest('#icsGo')) {
          const list = pick();
          if (list.length && await shareOrDownload(`booth-planner-planning-${todayKey()}.ics`, icsDoc(list), 'text/calendar')) closeSheet(entry);
          return;
        } else return;
        haptic();
        el.innerHTML = body();
      });
    },
  });
}

// Copie la réservation dans le presse-papiers : grâce au presse-papiers
// universel d'Apple, un ⌘V dans l'app « Contrat photobooth » du Mac
// remplit le contrat (client, date, horaires, lieu, formule, prix, acompte).
function copyForContract(id) {
  const r = byId(id);
  if (!r) return;
  const text = JSON.stringify({ app: 'booth-planner', kind: 'contrat', version: 2, reservations: [r] });
  const done = () => { haptic(); toast('📋 Copié ! Sur le Mac : ⌘V dans l\'app Contrat photobooth', 4000); };
  const fallback = () => {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    ta.remove();
    if (ok) done(); else toast('⚠️ Copie impossible');
  };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
  else fallback();
}

// Demande un mot de passe dans un panneau. Résout avec le mot de passe
// accepté par `validate`, ou null si annulé.
function askPassword({ title, intro, create = false, validate }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    openSheet({
      title,
      left: '<button class="txt-btn" data-close>Annuler</button>',
      body: `
        <form id="pwForm" class="pw-form" autocomplete="on">
          <div class="day-hero"><div class="dnum">🔐</div><p class="hint">${intro}</p></div>
          <input class="sr-only" type="text" name="username" autocomplete="username" value="Sauvegarde Booth Planner" readonly tabindex="-1" aria-hidden="true">
          <div class="group">
            <div class="field"><label for="pw1">Mot de passe</label><input id="pw1" name="pw" type="password" autocomplete="${create ? 'new-password' : 'current-password'}" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="200" required></div>
            ${create ? '<div class="field"><label for="pw2">Confirmer</label><input id="pw2" name="pw2" type="password" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="200" required></div>' : ''}
          </div>
          <p class="lock-err pw-err" role="status" aria-live="assertive"></p>
          <button class="btn" type="submit">${ICON.check} Continuer</button>
          ${create ? '<p class="hint">10 caractères minimum. L\'iPhone peut en proposer un et le garder dans <b>Mots de passe</b>. Sans lui, la sauvegarde est illisible : gardez-le précieusement.</p>' : ''}
        </form>`,
      onClose: () => finish(null),
      onMount(sheet, entry) {
        const form = sheet.querySelector('#pwForm');
        const err = sheet.querySelector('.pw-err');
        setTimeout(() => form.elements.pw.focus(), 350);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const pw = form.elements.pw.value;
          if (create) {
            const weak = weakPassword(pw);
            if (weak) { err.textContent = weak; return; }
            if (pw !== form.elements.pw2.value) { err.textContent = 'Les deux mots de passe ne correspondent pas'; return; }
          }
          err.textContent = 'Vérification…';
          let msg = null;
          try { msg = validate ? await validate(pw) : null; } catch (x) { msg = 'Erreur, réessayez'; }
          if (msg) { err.textContent = msg; haptic(); return; }
          finish(pw);
          closeSheet(entry);
        });
      },
    });
  });
}

async function sealWithPassword(password, obj) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await deriveKey(password, salt, KDF_ITERATIONS);
  return { v: 1, kdf: 'PBKDF2-SHA256', iter: KDF_ITERATIONS, salt: toB64(salt), ...(await sealData(key, obj, BACKUP_AAD)) };
}

// Sauvegarde toujours chiffrée, avec un mot de passe propre aux sauvegardes
async function exportBackup() {
  if (!cryptoOK()) { toast('Sauvegarde chiffrée indisponible sur cette page'); return; }
  const pw = await askPassword({
    title: 'Sauvegarde',
    intro: 'Choisissez un mot de passe pour chiffrer la sauvegarde. Il vous sera demandé pour la restaurer, sur cet iPhone ou un autre.',
    create: true,
  });
  if (!pw) return;
  let content;
  try {
    const box = await sealWithPassword(pw, { reservations: state.reservations, settings: state.settings });
    content = JSON.stringify({ app: 'booth-planner', version: 4, encrypted: true, exportedAt: new Date().toISOString(), box });
  } catch (e) {
    toast('⚠️ Échec de la sauvegarde');
    return;
  }
  offerFile({
    title: 'Sauvegarde chiffrée',
    icon: '💾',
    text: 'Fichier chiffré (AES-256) avec votre mot de passe. Gardez-le dans Fichiers ou iCloud Drive.',
    filename: `booth-planner-sauvegarde-${todayKey()}.json`,
    content,
    type: 'application/json',
    onDone: () => {
      state.settings.lastBackup = new Date().toISOString();
      save();
      render();
      toast('💾 Sauvegarde enregistrée');
    },
  });
}

function exportCsv() {
  guardedExport({
    title: 'Exporter en tableau',
    icon: '📊',
    text: 'Tableau de toutes vos réservations, à ouvrir dans Numbers ou Excel. Attention : ce fichier n\'est pas chiffré.',
    filename: `reservations-${todayKey()}.csv`,
    build: buildCsv,
    type: 'text/csv',
  });
}

function buildCsv() {
  const cols = [
    ['cal', 'Calendrier'], ['start', 'Date début'], ['end', 'Date fin'], ['status', 'Statut'], ['clientName', 'Client'],
    ['partner1', 'Marié(e) 1'], ['partner2', 'Marié(e) 2'], ['company', 'Société'],
    ['phone', 'Téléphone'], ['email', 'Email'], ['address', 'Adresse'], ['eventType', 'Type'], ['location', 'Lieu'],
    ['venueAddress', 'Adresse du lieu'], ['timeStart', 'Heure début'], ['timeEnd', 'Heure fin'], ['package', 'Formule'],
    ['options', 'Options'], ['theme', 'Thème'], ['templateText', 'Texte photo'], ['guests', 'Invités'],
    ['planner', 'Organisateur'], ['plannerPhone', 'Tél. organisateur'], ['checklist', 'À faire (fait)'],
    ['price', 'Prix'], ['deposit', 'Acompte'], ['notes', 'Notes'],
  ];
  const value = (r, k) => {
    if (k === 'cal') return CALENDARS[calOf(r)].label;
    if (k === 'status') return statusLabel(r);
    if (k === 'options') return (r.options || []).join(', ');
    if (k === 'checklist') return isWedding(r) ? WEDDING_TODOS.filter(([s]) => (r.checklist || {})[s]).map(([, l]) => l).join(', ') : '';
    return r[k];
  };
  // Une cellule qui commence par = + - @ serait exécutée comme une formule
  // par Excel / Numbers : on la neutralise (injection CSV).
  const cell = (v) => {
    let txt = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(txt)) txt = `'${txt}`;
    return `"${txt.replace(/"/g, '""')}"`;
  };
  const lines = [cols.map(([, l]) => cell(l)).join(';')];
  sortByDate(state.reservations).forEach((r) => {
    lines.push(cols.map(([k]) => cell(value(r, k))).join(';'));
  });
  return '\uFEFF' + lines.join('\r\n');
}

function importBackup(e) {
  const file = e.target.files && e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) { toast('Fichier trop volumineux'); return; }
  const reader = new FileReader();
  reader.onload = async () => {
    let data;
    try { data = JSON.parse(reader.result); } catch (err) { toast('Fichier de sauvegarde invalide'); return; }
    if (data && data.encrypted) {
      if (!cryptoOK()) { toast('Sauvegarde chiffrée illisible ici'); return; }
      let payload = null;
      let ok;
      if (data.version >= 4 && validBox(data.box)) {
        const box = data.box;
        ok = await askPassword({
          title: 'Sauvegarde chiffrée',
          intro: 'Mot de passe choisi lors de la sauvegarde',
          validate: async (pw) => {
            try { payload = await openData(await deriveKey(pw, fromB64(box.salt), box.iter), box, BACKUP_AAD); return null; } catch (x) { return 'Mot de passe incorrect'; }
          },
        });
      } else if (validBox(data.vault)) { // sauvegardes de la v3, chiffrées avec le code
        const box = data.vault;
        ok = await askCode({
          title: 'Sauvegarde chiffrée',
          subtitle: 'Code de l\'appli au moment de la sauvegarde',
          validate: async (c) => {
            try { payload = await openData(await deriveKey(c, fromB64(box.salt), box.iter), box); return null; } catch (x) { return 'Code incorrect'; }
          },
        });
      } else { toast('Sauvegarde chiffrée illisible'); return; }
      if (!ok) return;
      data = payload;
    }
    const list = Array.isArray(data) ? data : data && data.reservations;
    if (!Array.isArray(list)) { toast('Fichier de sauvegarde invalide'); return; }
    chooseImport(cleanList(list), Array.isArray(data) ? null : data.settings);
  };
  reader.readAsText(file);
}

// Ajoute les réservations d'un fichier : les nouvelles sont ajoutées, une
// fiche déjà présente n'est remplacée que si celle du fichier est plus récente.
function mergeReservations(incoming) {
  const res = { added: 0, updated: 0, same: 0 };
  incoming.forEach((r) => {
    const i = state.reservations.findIndex((x) => x.id === r.id);
    if (i >= 0) {
      if ((r.updatedAt || '') > (state.reservations[i].updatedAt || '')) { state.reservations[i] = r; res.updated += 1; } else res.same += 1;
      return;
    }
    const dup = clientKey(r) && state.reservations.some((x) => calOf(x) === calOf(r) && x.start === r.start && clientKey(x) === clientKey(r));
    if (dup) { res.same += 1; return; }
    state.reservations.push(r);
    res.added += 1;
  });
  return res;
}

function chooseImport(valid, settings) {
  const n = valid.length;
  openSheet({
    title: 'Restaurer',
    left: '<button class="txt-btn" data-close>Annuler</button>',
    body: `
      <div class="day-hero"><div class="dnum">📦</div>
        <p class="hint">Le fichier contient <b>${n} réservation${n > 1 ? 's' : ''}</b>. Vous en avez <b>${state.reservations.length}</b> dans l'appli.</p></div>
      <button class="btn" id="impMerge">${ICON.plus} Ajouter à mes réservations</button>
      <p class="hint">Les nouvelles dates sont ajoutées, les doublons ignorés, et une fiche n'est remplacée que si celle du fichier est plus récente. Rien n'est supprimé.</p>
      <button class="btn danger" id="impReplace" style="margin-top:22px">${ICON.trash} Tout remplacer par le fichier</button>`,
    onMount(sheet, entry) {
      sheet.querySelector('#impMerge').addEventListener('click', () => {
        const r = mergeReservations(valid);
        save();
        closeSheet(entry);
        render();
        toast(`✓ ${r.added} ajoutée${r.added > 1 ? 's' : ''} · ${r.updated} mise${r.updated > 1 ? 's' : ''} à jour · ${r.same} déjà là`, 4000);
      });
      sheet.querySelector('#impReplace').addEventListener('click', () => {
        if (!confirm(`Remplacer vos ${state.reservations.length} réservation(s) par les ${n} du fichier ?\nCette action est irréversible.`)) return;
        const keepBackup = state.settings.lastBackup;
        state.reservations = valid;
        if (settings) state.settings = cleanSettings({ ...state.settings, ...settings });
        if (keepBackup && (!state.settings.lastBackup || keepBackup > state.settings.lastBackup)) state.settings.lastBackup = keepBackup;
        state.cal = state.settings.cal;
        save();
        closeSheet(entry);
        render();
        toast('Sauvegarde restaurée ✓');
      });
    },
  });
}

function openClient(key) {
  const c = clients().find((x) => x.key === key);
  if (!c) return;
  const tel = telHref(c.phone);
  const body = `
    <div class="detail-head">
      ${avatarHTML(c)}
      <h3>${esc(c.name)}</h3>
      <p>${esc(c.company || `${c.reservations.length} réservation${c.reservations.length > 1 ? 's' : ''}`)}</p>
    </div>
    <div class="actions">
      <a class="action ${tel ? '' : 'disabled'}" href="tel:${esc(tel)}">${ICON.phone}Appeler</a>
      <a class="action ${tel ? '' : 'disabled'}" href="sms:${esc(tel)}">${ICON.msg}Message</a>
      <a class="action ${c.email ? '' : 'disabled'}" href="mailto:${esc(c.email || '')}">${ICON.mail}Email</a>
      <a class="action ${c.address ? '' : 'disabled'}" href="https://maps.apple.com/?q=${encodeURIComponent(c.address || '')}" target="_blank" rel="noopener">${ICON.map}Adresse</a>
    </div>
    <div class="group">
      ${[['Téléphone', c.phone], ['Email', c.email], ['Adresse', c.address], ['Total loué', c.total ? fmt.money(c.total) : '']]
    .filter(([, v]) => v).map(([k, v]) => `<div class="row"><span class="k">${k}</span><span class="v">${esc(v)}</span></div>`).join('') || '<div class="row"><span class="k">Aucune coordonnée</span></div>'}
    </div>
    <div class="group-title">Réservations</div>
    ${sortByDate(c.reservations).reverse().map((r) => cardHTML(r, true)).join('')}
    <button class="btn" data-new-client="${esc(c.key)}">${ICON.plus} Nouvelle réservation</button>
  `;
  openSheet({ title: '', right: '<button class="txt-btn r" data-close>OK</button>', body, full: true });
}

/* ---------------- Délégation d'événements ---------------- */

document.addEventListener('click', (e) => {
  if (isLocked()) return;
  const t = e.target.closest('[data-tab],[data-act],[data-day],[data-open],[data-new-on],[data-edit],[data-delete],[data-confirm],[data-ics],[data-contract],[data-close],[data-client],[data-new-client],[data-setcal],[data-step],[data-setstage],[data-jourj],[data-gear]');
  if (!t) return;
  const d = t.dataset;

  if (d.tab) { state.tab = d.tab; closeAllSheets(); render(); window.scrollTo(0, 0); return; }
  if (d.setcal) { setCal(d.setcal); return; }
  if (d.step) { toggleStep(t, d.step); return; }
  if (d.setstage) { setStage(t, d.setstage); return; }
  if (d.jourj) { openJourJ(d.jourj); return; }
  if (d.gear) { toggleGear(t, d.gear); return; }
  if (d.day) { openDay(d.day); return; }
  if (d.open) { openDetail(d.open); return; }
  if (d.client) { openClient(d.client); return; }
  if (d.edit) { openForm({ id: d.edit }); return; }
  if (d.delete) { deleteReservation(d.delete); return; }
  if (d.confirm) { confirmReservation(d.confirm); return; }
  if (d.ics) { exportIcs(d.ics); return; }
  if (d.contract) { copyForContract(d.contract); return; }
  if (d.newOn) { openForm({ date: d.newOn, status: d.status, stage: d.stage, cal: d.ncal }); return; }
  if (d.newClient !== undefined) {
    const c = clients().find((x) => x.key === d.newClient);
    if (c && c.cal === 'wedding') {
      openForm({ cal: 'wedding', prefill: { partner1: c.partner1, partner2: c.partner2, phone: c.phone, email: c.email, address: c.address } });
    } else {
      openForm({ cal: 'booth', prefill: c ? { clientName: c.name, phone: c.phone, email: c.email, address: c.address, company: c.company } : {} });
    }
    return;
  }
  if (t.hasAttribute('data-close')) { closeSheet(sheets[sheets.length - 1]); return; }

  switch (d.act) {
    case 'stats-prev': state.statsYear -= 1; render(); break;
    case 'stats-next': state.statsYear += 1; render(); break;
    case 'prev': shiftMonth(-1); break;
    case 'next': shiftMonth(1); break;
    case 'today': state.month = startOfMonth(new Date()); render(); break;
    case 'new': openForm({
      date: state.tab === 'calendar' && startOfMonth(new Date()).getTime() !== state.month.getTime() ? toKey(state.month) : todayKey(),
      cal: state.cal === 'wedding' ? 'wedding' : 'booth',
    }); break;
    case 'export': exportBackup(); break;
    case 'lock-on': enableLock(); break;
    case 'lock-change': changeLockCode(); break;
    case 'lock-off': disableLock(); break;
    case 'lock-now': lockNow(); break;
    case 'bio-on': enableBio(); break;
    case 'bio-off': disableBio(); break;
    case 'pricing': openPricing(); break;
    case 'ics-all': openIcsExport(); break;
    case 'csv': exportCsv(); break;
    case 'import': document.getElementById('importFile').click(); break;
    case 'wipe': wipeAll(); break;
    default: break;
  }
});

async function wipeAll() {
  if (!confirm('Effacer toutes les réservations (les deux calendriers) ?\nCette action est irréversible.')) return;
  if (!(await reauth('Tout effacer'))) return;
  if (!confirm('Vraiment tout effacer ?')) return;
  state.reservations = [];
  save();
  render();
  toast('Données effacées');
}

/* ---------------- Démarrage ---------------- */

function boot() {
  // Refuse de s'afficher à l'intérieur d'un autre site (clickjacking)
  if (window.top !== window.self) { document.body.textContent = ''; return; }
  if (hasVault()) showLock(); else { load(); render(); }
}
boot();

// Demande au navigateur de ne pas effacer les données
if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

// Hors ligne
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

// Verrouillage automatique après 1 min hors de l'appli ; sinon, au retour,
// on rafraîchit l'affichage (« aujourd'hui » a pu changer).
// Écran de confidentialité : dès que l'appli passe en arrière-plan, son
// contenu est masqué (aperçu du sélecteur d'apps, regards indiscrets).
let hiddenAt = 0;
document.addEventListener('visibilitychange', () => {
  document.body.classList.toggle('privacy', document.hidden);
  if (document.hidden) { hiddenAt = Date.now(); return; }
  if (vault.key && hiddenAt && Date.now() - hiddenAt >= AUTO_LOCK_MS) { lockNow(); return; }
  if (!isLocked() && !sheets.length) render();
});
window.addEventListener('pagehide', () => document.body.classList.add('privacy'));
window.addEventListener('pageshow', () => document.body.classList.remove('privacy'));

// Verrouillage après 5 min sans toucher l'écran (appli restée ouverte)
let lastActivity = Date.now();
['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach((ev) => document.addEventListener(ev, () => { lastActivity = Date.now(); }, { capture: true, passive: true }));
setInterval(() => {
  if (vault.key && !document.hidden && Date.now() - lastActivity >= IDLE_LOCK_MS) lockNow();
}, 15000);
