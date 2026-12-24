import * as THREE from './vendor/three.module.min.js';
// github pages can't send frame-ancestors from _headers, so bail if we're framed
if (window.top !== window.self){ document.body.replaceChildren(); throw new Error('Snackventory will not run inside a frame.'); }
THREE.ColorManagement.enabled = false;
const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
function mulberry32(a){return function(){a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function hashStr(s){let h=2166136261;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,16777619)}return h>>>0}
const newId = () => 'it_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
let toastT;
function toast(msg, ms = 2600){ const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), ms); }
const RAR = { common:{ c:'#c9d3ff', label:'COMMON' }, uncommon:{ c:'#7be0a0', label:'UNCOMMON' }, rare:{ c:'#7fb8ff', label:'RARE' }, epic:{ c:'#c69cff', label:'EPIC' }, legendary:{ c:'#ffd36b', label:'LEGENDARY' } };
const okRar = r => typeof r === 'string' && Object.hasOwn(RAR, r);
const rar = r => okRar(r) ? RAR[r] : RAR.common;

{ const g = document.createElement('canvas'); g.width = g.height = 180; const x = g.getContext('2d'), d = x.createImageData(180, 180);
  for (let i = 0; i < d.data.length; i += 4){ const v = Math.random() * 255; d.data[i] = d.data[i+1] = d.data[i+2] = v; d.data[i+3] = 255; }
  x.putImageData(d, 0, 0); $('#grain').style.backgroundImage = `url(${g.toDataURL()})`; }

/* ================= settings ================= */
// models for sculpting items / rewriting descriptions, swap if you want
const SCULPT_MODEL = 'claude-sonnet-5-5';
const QUICK_MODEL = 'claude-haiku-5-5';

// dev flag: ?mock=1 fakes the model, no network at all
const MOCK = new URLSearchParams(location.search).get('mock') === '1';

/* ================= your API key ================= */
// sessionStorage only: gone when the tab closes, never written anywhere lasting
const Key = {
  value: '',
  load(){ try { this.value = sessionStorage.getItem('snack_key') || ''; } catch { this.value = ''; } return this.value; },
  save(k){
    this.value = k;
    try { sessionStorage.setItem('snack_key', k); } catch {}
  },
  forget(){ this.value = ''; try { sessionStorage.removeItem('snack_key'); } catch {} },
};

/* ================= Claude, straight from the browser ================= */
async function claude(model, content, maxTokens, signal){
  if (!Key.value) throw { code: 'no_key' };
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST', signal,
      headers: {
        'x-api-key': Key.value,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
        'content-type': 'application/json',
      },

      // both models think by default and thinking eats max_tokens, low effort keeps the json within budget
      body: JSON.stringify({ model, max_tokens: maxTokens, output_config: { effort: 'low' }, messages: [{ role: 'user', content }] }),
    });
  } catch (e) { if (e?.name === 'AbortError') throw { code: 'cancelled' }; throw { code: 'offline' }; }

  if (!r.ok){
    let err = null; try { err = (await r.json())?.error || null; } catch {}
    const msg = err?.message || '', code = err?.details?.error_code || '';
    if (r.status === 401) throw { code: 'bad_key' };
    if (r.status === 403) throw { code: 'forbidden' };
    if (r.status === 404) throw { code: 'no_model' };  // 404 = model this key's org can't use
    if (r.status === 402) throw { code: 'billing' };
    if (r.status === 429) throw { code: code === 'enforced_spend_limit_reached' || /spend limit/i.test(msg) ? 'spend_cap' : 'rate_limited' };
    if (r.status === 400 && /credit/i.test(msg)) throw { code: 'no_credit' };
    if (r.status === 413) throw { code: 'too_big' };
    if (r.status === 529 || r.status >= 500) throw { code: 'busy' };
    throw { code: 'http_' + r.status };
  }

  let d;
  try { d = await r.json(); } catch (e) { if (e?.name === 'AbortError') throw { code: 'cancelled' }; throw { code: 'bad_model' }; }
  if (d.stop_reason === 'max_tokens') throw { code: 'truncated' };  // cut off mid-reply, unusable but not a service problem
  if (d.stop_reason === 'refusal') throw { code: 'refused' };  // claude wouldn't do this photo
  return (d.content || []).filter(c => c.type === 'text').map(c => c.text).join('');
}

function extractJSON(text){
  try { return JSON.parse(text); } catch {}
  const f = text.match(/```(?:json)?\s*([\s\S]*?)```/); if (f){ try { return JSON.parse(f[1]); } catch {} }
  const i = text.indexOf('{'), j = text.lastIndexOf('}');
  if (i >= 0 && j > i){ try { return JSON.parse(text.slice(i, j + 1)); } catch {} }
  return null;
}

const ERR_TEXT = {
  bad_key: 'API KEY REJECTED', forbidden: 'THIS KEY CAN\u2019T USE THAT MODEL', no_model: 'THIS KEY CAN\u2019T USE THAT MODEL', rate_limited: 'RATE LIMITED · TRY AGAIN IN A MINUTE',
  spend_cap: 'MONTHLY SPEND LIMIT REACHED · RAISE IT IN THE CONSOLE', no_credit: 'YOUR API ACCOUNT IS OUT OF CREDIT', billing: 'BILLING PROBLEM ON YOUR API ACCOUNT · CHECK THE CONSOLE',
  too_big: 'THAT PHOTO IS TOO LARGE FOR THE API', refused: 'CLAUDE DECLINED THIS PHOTO', busy: 'CLAUDE IS BUSY · TRY REMAKE LATER', offline: 'NO CONNECTION · TRY REMAKE LATER',
};

const errText = e => ERR_TEXT[e?.code] || "COULDN'T SCULPT THIS ONE · TRY REMAKE LATER";

// not about the photo: stop the scan, say so, save nothing
const STOP_CODES = ['offline', 'rate_limited', 'spend_cap', 'no_credit', 'billing', 'busy', 'forbidden', 'no_model', 'too_big', 'refused'];
const STOP_TEXT = { offline: 'NO CONNECTION · NOTHING WAS SAVED, TRY AGAIN', rate_limited: 'RATE LIMITED · WAIT A MINUTE AND TRY AGAIN', spend_cap: 'MONTHLY SPEND LIMIT REACHED · RAISE IT IN THE CONSOLE', no_credit: 'YOUR API ACCOUNT IS OUT OF CREDIT', billing: 'BILLING PROBLEM ON YOUR API ACCOUNT · CHECK THE CONSOLE', busy: 'CLAUDE IS BUSY RIGHT NOW · TRY AGAIN SOON', forbidden: 'THIS KEY CAN\u2019T USE THE MODEL · CHECK YOUR KEY', no_model: 'THIS KEY CAN\u2019T USE THE MODEL · CHECK YOUR KEY', too_big: 'THAT PHOTO IS TOO LARGE FOR THE API · TRY ANOTHER', refused: 'CLAUDE DECLINED THIS PHOTO · TRY ANOTHER' };
const stopText = e => STOP_TEXT[e?.code] || errText(e);

// 401: key's no good drop it and back to the key screen
function keyRejected(){ Key.forget(); setMode('setup'); toast('API KEY REJECTED · PASTE IT AGAIN', 4000); }

/* ================= storage: IndexedDB, on this device only ================= */
const DB = {
  db: null,
  open(){
    return new Promise((res, rej) => {
      const q = indexedDB.open('snackventory', 1);
      q.onupgradeneeded = () => { const d = q.result; if (!d.objectStoreNames.contains('items')) d.createObjectStore('items', { keyPath: 'id' }); if (!d.objectStoreNames.contains('photos')) d.createObjectStore('photos'); };
      q.onsuccess = () => { this.db = q.result; res(); }; q.onerror = () => rej(q.error);
    });
  },
  tx(stores, mode, fn){
    return new Promise((res, rej) => {
      const t = this.db.transaction(stores, mode); let out; fn(t, v => { out = v; });
      t.oncomplete = () => res(out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error);
    });
  },
  all(){ return this.tx(['items'], 'readonly', (t, set) => { const q = t.objectStore('items').getAll(); q.onsuccess = () => set(q.result); }); },
  put(item, photo){ return this.tx(['items', 'photos'], 'readwrite', t => { t.objectStore('items').put(item); if (photo) t.objectStore('photos').put(photo, item.id); }); },
  del(id){ return this.tx(['items', 'photos'], 'readwrite', t => { t.objectStore('items').delete(id); t.objectStore('photos').delete(id); }); },
  photo(id){ return this.tx(['photos'], 'readonly', (t, set) => { const q = t.objectStore('photos').get(id); q.onsuccess = () => set(q.result || null); }); },
};

const Store = {
  items: [], onChange: () => {}, photos: new Map(), ok: false, asked: false,
  async init(){
    try { await DB.open(); this.items = await DB.all(); this.ok = true; }
    catch { this.items = []; this.ok = false; toast('THIS BROWSER WON\u2019T SAVE · EXPORT TO KEEP ITEMS', 4500); }
    this.items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    this.onChange();
  },
  async persist(){ if (this.asked) return; this.asked = true; try { await navigator.storage?.persist?.(); } catch {} },
  async write(item, photo){ if (!this.ok) return; try { await DB.put(item, photo); } catch { toast('COULD NOT SAVE · THIS DEVICE MAY BE FULL'); } },
  async add(item){
    const { photo, ...meta } = item;
    if (photo) this.photos.set(item.id, photo);
    this.items = [meta, ...this.items.filter(i => i.id !== item.id)];
    this.onChange();
    await this.write(meta, photo); this.persist();
  },
  async update(id, patch){
    const it = this.items.find(i => i.id === id); if (!it) return;
    Object.assign(it, patch); this.onChange();
    await this.write(it);
  },
  async remove(id){
    this.items = this.items.filter(i => i.id !== id); this.photos.delete(id); this.onChange();
    if (this.ok) try { await DB.del(id); } catch {}
  },
  async photo(it){
    if (this.photos.has(it.id)) return this.photos.get(it.id);
    if (!this.ok) return null;
    try { const p = await DB.photo(it.id); if (p) this.photos.set(it.id, p); return p; } catch { return null; }
  },
};

/* ================= export / import ================= */
const WX_KINDS = ['clear', 'cloudy', 'fog', 'drizzle', 'rain', 'storm', 'snow'];
const isPhoto = p => typeof p === 'string' && p.length < 1500000 && /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(p);
const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
const fin = (v, a, b) => { v = Number(v); return isFinite(v) && v >= a && v <= b ? v : null; };

// only plain json numbers/strings/bools/arrays/objects survive, renderer clamps everything again anyway
function cleanJSON(v, depth = 0){
  if (depth > 6) return null;
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  if (typeof v === 'string') return v.slice(0, 40);
  if (typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.slice(0, 60).map(x => cleanJSON(x, depth + 1));
  if (v && typeof v === 'object'){ const o = {}; for (const k of Object.keys(v).slice(0, 20)) if (/^[a-zA-Z]{1,12}$/.test(k)) o[k] = cleanJSON(v[k], depth + 1); return o; }
  return null;
}

function cleanItem(x){
  if (!x || typeof x !== 'object' || typeof x.id !== 'string' || !/^[\w-]{1,64}$/.test(x.id)) return null;
  const parts = Array.isArray(x.model?.parts) ? cleanJSON(x.model.parts) : null;
  if (!parts || !parts.length) return null;
  const lat = fin(x.lat, -90, 90), lon = fin(x.lon, -180, 180);

  return {
    id: x.id, seed: fin(x.seed, 0, 4294967295) ?? 7, createdAt: fin(x.createdAt, 0, 1e14) ?? Date.now(),
    name: str(x.name, 40) || 'Mystery Snack', emoji: str(x.emoji, 4), flavor: str(x.flavor, 120),
    rarity: okRar(x.rarity) ? x.rarity : 'common', model: { parts }, place: str(x.place, 80),
    lat: lat != null && lon != null ? lat : null, lon: lat != null && lon != null ? lon : null,
    rating: Math.round(fin(x.rating, 0, 5) ?? 0), weather: WX_KINDS.includes(x.weather) ? x.weather : null, nameEdited: x.nameEdited === true, placeOSM: x.placeOSM === true,
    photo: isPhoto(x.photo) ? x.photo : null,
  };
}

async function exportBag(withLocations){
  const items = [];
  for (const it of Store.items){
    const x = { ...it, photo: await Store.photo(it) };
    if (!withLocations){ delete x.lat; delete x.lon; }
    items.push(x);
  }

  const blob = new Blob([JSON.stringify({ app: 'snackventory', version: 1, exportedAt: new Date().toISOString(), items })], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = `snackventory-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast(`EXPORTED ${items.length} ITEM${items.length === 1 ? '' : 'S'}`);
}

async function importBag(file){
  if (!file) return;
  if (file.size > 100 * 1024 * 1024) return toast('THAT FILE IS TOO BIG');
  let data; try { data = JSON.parse(await file.text()); } catch { return toast('THAT ISN\u2019T A SNACKVENTORY BACKUP'); }
  const list = Array.isArray(data?.items) ? data.items : null;
  if (data?.app !== 'snackventory' || !list) return toast('THAT ISN\u2019T A SNACKVENTORY BACKUP');
  let n = 0, skipped = 0, kept = 0;

  for (const raw of list.slice(0, 5000)){
    const it = cleanItem(raw); if (!it){ skipped++; continue; }
    if (Store.items.some(i => i.id === it.id)){ kept++; continue; }  // already here: keep this device's version
    const { photo, ...meta } = it;
    if (photo) Store.photos.set(it.id, photo);
    Store.items = [meta, ...Store.items];
    await Store.write(meta, photo); n++;
  }
  Store.items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); Store.onChange(); Store.persist();
  toast(`ADDED ${n} ITEM${n === 1 ? '' : 'S'}${kept ? ` · ${kept} ALREADY HERE` : ''}${skipped ? ` · ${skipped} UNREADABLE` : ''}${Store.ok ? '' : ' · NOT SAVED IN THIS BROWSER'}`, 3500);
}

/* ================= location + weather ================= */
const Geo = {
  get(timeout = 8000){
    return new Promise(res => {
      if (MOCK || !navigator.geolocation) return res(null);
      navigator.geolocation.getCurrentPosition(p => res({ lat: +p.coords.latitude.toFixed(5), lon: +p.coords.longitude.toFixed(5) }), () => res(null), { enableHighAccuracy: true, timeout, maximumAge: 120000 });
    });
  },
};

// place names via OSM nominatim. usage policy (https://operations.osmfoundation.org/policies/nominatim/):
// max 1 req/s, cache results, show attribution, must be switchable off without a code change
const Places = {
  last: 0,
  off(){ try { return localStorage.getItem('snack_places') === 'off'; } catch { return false; } },
  setOff(v){ try { if (v){ localStorage.setItem('snack_places', 'off'); localStorage.removeItem('snack_place_cache'); } else localStorage.removeItem('snack_places'); } catch {} },
  cache(){ try { return JSON.parse(localStorage.getItem('snack_place_cache') || '{}'); } catch { return {}; } },
  remember(k, v){ try { const c = this.cache(); c[k] = v; const ks = Object.keys(c); for (const x of ks.slice(0, Math.max(0, ks.length - 300))) delete c[x]; localStorage.setItem('snack_place_cache', JSON.stringify(c)); } catch {} },
};

async function lookupPlace(g){
  if (!g || MOCK || Places.off()) return '';
  const k = g.lat.toFixed(4) + ',' + g.lon.toFixed(4);  // about 10 m: nearby photos share one lookup
  const hit = Places.cache()[k]; if (hit != null) return hit;
  const wait = Places.last + 1100 - Date.now(); if (wait > 0) await sleep(wait);
  Places.last = Date.now();

  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=18&accept-language=en&lat=${g.lat}&lon=${g.lon}`);
    if (r.status === 403 || r.status === 429){ Places.setOff(true); syncPlacesToggle(); toast('PLACE LOOKUP PAUSED · OPENSTREETMAP ASKED US TO SLOW DOWN', 4500); return ''; }
    if (!r.ok) return '';
    const d = await r.json(), a = d.address || {};
    const name = d.name || a.amenity || a.shop || a.road || '';
    const area = a.neighbourhood || a.suburb || a.city_district || a.city || a.town || a.village || '';
    const out = [name, area].filter(Boolean).join(', ').slice(0, 80);
    Places.remember(k, out); return out;
  } catch { return ''; }
}

function syncPlacesToggle(){ const c = document.querySelector('#mPlaces'); if (c) c.checked = !Places.off(); }

/* ================= geometry ================= */
const D2R = Math.PI / 180;
const num = (v, d, a, b) => { v = Number(v); if (!isFinite(v)) v = d; return clamp(v, a, b); };
const v3 = (a, d, lim = 50) => Array.isArray(a) && a.length >= 3 ? a.slice(0, 3).map((x, i) => num(x, d[i], -lim, lim)) : d.slice();
const toCol = c => { const k = new THREE.Color(0xcccccc); if (typeof c === 'string' && /^#?[0-9a-f]{3,8}$/i.test(c.trim())) k.set(c.trim().startsWith('#') ? c.trim().slice(0, 7) : '#' + c.trim().slice(0, 6)); return k; };

function primGeo(p){
  switch (p.type){
    case 'box': return new THREE.BoxGeometry(...v3(p.size, [.5,.5,.5]).map(x => Math.max(.005, Math.abs(x))));
    case 'cylinder': return new THREE.CylinderGeometry(num(p.rTop, .4, 0, 30), num(p.rBottom ?? p.rTop, .4, 0, 30), num(p.h, .3, .005, 30), Math.round(num(p.seg, 8, 3, 24)));
    case 'cone': return new THREE.ConeGeometry(num(p.r, .4, .01, 30), num(p.h, .5, .01, 30), Math.round(num(p.seg, 7, 3, 24)));
    case 'sphere': { const s = Math.round(num(p.seg, 6, 3, 12)); const g = new THREE.SphereGeometry(num(p.r, .3, .01, 30), s, Math.max(2, Math.round(s * .7))); if (p.scale) g.scale(...v3(p.scale, [1,1,1]).map(x => Math.max(.05, Math.abs(x)))); return g; }
    case 'ico': { const g = new THREE.IcosahedronGeometry(num(p.r, .3, .01, 30), Math.round(num(p.detail, 0, 0, 2))); if (p.scale) g.scale(...v3(p.scale, [1,1,1])); return g; }
    case 'torus': { const s = Math.round(num(p.seg, 8, 4, 16)); const g = new THREE.TorusGeometry(num(p.r, .4, .02, 30), num(p.tube, .1, .005, 5), Math.max(3, Math.round(s * .5)), s); g.rotateX(Math.PI / 2); return g; }
    case 'lathe': { const pr = (Array.isArray(p.profile) ? p.profile : []).filter(q => Array.isArray(q) && q.length >= 2).slice(0, 24).map(q => new THREE.Vector2(num(q[0], .3, 0, 30), num(q[1], 0, -30, 30))); return new THREE.LatheGeometry(pr.length > 1 ? pr : [new THREE.Vector2(.5,0), new THREE.Vector2(.6,.3)], Math.round(num(p.seg, 10, 4, 16))); }
  }
  return null;
}

function buildGeometry(spec, seed, { normalize = true, shade = .18, wobble = .02 } = {}){
  const rnd = mulberry32(seed);
  const pos = [], col = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1,1,1);
  const push = (g, mat, c) => {
    const ng = g.index ? g.toNonIndexed() : g; ng.applyMatrix4(mat);
    const a = ng.attributes.position.array;
    for (let i = 0; i + 8 < a.length; i += 9){
      const k = 1 - shade / 2 + rnd() * shade;
      for (let j = 0; j < 9; j++) pos.push(a[i + j]);
      for (let j = 0; j < 3; j++) col.push(clamp(c.r * k, 0, 1), clamp(c.g * k, 0, 1), clamp(c.b * k, 0, 1));
    }
  };

  const parts = Array.isArray(spec?.parts) ? spec.parts.slice(0, 60) : [];
  for (const p of parts){
    if (!p || typeof p !== 'object') continue;
    if (p.type === 'scatter'){
      const n = Math.round(num(p.count, 10, 1, 60)), R = num(p.radius, .5, 0, 20), sz = num(p.size, .06, .005, 2);
      const cols = (Array.isArray(p.colors) && p.colors.length ? p.colors : [p.color || '#fff']).map(toCol), st = v3(p.stretch, [1,1,1]).map(x => Math.max(.1, Math.abs(x)));
      const cx = Array.isArray(p.center) ? num(p.center[0], 0, -20, 20) : 0, cz = Array.isArray(p.center) ? num(p.center[1], 0, -20, 20) : 0;
      for (let i = 0; i < n; i++){
        const r = Math.sqrt(rnd()) * R, th = rnd() * 6.283;
        const g = p.shape === 'box' ? new THREE.BoxGeometry(sz, sz, sz) : p.shape === 'cylinder' ? new THREE.CylinderGeometry(sz/2, sz/2, sz, 5) : new THREE.IcosahedronGeometry(sz/2, 0);
        g.scale(...st); e.set(rnd()*6.28, rnd()*6.28, rnd()*6.28); q.setFromEuler(e);
        m.compose(new THREE.Vector3(cx + Math.cos(th) * r, num(p.y, .3, -20, 20) + (rnd() - .5) * sz, cz + Math.sin(th) * r), q, one);
        push(g, m, cols[i % cols.length]);
      }
      continue;
    }
    const g = primGeo(p); if (!g) continue;
    const r = v3(p.rot, [0,0,0], 360); e.set(r[0]*D2R, r[1]*D2R, r[2]*D2R); q.setFromEuler(e);
    m.compose(new THREE.Vector3(...v3(p.pos, [0,0,0])), q, one);
    push(g, m, toCol(p.color));
  }

  if (!pos.length) return null;
  let s = 1, cx = 0, cz = 0, my = 0;
  if (normalize){
    let mn = [1e9,1e9,1e9], mx = [-1e9,-1e9,-1e9];
    for (let i = 0; i < pos.length; i += 3) for (let k = 0; k < 3; k++){ mn[k] = Math.min(mn[k], pos[i+k]); mx[k] = Math.max(mx[k], pos[i+k]); }
    s = 1.9 / Math.max(mx[0]-mn[0], mx[1]-mn[1], mx[2]-mn[2], .01); cx = (mn[0]+mx[0]) / 2; cz = (mn[2]+mx[2]) / 2; my = mn[1];
  }

  const jit = (x, y, z, k) => ((hashStr(`${Math.round(x*300)},${Math.round(y*300)},${Math.round(z*300)},${k},${seed}`) % 1000) / 1000 - .5) * wobble;
  for (let i = 0; i < pos.length; i += 3){
    const x = (pos[i]-cx)*s, y = (pos[i+1]-my)*s, z = (pos[i+2]-cz)*s;
    pos[i] = x + jit(x,y,z,0); pos[i+1] = y + jit(x,y,z,1); pos[i+2] = z + jit(x,y,z,2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aCol', new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere(); geo.computeBoundingBox();

  return geo;
}

/* ================= PS1 materials ================= */
const LINES = 560;  // render resolution (vertical pixels)
const SNAP_K = 1.8;  // vertex snap grid relative to render res (higher = less jitter)
const RES = new THREE.Vector2(300, 560), SNAPRES = new THREE.Vector2(540, 1000);
const FOG = new THREE.Color('#141833');
const U = { uNight: { value: 1 }, uLight: { value: 1 }, uWDeep: { value: new THREE.Color('#06091a') }, uWSky: { value: new THREE.Color('#212650') }, uRes: { value: SNAPRES }, uTime: { value: 0 }, uFog: { value: FOG }, uFogNear: { value: 12 }, uFogFar: { value: 52 } };
const SNAP = `vec4 snap(vec4 p){ vec2 g = uRes * 0.5; p.xy = floor(p.xy / p.w * g + 0.5) / g * p.w; return p; }`;
const DITHER = `float bayer(vec2 p){ int x=int(mod(p.x,4.0)), y=int(mod(p.y,4.0)); float m[16]=float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.); return m[x+y*4]/16.0-0.5; }`;
function ps1(emissive = 0){
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { ...U, uEmit: { value: emissive }, uBright: { value: 1 } },
    vertexShader: `attribute vec3 aCol; uniform vec2 uRes; varying vec3 vCol; varying vec3 vView; ${SNAP}
      void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vView = mv.xyz; vCol = aCol; gl_Position = snap(projectionMatrix * mv); }`,
    fragmentShader: `uniform float uEmit, uBright, uFogNear, uFogFar, uLight; uniform vec3 uFog; varying vec3 vCol; varying vec3 vView; ${DITHER}
      void main(){
        vec3 n = normalize(cross(dFdx(vView), dFdy(vView)));
        float d = max(dot(n, normalize(vec3(-0.35, 0.75, 0.6))), 0.0);
        d = floor(d * 3.0 + 0.5) / 3.0;
        float warm = max(dot(n, normalize(vec3(0.2, 0.1, 1.0))), 0.0) * 0.25;
        vec3 c = mix(vCol * (0.42 + 0.55 * d + warm) * uLight, vCol, uEmit) * uBright;
        c = mix(c, uFog, smoothstep(uFogNear, uFogFar, -vView.z));
        c += bayer(gl_FragCoord.xy) / 26.0;
        c = floor(clamp(c, 0.0, 1.0) * 31.0 + 0.5) / 31.0;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
}
const matLit = ps1(0), matEmit = ps1(1), matItem = ps1(.15), matFlicker = ps1(1);

/* ================= renderer ================= */
const canvas = $('#c');
const R = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: true });
R.setClearColor(0, 0);
const scene = new THREE.Scene();
const cam = new THREE.PerspectiveCamera(38, 1, .3, 800);

function resize(){
  const w = innerWidth, h = innerHeight;
  R.setPixelRatio(clamp(LINES / h, .25, 1.5)); R.setSize(w, h, false);
  cam.aspect = w / h; cam.fov = w < h ? 46 : 36; cam.updateProjectionMatrix();
  R.getDrawingBufferSize(RES); SNAPRES.copy(RES).multiplyScalar(SNAP_K);
}

addEventListener('resize', resize); resize();
const mesh = (spec, mat = matLit, seed = 1, o) => new THREE.Mesh(buildGeometry(spec, seed, { normalize: false, ...o }), mat);

/* ================= island + konbini ================= */
const world = new THREE.Group(); scene.add(world);
const W = 4.6, H = 2.6, Dp = 3.2, zF = Dp / 2, zB = -Dp / 2;
world.add(mesh({ parts: [
  { type:'cone', r:3.9, h:3.4, seg:8, pos:[0,-1.9,.3], rot:[180,12,0], color:'#4a4258' },
  { type:'cone', r:2.1, h:2.1, seg:7, pos:[0.6,-2.6,0.3], rot:[180,40,6], color:'#3c3549' },
  { type:'cone', r:1.2, h:1.6, seg:6, pos:[-1.3,-2.3,-0.4], rot:[184,10,-8], color:'#564c63' },
  { type:'cylinder', rTop:3.95, rBottom:3.9, h:.28, seg:8, pos:[0,-.32,.3], rot:[0,12,0], color:'#5b7a4f' },
  { type:'scatter', shape:'sphere', size:.26, count:16, radius:3.6, y:-.32, colors:['#6c8f5a','#557a49','#7ea064'] },
  { type:'ico', r:.32, pos:[2.6,-1.2,1.0], color:'#5d536b' },
  { type:'ico', r:.22, pos:[-2.4,-1.5,1.2], color:'#4a4258' },
]}, matLit, 11, { wobble: .1, shade: .3 }));

world.add(mesh({ parts: [
  { type:'box', size:[W+2.6,.2,Dp+2.0], pos:[0,-.1,.45], color:'#8d8f9e' },
  { type:'box', size:[W+2.7,.04,.18], pos:[0,.02,zF+1.33], color:'#e2c35a' },
  { type:'box', size:[W+.3,.3,Dp+.3], pos:[0,H+.15,0], color:'#3a3e5c' },
  { type:'box', size:[.15,H,Dp], pos:[-W/2-.075,H/2,0], color:'#d9dce6' },
  { type:'box', size:[.15,H,Dp], pos:[W/2+.075,H/2,0], color:'#d9dce6' },
  { type:'box', size:[W+.3,H,.12], pos:[0,H/2,zB-.06], color:'#c9ccd8' },
  { type:'box', size:[.6,.4,.5], pos:[-1.3,H+.5,-.6], color:'#a9adbb' },
  { type:'cylinder', rTop:.16, rBottom:.16, h:.06, seg:8, pos:[-1.3,H+.5,-.34], rot:[90,0,0], color:'#4b4f66' },
  { type:'cylinder', rTop:.35, rBottom:.35, h:.7, seg:8, pos:[1.4,H+.65,-.8], color:'#7b8094' },
  { type:'cylinder', rTop:.02, rBottom:.02, h:1.0, seg:4, pos:[0.4,H+.8,-1.2], color:'#2b2e44' },
  { type:'box', size:[.5,.02,.02], pos:[0.4,H+1.2,-1.2], color:'#2b2e44' },
]}, matLit, 12));

world.add(mesh({ parts: [
  { type:'box', size:[W,.02,Dp-.05], pos:[0,.01,0], color:'#9aa6bb' },
  { type:'box', size:[.02,H,Dp], pos:[-W/2+.01,H/2,0], color:'#cdd8ea' },
  { type:'box', size:[.02,H,Dp], pos:[W/2-.01,H/2,0], color:'#cdd8ea' },
  { type:'box', size:[W,H,.02], pos:[0,H/2,zB+.01], color:'#d6e0f0' },
  { type:'box', size:[W,.02,Dp], pos:[0,H-.01,0], color:'#e9eef8' },
  { type:'box', size:[W,.3,.02], pos:[0,.15,zB+.03], color:'#9fb2cf' },
]}, ps1(.72), 13, { shade: .06 }));
{ const parts = [];
  for (let i = 0; i < 10; i++) for (let j = 0; j < 7; j++) if ((i + j) % 2) parts.push({ type:'box', size:[W/10,.005,(Dp-.1)/7], pos:[-W/2 + W/20 + i*W/10, .025, zB + .05 + (Dp-.1)/14 + j*(Dp-.1)/7], color:'#86929f' });
  world.add(mesh({ parts }, matEmit, 14, { shade: .02, wobble: 0 })); }
world.add(mesh({ parts: [
  { type:'box', size:[1.6,.05,.12], pos:[-1.2,H-.05,-.5], color:'#ffffff' },
  { type:'box', size:[1.6,.05,.12], pos:[1.2,H-.05,-.5], color:'#ffffff' },
  { type:'box', size:[1.6,.05,.12], pos:[-1.2,H-.05,.8], color:'#ffffff' },
]}, matEmit, 15, { shade: 0 }));

world.add(mesh({ parts: [{ type:'box', size:[1.6,.05,.12], pos:[1.2,H-.05,.8], color:'#ffffff' }] }, matFlicker, 16, { shade: 0 }));

// shelving: 3 rows × 6 per page
const SH_Y = [.5, 1.12, 1.74], SH_X = [-1.5, -.9, -.3, .3, .9, 1.5], SH_Z = zB + .42, PER_PAGE = 18;
{ const parts = [];
  for (const y of SH_Y){ parts.push({ type:'box', size:[3.7,.06,.55], pos:[0,y,SH_Z], color:'#e6e9f0' }); parts.push({ type:'box', size:[3.7,.08,.02], pos:[0,y-.01,SH_Z+.28], color:'#ff86a8' }); }
  for (const x of [-1.86, 0, 1.86]) parts.push({ type:'box', size:[.06,1.9,.55], pos:[x,1.0,SH_Z], color:'#c8ccd8' });
  parts.push({ type:'box', size:[3.78,1.95,.04], pos:[0,1.0,SH_Z-.28], color:'#d7dbe5' });
  world.add(mesh({ parts }, ps1(.55), 17, { shade: .08 })); }
world.add(mesh({ parts: [
  { type:'box', size:[.6,1.9,1.6], pos:[W/2-.35,.95,-.3], color:'#c3c8d6' },
  { type:'box', size:[.02,1.7,1.45], pos:[W/2-.66,1.0,-.3], color:'#bfe2ff' },
  { type:'box', size:[.9,.95,1.2], pos:[-W/2+.6,.48,.7], color:'#d9c9b0' },
  { type:'box', size:[.95,.05,1.25], pos:[-W/2+.6,.97,.7], color:'#8a6f55' },
  { type:'box', size:[.3,.22,.3], pos:[-W/2+.6,1.1,.55], color:'#4b4f66' },
  { type:'box', size:[.26,.12,.02], pos:[-W/2+.6,1.18,.71], color:'#9df5a6' },
]}, ps1(.6), 18, { shade: .08 }));
{ const parts = [], cols = ['#ff7a8a','#7fd8ff','#ffe07a','#9df5a6','#c69cff','#ffb36b'];
  for (let r = 0; r < 4; r++) for (let k = 0; k < 5; k++) parts.push({ type:'cylinder', rTop:.045, rBottom:.06, h:.26, seg:5, pos:[W/2-.48, .3 + r*.42, -.92 + k*.3], color: cols[(r*5+k) % 6] });
  world.add(mesh({ parts }, ps1(.8), 19, { shade: .1 })); }
const front = new THREE.Group(); world.add(front);
front.add(mesh({ parts: [
  { type:'box', size:[W+.3,.14,.14], pos:[0,H-.07,zF], color:'#2a2e48' },
  { type:'box', size:[W+.3,.1,.14], pos:[0,.05,zF], color:'#2a2e48' },
  ...[-W/2, -W/6, W/6, W/2].map(x => ({ type:'box', size:[.1,H,.14], pos:[x,H/2,zF], color:'#2a2e48' })),
  { type:'box', size:[W/3-.05,.06,.1], pos:[0,2.05,zF+.02], color:'#2a2e48' },
]}, matLit, 20));
{ const glass = new THREE.Mesh(new THREE.PlaneGeometry(W, H), new THREE.MeshBasicMaterial({ color: '#a8c8ff', transparent: true, opacity: .06, depthWrite: false, side: THREE.DoubleSide }));
  glass.position.set(0, H/2, zF + .01); front.add(glass);
  const gm = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: .13, depthWrite: false, side: THREE.DoubleSide });
  for (const [x, w] of [[-1.5, .32], [-1.05, .1], [.9, .22], [1.25, .07]]){ const g = new THREE.Mesh(new THREE.PlaneGeometry(w, H * 1.15), gm); g.position.set(x, H/2, zF + .02); g.rotation.z = -.42; front.add(g); } }
// big invisible target: tapping the store opens the shelf view
const storeHit = new THREE.Mesh(new THREE.BoxGeometry(W + .4, H + .8, Dp + .4), new THREE.MeshBasicMaterial({ visible: false }));
storeHit.position.set(0, H / 2 + .2, 0); world.add(storeHit);
const HIT_GEO = new THREE.BoxGeometry(.6, .62, .55), HIT_MAT = new THREE.MeshBasicMaterial({ visible: false });
function signTexture(){
  const c = document.createElement('canvas'); c.width = 512; c.height = 72;
  const x = c.getContext('2d');
  x.fillStyle = '#f4f6fb'; x.fillRect(0, 0, 512, 72);
  x.fillStyle = '#2b3060'; x.font = '40px DotGothic16, monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText('SNACKVENTORY', 256, 30);
  x.fillStyle = '#ff5c8a'; x.font = '16px DotGothic16, monospace'; x.fillText('OPEN  24  HOURS', 256, 60);
  const t = new THREE.CanvasTexture(c); t.magFilter = THREE.NearestFilter; t.minFilter = THREE.LinearFilter; t.generateMipmaps = false; return t;
}
const signMat = new THREE.MeshBasicMaterial({ map: signTexture() });
const sign = new THREE.Mesh(new THREE.PlaneGeometry(W + .2, .62), signMat);
sign.position.set(0, H + .46, zF + .17); world.add(sign);
world.add(mesh({ parts: [
  { type:'box', size:[W+.3,.7,.16], pos:[0,H+.45,zF+.08], color:'#e8ebf3' },
  { type:'box', size:[W+.32,.07,.18], pos:[0,H+.09,zF+.09], color:'#ff7aa0' },
  { type:'box', size:[W+.32,.07,.18], pos:[0,H+.02,zF+.09], color:'#5fd3b8' },
]}, matEmit, 21, { shade: 0 }));
world.add(mesh({ parts: [
  { type:'box', size:[.75,1.7,.62], pos:[W/2+.7,.85,zF-.1], color:'#e04a58' },
  { type:'box', size:[.3,.06,.05], pos:[W/2+.7,.25,zF+.22], color:'#2b2e44' },
  { type:'box', size:[.4,.45,.5], pos:[W/2+.5,.22,zF+.7], color:'#5a7bb0' },
  { type:'box', size:[.4,.45,.5], pos:[W/2+.95,.22,zF+.7], color:'#5aa07b' },
  { type:'cylinder', rTop:.16, rBottom:.14, h:.4, seg:6, pos:[-W/2-.4,.2,zF+.5], color:'#3f4460' },
  { type:'cylinder', rTop:.012, rBottom:.012, h:.75, seg:4, pos:[-W/2-.36,.55,zF+.46], rot:[8,0,6], color:'#ff9cc3' },
  { type:'cylinder', rTop:.012, rBottom:.012, h:.75, seg:4, pos:[-W/2-.44,.55,zF+.52], rot:[-6,0,-5], color:'#7fd8ff' },
  { type:'cylinder', rTop:.04, rBottom:.05, h:2.9, seg:5, pos:[-W/2-.95,1.45,zF+.8], color:'#2b2e44' },
  { type:'box', size:[.5,.06,.06], pos:[-W/2-.75,2.9,zF+.8], color:'#2b2e44' },
]}, matLit, 22));
world.add(mesh({ parts: [
  { type:'box', size:[.6,.8,.02], pos:[W/2+.7,1.15,zF+.22], color:'#f4f6ff' },
  ...[0,1,2].flatMap(r => [0,1,2,3].map(k => ({ type:'cylinder', rTop:.04, rBottom:.04, h:.14, seg:5, pos:[W/2+.49+k*.14, .88+r*.26, zF+.25], color:['#ffb36b','#7fd8ff','#9df5a6','#ff7a8a'][(r+k)%4] }))),
  { type:'box', size:[.5,.04,.02], pos:[W/2+.7,.66,zF+.23], color:'#5fd3ff' },
]}, matEmit, 23, { shade: .05 }));
world.add(mesh({ parts: [{ type:'box', size:[.3,.08,.2], pos:[-W/2-.55,2.86,zF+.8], color:'#fff1c4' }] }, matEmit, 24));

// cat
const cat = new THREE.Group(); cat.position.set(-1.2, 0, zF + .95); cat.rotation.y = .5; world.add(cat);
cat.add(mesh({ parts: [
  { type:'sphere', r:.2, seg:6, scale:[1,.85,1.3], pos:[0,.18,0], color:'#3b3a48' },
  { type:'sphere', r:.1, seg:5, scale:[1,1,.6], pos:[0,.17,.2], color:'#e9e6ef' },
  { type:'box', size:[.06,.12,.06], pos:[-.09,.06,.18], color:'#3b3a48' },
  { type:'box', size:[.06,.12,.06], pos:[.09,.06,.18], color:'#3b3a48' },
]}, matLit, 30, { shade: .1 }));
const catHead = new THREE.Group(); catHead.position.set(0, .4, .2); cat.add(catHead);
catHead.add(mesh({ parts: [
  { type:'box', size:[.26,.2,.2], pos:[0,0,0], color:'#3b3a48' },
  { type:'cone', r:.06, h:.1, seg:3, pos:[-.08,.14,0], color:'#3b3a48' },
  { type:'cone', r:.06, h:.1, seg:3, pos:[.08,.14,0], color:'#3b3a48' },
  { type:'box', size:[.08,.04,.03], pos:[0,-.05,.1], color:'#e9e6ef' },
]}, matLit, 31, { shade: .1 }));
const catEyes = mesh({ parts: [{ type:'box', size:[.045,.04,.02], pos:[-.06,.02,.105], color:'#ffe28a' }, { type:'box', size:[.045,.04,.02], pos:[.06,.02,.105], color:'#ffe28a' }] }, matEmit, 32, { shade: 0 });
catHead.add(catEyes);
const tail = []; { let parent = cat;
  for (let i = 0; i < 5; i++){ const g = new THREE.Group(); g.position.set(0, i ? .1 : .14, i ? 0 : -.24); parent.add(g);
    g.add(mesh({ parts: [{ type:'box', size:[.05,.11,.05], pos:[0,.05,0], color: i === 4 ? '#e9e6ef' : '#3b3a48' }] }, matLit, 40 + i)); tail.push(g); parent = g; } }

// distant city
{ const rnd = mulberry32(7), parts = [], wins = [];
  for (let i = 0; i < 46; i++){
    const a = -Math.PI * .95 + rnd() * Math.PI * .9 - Math.PI * .05, r = 26 + rnd() * 14;
    const x = Math.cos(a) * r, z = Math.sin(a) * r - 4, w = 1.5 + rnd() * 3, h = 3 + rnd() * 11, d = 1.5 + rnd() * 2;
    parts.push({ type:'box', size:[w,h,d], pos:[x,-4 + h/2,z], rot:[0, -a * 57.3 + 90, 0], color: rnd() > .5 ? '#1c2142' : '#232850' });
    const n = Math.floor(rnd() * 7);
    for (let k = 0; k < n; k++) wins.push({ type:'box', size:[.3,.4,.3], pos:[x + (rnd() - .5) * w * .7, -3 + rnd() * h * .9, z + (rnd() - .5) * d * .7], color: rnd() > .3 ? '#ffd88a' : '#9fd8ff' });
  }
  const land = [], shore = [];
  for (let k = 0; k <= 30; k++){
    const a = -Math.PI * 1.04 + k / 30 * Math.PI * 1.08, R0 = 35;
    land.push({ type:'box', size:[8.5, 1.0, 24], pos:[Math.cos(a) * R0, -4.4, Math.sin(a) * R0 - 4], rot:[0, -a * 57.3 + 90, 0], color: k % 2 ? '#121530' : '#151936' });
    if (k % 2 === 0) shore.push({ type:'box', size:[.35,.18,.35], pos:[Math.cos(a) * 23.6, -3.85, Math.sin(a) * 23.6 - 4], color: rnd() > .4 ? '#ffcf86' : '#ff8fa8' });
  }
  scene.add(mesh({ parts: land }, matLit, 52, { shade: .06, wobble: .1 }));
  scene.add(mesh({ parts: shore }, matEmit, 53, { shade: 0, wobble: 0 }));
  scene.add(mesh({ parts }, matLit, 50, { shade: .1, wobble: .2 }));
  scene.add(mesh({ parts: wins }, matEmit, 51, { shade: .2, wobble: 0 })); }

// glows
const GT = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'), g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.35, 'rgba(255,255,255,.35)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const glow = (color, size, op, pos, parent = world) => { const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: GT, color, transparent: true, opacity: op, blending: THREE.AdditiveBlending, depthWrite: false })); s.scale.set(size, size * .7, 1); s.position.set(...pos); parent.add(s); return s; };
const storeGlow = glow('#bfe0ff', 9, .28, [0, 1.3, zF + .4]);
glow('#ffd2e2', 6, .22, [0, H + .45, zF + .3]);
const lampGlow = glow('#ffe7a8', 2.2, .5, [-W/2 - .55, 2.75, zF + .85]);
glow('#ff8a96', 1.6, .35, [W/2 + .7, 1.2, zF + .4]);

// water
const WATER_Y = -4.2;
const waterGeo = (() => {

  // one continuous radial grid: fine near the island, coarse out to the horizon
  const rs = [0]; let r = 0; while (r < 34) { r += 1.1; rs.push(r); } while (r < 700) { r *= 1.3; rs.push(r); }
  const SEG = 72, rnd = mulberry32(99), V = [];
  for (let i = 0; i < rs.length; i++){ const row = [];
    for (let j = 0; j < SEG; j++){ const a = j / SEG * Math.PI * 2 + (i % 2) * Math.PI / SEG, jit = rs[i] < 32 ? Math.min(.42, rs[i] * Math.PI * 2 / SEG * .3) : 0;
      row.push([Math.cos(a) * rs[i] + (rnd() - .5) * jit * 2, Math.sin(a) * rs[i] + (rnd() - .5) * jit * 2]); }
    V.push(row); }
  const pos = [];
  const put = q => pos.push(q[0], 0, q[1]);
  for (let i = 0; i < rs.length - 1; i++) for (let j = 0; j < SEG; j++){
    const a = V[i][j], b = V[i][(j + 1) % SEG], c = V[i + 1][j], d = V[i + 1][(j + 1) % SEG];
    put(a); put(c); put(b); put(b); put(c); put(d);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); return g;
})();

const water = new THREE.Mesh(waterGeo, new THREE.ShaderMaterial({
  side: THREE.DoubleSide,
  uniforms: { ...U, uBob: { value: 0 } },
  vertexShader: `uniform vec2 uRes; uniform float uTime; varying vec3 vW; varying vec3 vView; ${SNAP}
    void main(){ vec4 w = modelMatrix * vec4(position,1.0);
      float amp = 1.0 - smoothstep(10.0, 30.0, length(w.xz));
      w.y += (sin(w.x*.55 + uTime*.8)*.11 + sin(w.z*.75 - uTime*1.1)*.09 + sin((w.x+w.z)*1.3 + uTime*1.7)*.03) * amp;
      vW = w.xyz; vec4 mv = viewMatrix * w; vView = mv.xyz; gl_Position = snap(projectionMatrix * mv); }`,
  fragmentShader: `uniform float uTime, uFogNear, uFogFar, uBob, uNight; uniform vec3 uFog, uWDeep, uWSky; varying vec3 vW; varying vec3 vView; ${DITHER}
    vec3 glint(vec3 r, vec3 L, vec3 col, float sharp){ return col * pow(max(dot(r, L), 0.0), sharp); }
    void main(){
      vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); if (n.y < 0.0) n = -n;
      vec3 v = normalize(vW - cameraPosition), r = reflect(v, n);
      vec3 c = mix(uWDeep, uWSky, clamp(r.y * 1.6, 0.0, 1.0)) + uWDeep * (n.x * 1.2);
      float gk = .3 + .7 * uNight;
      c += glint(r, normalize(vec3(0.0, 1.3 + uBob, 2.0) - vW), vec3(.62,.78,1.0), 9.0) * .5 * gk;
      c += glint(r, normalize(vec3(0.0, 3.1 + uBob, 2.2) - vW), vec3(1.0,.5,.7), 22.0) * .35;
      c += glint(r, normalize(vec3(0.0, .06, -1.0)), vec3(1.0,.62,.45), 90.0) * .18 * smoothstep(25.0, 60.0, length(vW.xz));
      c += glint(r, normalize(vec3(-3.3, 2.8 + uBob, 2.6) - vW), vec3(1.0,.82,.45), 26.0) * .55;
      c += glint(r, normalize(vec3(3.0, 1.2 + uBob, 2.3) - vW), vec3(1.0,.4,.45), 26.0) * .3;
      c = mix(c, mix(uFog, uWSky, .6), smoothstep(uFogNear + 6.0, uFogFar + 10.0, -vView.z));
      c += bayer(gl_FragCoord.xy) / 26.0;
      c = floor(clamp(c,0.0,1.0) * 31.0 + 0.5) / 31.0;
      gl_FragColor = vec4(c, 1.0);
    }`,
}));
water.position.y = WATER_Y; water.frustumCulled = false; scene.add(water);

// rain + splashes
const DROPS = 420, RX = 14, RTOP = 9, RZ0 = -10, RZ1 = 10;
const rainPos = new Float32Array(DROPS * 6), rainSpd = new Float32Array(DROPS), rnd = Math.random;
const WX_PRESETS = {
  clear:   { drops: 0,   speed: 10, len: .4,  color: '#a9c2ff', op: .24, near: 14, far: 60, stars: 1 },
  cloudy:  { drops: 0,   speed: 10, len: .4,  color: '#a9c2ff', op: .24, near: 11, far: 48, stars: .15 },
  fog:     { drops: 0,   speed: 10, len: .4,  color: '#a9c2ff', op: .24, near: 3,  far: 24, stars: 0 },
  drizzle: { drops: 90,  speed: 8,  len: .3,  color: '#a9c2ff', op: .2,  near: 11, far: 48, stars: .2 },
  rain:    { drops: 170, speed: 10, len: .4,  color: '#a9c2ff', op: .24, near: 12, far: 52, stars: .4 },
  storm:   { drops: 400, speed: 14, len: .6,  color: '#b9ccff', op: .3,  near: 9,  far: 40, stars: 0 },
  snow:    { drops: 300, speed: 1.4,len: .05, color: '#ffffff', op: .75, near: 10, far: 44, stars: .1 },
};
const WX_ICON = { clear: '✦', cloudy: '☁', fog: '≋', drizzle: '☂', rain: '☂', storm: 'ϟ', snow: '❄' };
const WX = { kind: 'rain', p: WX_PRESETS.rain, fetched: false };
function seedDrop(i, top){ const P = WX.p, x = (rnd() * 2 - 1) * RX, z = RZ0 + rnd() * (RZ1 - RZ0), y = top ? RTOP + rnd() * 2 : WATER_Y + rnd() * (RTOP - WATER_Y); rainPos.set([x, y, z, x + P.len * .12, y + P.len, z], i * 6); rainSpd[i] = P.speed * (.8 + rnd() * .45); }
function setWeather(kind){
  WX.kind = WX_PRESETS[kind] ? kind : 'rain'; WX.p = WX_PRESETS[WX.kind];
  rainMat.color.set(WX.p.color); rainMat.opacity = WX.p.op;
  U.uFogNear.value = WX.p.near; U.uFogFar.value = WX.p.far;
  for (let i = 0; i < DROPS; i++) seedDrop(i, false);
  rainGeo.setDrawRange(0, WX.p.drops * 2);
}
function wmo(c){ c = Number(c);
  if (c <= 1) return 'clear'; if (c <= 3) return 'cloudy'; if (c === 45 || c === 48) return 'fog';
  if (c >= 51 && c <= 57) return 'drizzle'; if ((c >= 61 && c <= 64) || (c >= 80 && c <= 81) || c === 66) return 'rain';
  if (c === 65 || c === 67 || c === 82 || c >= 95) return 'storm'; if ((c >= 71 && c <= 77) || c === 85 || c === 86) return 'snow'; return 'cloudy'; }
async function fetchWeather(g){
  if (!g || MOCK) return;
  try {
    const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${g.lat.toFixed(2)}&longitude=${g.lon.toFixed(2)}&current=weather_code`);
    const d = await r.json(); WX.fetched = true; setWeather(wmo(d?.current?.weather_code));
  } catch {}
}
const rainGeo = new THREE.BufferGeometry(); rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
const rainMat = new THREE.LineBasicMaterial({ color: '#a9c2ff', transparent: true, opacity: .24, depthWrite: false });
const rainLines = new THREE.LineSegments(rainGeo, rainMat); scene.add(rainLines);
const rings = [], ringGeo = new THREE.RingGeometry(.86, 1, 10); ringGeo.rotateX(-Math.PI / 2);
for (let i = 0; i < 24; i++){ const r = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: '#b9cdff', transparent: true, opacity: 0, depthWrite: false })); r.visible = false; scene.add(r); rings.push({ m: r, t: 1 }); }
let ringI = 0;
function splash(x, y, z, size = .5){ const r = rings[ringI++ % rings.length]; r.t = 0; r.size = size; r.m.position.set(x, y + .01, z); r.m.visible = true; }

// sparkle burst for new items
const sparks = [];
for (let i = 0; i < 18; i++){ const s = glow(['#ffe28a','#ff9cc3','#7fd8ff','#c69cff'][i % 4], .35, 0, [0,0,0]); s.visible = false; sparks.push({ s, v: new THREE.Vector3(), t: 1 }); }
function burst(p){ for (const k of sparks){ k.t = 0; k.s.visible = true; k.s.position.copy(p); k.v.set(rnd() - .5, rnd() - .2, rnd() - .5).normalize().multiplyScalar(1.5 + rnd() * 1.5); } }

/* ================= shelf items from your bag ================= */
const ITEM_S = .16;
const geoCache = new Map();
function geoFor(it){
  if (geoCache.has(it.id)) return geoCache.get(it.id);
  let g = buildGeometry(it.model, it.seed ?? hashStr(it.id));
  if (!g) g = buildGeometry(fallbackSpec(['#e8c37a','#c97b4a','#7fb069','#f2e6d0']), 7);
  geoCache.set(it.id, g); return g;
}

let page = 0, holders = [], landingId = null, focusId = null;
const pages = () => Math.max(1, Math.ceil(Store.items.length / PER_PAGE));
function slotPos(k){ const row = Math.floor(k / 6), c = k % 6; return new THREE.Vector3(SH_X[c], SH_Y[2 - row] + .03, SH_Z + .02); }
function makeHolder(it, k, offX){
  const h = new THREE.Group(); const p = slotPos(k);
  h.position.set(p.x + offX, p.y, p.z); h.userData = { tx: p.x, id: it.id, dying: false };
  const m = new THREE.Mesh(geoFor(it), matItem); m.scale.setScalar(ITEM_S);
  const base = (k % 2 ? -.5 : .4); m.rotation.y = base; m.userData = { id: it.id, baseRot: base, k };
  h.add(m);
  const hit = new THREE.Mesh(HIT_GEO, HIT_MAT); hit.position.set(0, .24, 0); hit.userData = { id: it.id }; h.add(hit); h.userData.hit = hit;
  h.add(mesh({ parts: [
    { type:'box', size:[.2,.09,.012], pos:[0,-.06,.285], color:'#ffffff' },
    { type:'box', size:[.2,.022,.014], pos:[0,-.022,.285], color: rar(it.rarity).c === '#c9d3ff' ? (k % 2 ? '#5fd3b8' : '#ff7aa0') : rar(it.rarity).c },
  ]}, matEmit, 300 + k, { shade: 0 }));
  h.visible = it.id !== landingId;
  world.add(h); return h;
}

function layout(dir = 0){
  const items = Store.items, n = pages();
  page = clamp(page, 0, n - 1);
  for (const h of holders){ if (dir){ h.userData.tx = h.position.x - dir * 4.6; h.userData.dying = true; } else { world.remove(h); } }
  holders = holders.filter(h => h.userData.dying);
  items.slice(page * PER_PAGE, page * PER_PAGE + PER_PAGE).forEach((it, k) => holders.push(makeHolder(it, k, dir * 4.6)));
  $('#pageLbl').textContent = `SHELF ${page + 1}/${n}`;
  $('#prev').disabled = page === 0; $('#next').disabled = page >= n - 1;
  $('#count').textContent = String(items.length).padStart(2, '0') + ' ITEM' + (items.length === 1 ? '' : 'S');
  if (mode === 'idle' || mode === 'shelf') idleText();
}

function turnPage(d){ const n = pages(); if (page + d < 0 || page + d >= n || (mode !== 'idle' && mode !== 'shelf')) return; page += d; layout(d); blip([440, 660]); }
$('#prev').onclick = () => turnPage(-1); $('#next').onclick = () => turnPage(1);
Store.onChange = () => {
  if (mode === 'item' && !Store.items.find(i => i.id === focusId)) setMode(returnTo);
  const known = new Set(Store.items.map(i => i.id)); for (const k of geoCache.keys()) if (!known.has(k)) geoCache.delete(k);
  layout(0);
  if (mode === 'item') fillItem();
};

/* ================= panel modes ================= */
let mode = 'idle', returnTo = 'idle';
function setMode(m){
  if (m === 'item' && (mode === 'shelf' || mode === 'idle')) returnTo = mode;
  if ((mode === 'shelf' || mode === 'item' || mode === 'landing') && m === 'idle') cameFromClose = true;
  mode = m;
  front.visible = !(m === 'shelf' || m === 'item');
  for (const [id, mm] of [['#sSetup','setup'],['#sCook','cook'],['#sNew','new'],['#sItem','item'],['#sMenu','menu']]) $(id).classList.toggle('on', mm === m);
  $('#back').classList.toggle('on', m === 'item' || m === 'shelf');
  const free = m === 'idle' || m === 'shelf';
  $('#panel').style.display = (free || m === 'landing') ? 'none' : 'block';
  $('#top').style.visibility = m === 'setup' || m === 'menu' ? 'hidden' : 'visible';
  $('#dock').style.display = free ? 'flex' : 'none';
  closePick();
  $('#nav').style.display = (free && pages() > 1) ? 'flex' : 'none';
  if (m === 'idle' || m === 'shelf'){ focusId = null; idleText(); }
}
function closePick(){ $('#pick').classList.remove('on'); $('#fab').setAttribute('aria-expanded', 'false'); }
$('#fab').onclick = e => { e.stopPropagation(); startAudio(); if (!MOCK && !Key.value){ setMode('setup'); return; } const on = !$('#pick').classList.contains('on'); $('#pick').classList.toggle('on', on); $('#fab').setAttribute('aria-expanded', String(on)); };
document.addEventListener('pointerdown', e => { if (!e.target.closest('#dock')) closePick(); });
function idleText(){ if (mode === 'idle' || mode === 'shelf') $('#nav').style.display = pages() > 1 ? 'flex' : 'none'; }

/* ---------- item detail ---------- */
function curItem(){ return Store.items.find(i => i.id === focusId); }
function select(id){ focusId = id; setMode('item'); fillItem(); blip([660, 990]); }
function fillItem(){
  const it = curItem(); if (!it) return;
  $('#iName').value = it.name || '';
  const r = rar(it.rarity), d = new Date(it.createdAt || Date.now());
  $('#iRar').textContent = `★ ${r.label} · ${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase()} · ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}${it.weather ? ' · ' + (WX_ICON[it.weather] || '') + ' ' + it.weather.toUpperCase() : ''}`;
  $('#iRar').style.color = r.c;
  $('#iFlav').textContent = it.flavor || '';
  $('#iPlace').value = it.place || ''; $('#iOsm').classList.toggle('hide', !it.placeOSM);
  const mp = $('#iMap');
  if (it.lat != null && it.lon != null){ mp.href = `https://maps.apple.com/?ll=${it.lat},${it.lon}&q=${encodeURIComponent(it.place || it.name || 'Snack')}`; mp.textContent = 'MAP ▸'; mp.style.display = ''; }
  else { mp.removeAttribute('href'); mp.textContent = ''; mp.style.display = 'none'; }
  const box = $('#iStars'); box.innerHTML = '';
  for (let i = 1; i <= 5; i++){ const b = document.createElement('button'); b.textContent = '★'; b.className = i <= (it.rating || 0) ? 'on' : ''; b.setAttribute('aria-label', i + ' star' + (i > 1 ? 's' : ''));
    b.onclick = () => { const v = it.rating === i ? 0 : i; blip([440 + i * 110]); Store.update(it.id, { rating: v }); }; box.append(b); }
  $('#iBtns').style.display = 'flex'; $('#iConfirm').style.display = 'none';
}

$('#back').onclick = () => { setMode(mode === 'item' ? returnTo : 'idle'); blip([660, 440]); };
$('#iName').addEventListener('change', e => {
  const it = curItem(); if (!it) return; const v = e.target.value.trim().slice(0, 40) || it.name; e.target.value = v;
  if (v === it.name) return;
  Store.update(it.id, { name: v, nameEdited: true });
  refreshFlavor(it.id, v);
});

const cleanName = n => String(n).replace(/["\\\n\r]/g, '').slice(0, 40);
async function refreshFlavor(id, name){
  if (!MOCK && !Key.value) return;
  if (focusId === id) $('#iFlav').textContent = 'rewriting description...';
  try {
    let flavor;
    if (MOCK){ await sleep(600); flavor = 'Freshly renamed. Tastes like a new identity.'; }
    else {
      const out = await claude(QUICK_MODEL, [{ type: 'text', text: `Write a playful one-line video-game item description for a food or drink item called "${cleanName(name)}", in the style of "Restores 80 HP and all of your rainy-day morale." Max 80 characters, no emoji. Reply with only JSON: {"flavor": "..."}` }], 1500);
      flavor = extractJSON(out)?.flavor;
    }
    if (flavor) await Store.update(id, { flavor: String(flavor).slice(0, 120) });
  } catch (e) { if (e?.code === 'bad_key') keyRejected(); }
  if (focusId === id) fillItem();
}

$('#iPlace').addEventListener('change', e => { const it = curItem(); if (it){ Store.update(it.id, { place: e.target.value.trim().slice(0, 80), placeOSM: false }); $('#iOsm').classList.add('hide'); } });
$('#iPhoto').onclick = async () => { const it = curItem(); if (!it) return; const ph = await Store.photo(it); if (!ph) return toast('NO PHOTO SAVED'); $('#pvImg').src = ph; $('#photoView').classList.add('on'); };
$('#photoView').onclick = () => $('#photoView').classList.remove('on');
$('#iDel').onclick = () => { $('#iBtns').style.display = 'none'; $('#iConfirm').style.display = 'flex'; };
$('#iNo').onclick = () => { $('#iBtns').style.display = 'flex'; $('#iConfirm').style.display = 'none'; };
$('#iYes').onclick = () => { const it = curItem(); setMode(returnTo); if (it){ Store.remove(it.id); toast('ITEM RELEASED'); } };
$('#iRemake').onclick = async () => {
  const it = curItem(); if (!it || busy) return;
  busy = true; const b = $('#iRemake'); b.textContent = 'SCULPTING...'; b.disabled = true;
  try {
    const ph = await Store.photo(it); if (!ph) throw { code: 'no_photo' };
    const img = new Image(); img.src = ph; await img.decode();
    const spec = await sculpt(await toBlob(drawSquare(img, 360), .9), undefined, it.nameEdited ? it.name : null);
    const patch = { model: { parts: spec.parts }, seed: Math.floor(Math.random() * 1e9) };
    if (it.name === 'Mystery Snack' && str(spec.name, 40)) Object.assign(patch, { name: str(spec.name, 40), flavor: str(spec.flavor, 120), rarity: okRar(spec.rarity) ? spec.rarity : 'common' });
    geoCache.delete(it.id); await Store.update(it.id, patch); blip([523, 784, 1047]);
  } catch (e) {
    if (e?.code === 'bad_key') keyRejected();
    else toast(e?.code === 'no_photo' ? 'NO PHOTO SAVED FOR THIS ONE' : e?.code === 'no_key' ? 'ADD YOUR API KEY FIRST' : errText(e).replace(' · TRY REMAKE LATER', ''));
  }
  finally { busy = false; b.textContent = 'REMAKE'; b.disabled = false; }
};

/* ================= photo -> Claude -> new item ================= */
async function loadBitmap(file){
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch {
    const url = URL.createObjectURL(file);
    const img = new Image(); img.src = url; await img.decode(); URL.revokeObjectURL(url); return img;
  }
}
function drawSquare(src, size, crop = true){
  const w = src.width, h = src.height;
  const c = document.createElement('canvas');
  if (crop){
    const s = Math.min(w, h); c.width = c.height = size;
    c.getContext('2d').drawImage(src, (w - s) / 2, (h - s) / 2, s, s, 0, 0, size, size);
  } else {
    const k = Math.min(1, size / Math.max(w, h)); c.width = Math.round(w * k); c.height = Math.round(h * k);
    c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  }
  return c;
}
const toBlob = (c, q = .85) => new Promise(r => c.toBlob(r, 'image/jpeg', q));
function palette(canvas){
  const s = drawSquare(canvas, 24); const d = s.getContext('2d').getImageData(0, 0, 24, 24).data;
  const px = [];
  for (let y = 4; y < 20; y++) for (let x = 4; x < 20; x++){ const i = (y * 24 + x) * 4; px.push([d[i], d[i+1], d[i+2]]); }
  let cs = [px[0], px[60], px[130], px[200]].map(p => p.slice());
  for (let it = 0; it < 6; it++){
    const acc = cs.map(() => [0,0,0,0]);
    for (const p of px){ let b = 0, bd = 1e9; cs.forEach((c, k) => { const dd = (c[0]-p[0])**2 + (c[1]-p[1])**2 + (c[2]-p[2])**2; if (dd < bd){ bd = dd; b = k; } }); const a = acc[b]; a[0] += p[0]; a[1] += p[1]; a[2] += p[2]; a[3]++; }
    cs = cs.map((c, k) => acc[k][3] ? [acc[k][0]/acc[k][3], acc[k][1]/acc[k][3], acc[k][2]/acc[k][3]] : c);
  }
  return cs.map(c => '#' + c.map(v => Math.round(clamp(v * 1.08, 0, 255)).toString(16).padStart(2, '0')).join(''));
}
async function readGPS(file){
  try {
    const buf = await file.slice(0, 256 * 1024).arrayBuffer(); const v = new DataView(buf);
    if (v.getUint16(0) !== 0xFFD8) return null;
    let off = 2;
    while (off < v.byteLength - 10){
      const mk = v.getUint16(off), len = v.getUint16(off + 2);
      if (mk === 0xFFE1 && v.getUint32(off + 4) === 0x45786966){
        const t = off + 10, le = v.getUint16(t) === 0x4949;
        const g16 = o => v.getUint16(o, le), g32 = o => v.getUint32(o, le);
        const ifd = t + g32(t + 4); let gps = 0;
        for (let i = 0; i < g16(ifd); i++){ const e = ifd + 2 + i * 12; if (g16(e) === 0x8825) gps = t + g32(e + 8); }
        if (!gps) return null;
        const tags = {};
        for (let i = 0; i < g16(gps); i++){
          const e = gps + 2 + i * 12, tag = g16(e), type = g16(e + 2), cnt = g32(e + 4);
          if (type === 2) tags[tag] = String.fromCharCode(v.getUint8(e + 8));
          else if (type === 5){ const o = t + g32(e + 8); const a = []; for (let k = 0; k < cnt; k++) a.push(g32(o + k*8) / g32(o + k*8 + 4)); tags[tag] = a; }
        }
        const dms = a => a && a.length === 3 ? a[0] + a[1] / 60 + a[2] / 3600 : null;
        let lat = dms(tags[2]), lon = dms(tags[4]);
        if (lat == null || lon == null || !isFinite(lat) || !isFinite(lon)) return null;
        if (tags[1] === 'S') lat = -lat; if (tags[3] === 'W') lon = -lon;
        return { lat: +lat.toFixed(5), lon: +lon.toFixed(5) };
      }
      if ((mk & 0xFF00) !== 0xFF00) break;
      off += 2 + len;
    }
  } catch {}
  return null;
}



const PROMPT = `You are the model-maker for a cute food-diary game. The photo shows food or drink someone is having right now. Sculpt a tiny low-poly 3D model of THIS specific dish: match its real colors, vessel, toppings and arrangement, so the model feels unique to this photo (two different bowls of ramen should look different).

Reply with ONLY one JSON object:
{"name": "2-4 word specific name, Title Case", "emoji": "one emoji", "flavor": "one playful video-game item description, max 80 chars", "rarity": "common|uncommon|rare|epic|legendary", "parts": [ ... ]}

Rarity: everyday staples are common; nicer or less usual food uncommon/rare; special-occasion, fancy or unusual food epic; truly extraordinary legendary.

Coordinates: y is up, the model sits on y=0, centered at x=z=0, within x,z in [-1,1] and y in [0,1.6]. rot is degrees [x,y,z] (optional). color is "#rrggbb". At most 28 parts (a scatter counts as one).
Part types:
- {"type":"box","size":[w,h,d],"pos":[x,y,z],"rot":[..],"color":".."}   (pos = center)
- {"type":"cylinder","rTop":n,"rBottom":n,"h":n,"seg":3-12,"pos":[..],"rot":[..],"color":".."}   (pos = center)
- {"type":"cone","r":n,"h":n,"seg":3-12,"pos":[..],"rot":[..],"color":".."}
- {"type":"sphere","r":n,"seg":4-8,"scale":[x,y,z],"pos":[..],"rot":[..],"color":".."}   (scale optional, for blobs/ovals/patties)
- {"type":"torus","r":n,"tube":n,"seg":5-10,"pos":[..],"rot":[..],"color":".."}   (flat in the XZ plane; donuts, rims, noodle coils)
- {"type":"lathe","profile":[[radius,y],...],"seg":6-14,"pos":[..],"color":".."}   (bowls, plates, cups, glasses; profile runs bottom to top; for an open bowl or cup go up the outside wall and back down the inside, ending just above the bottom)
- {"type":"scatter","shape":"sphere|box|cylinder","size":n,"count":3-40,"radius":n,"y":n,"center":[x,z],"colors":[".."],"stretch":[x,y,z]}   (sprinkle small pieces in a disc: sesame, peas, rice, crumbs, sprinkles, boba, herbs; center and stretch optional)

Style: chunky and cute, readable as a 64-pixel icon, PS1-era low segment counts. Exaggerate the features that make this dish recognizable (stacked burger layers, toppings visible on top of a bowl, straw and ice in a drink). Use colors from the photo, slightly saturated. Contents should sit inside or on their vessel, not float.

Example (abridged) for a bowl of ramen:
{"name":"Shoyu Ramen","emoji":"🍜","flavor":"Restores 80 HP and all of your rainy-day morale.","rarity":"uncommon","parts":[{"type":"lathe","profile":[[0.35,0],[0.55,0.05],[0.85,0.45],[0.9,0.5],[0.8,0.48],[0.5,0.12],[0.3,0.08]],"seg":10,"pos":[0,0,0],"color":"#e9e2d6"},{"type":"cylinder","rTop":0.8,"rBottom":0.8,"h":0.04,"seg":10,"pos":[0,0.4,0],"color":"#b5652d"},{"type":"torus","r":0.35,"tube":0.07,"seg":7,"pos":[0.1,0.43,0],"color":"#f3d27a"},{"type":"sphere","r":0.16,"seg":6,"scale":[1,0.6,1],"pos":[-0.35,0.47,0.2],"color":"#ffffff"},{"type":"cylinder","rTop":0.09,"rBottom":0.09,"h":0.02,"seg":6,"pos":[-0.35,0.53,0.2],"color":"#ffb22e"},{"type":"box","size":[0.35,0.04,0.3],"pos":[0.3,0.46,-0.3],"rot":[0,25,8],"color":"#c98b6a"},{"type":"scatter","shape":"cylinder","size":0.05,"count":14,"radius":0.6,"y":0.46,"colors":["#5fae4a","#7cc35c"]}]}

If the photo has no food or drink, sculpt the main object anyway, give it a funny "inedible" item name, and make it legendary.`;



function fallbackSpec(pal){
  const [a, b, c, d] = pal.length >= 4 ? pal : ['#e8c37a', '#c97b4a', '#7fb069', '#f2e6d0'];
  return { parts: [
    { type:'lathe', profile:[[0,0],[0.85,0],[0.95,0.06],[0.9,0.09],[0,0.07]], seg:12, pos:[0,0,0], color:'#f6f1ea' },
    { type:'sphere', r:0.55, seg:7, scale:[1,0.62,1], pos:[0,0.3,0], color:a },
    { type:'sphere', r:0.22, seg:5, pos:[0.32,0.55,0.12], color:b },
    { type:'sphere', r:0.18, seg:5, pos:[-0.28,0.5,-0.2], color:c },
    { type:'scatter', shape:'sphere', size:0.07, count:12, radius:0.45, y:0.62, colors:[d, b] },
  ]};
}


async function blobToB64(blob){ const b = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); }
const MOCK_SPEC = { name: 'Test Bottle', emoji: '\u{1F4A7}', flavor: 'Restores 10 HP. Very hydrating.', rarity: 'common', parts: [
  { type: 'cylinder', rTop: .3, rBottom: .35, h: 1.4, seg: 8, pos: [0, .7, 0], color: '#9fd8ff' },
  { type: 'cylinder', rTop: .15, rBottom: .15, h: .25, seg: 8, pos: [0, 1.5, 0], color: '#3d6fd9' },
  { type: 'cylinder', rTop: .36, rBottom: .36, h: .4, seg: 8, pos: [0, .7, 0], color: '#ffffff' } ] };
async function sculpt(blob, signal, hint){
  if (MOCK){ await sleep(1500); if (signal?.aborted) throw { code: 'cancelled' }; return structuredClone(MOCK_SPEC); }
  const clean = hint ? cleanName(hint) : '';
  const text = PROMPT + (clean ? `\n\nThe person says this is "${clean}". Trust that, sculpt it as that, and use it as "name".` : '');
  const out = await claude(SCULPT_MODEL, [
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await blobToB64(blob) } },
    { type: 'text', text }], 8000, signal);
  const spec = extractJSON(out);
  if (!spec || !Array.isArray(spec.parts) || !spec.parts.length) throw { code: 'bad_model' };
  spec.parts = cleanJSON(spec.parts);  // same scrub imports get
  return spec;
}

const COOK = ['reading the plate...', 'counting triangles...', 'lowering the poly count...', 'mixing 15-bit colors...', 'adding a little wobble...', 'wrapping for the shelf...'];
let busy = false, abortCtl = null, flyer = null, flyState = null;
$('#camIn').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) capture(f); };
$('#libIn').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) capture(f); };
$('#camIn').addEventListener('change', closePick); $('#libIn').addEventListener('change', closePick);
$('#cancel').onclick = () => abortCtl && abortCtl.abort();

async function capture(file){
  if (busy || (mode !== 'idle' && mode !== 'shelf')) return; busy = true;
  let msgT;
  try {
    const bmp = await loadBitmap(file);
    const big = drawSquare(bmp, 1024, false), blob = await toBlob(big, .85);
    const thumb = drawSquare(bmp, 360).toDataURL('image/jpeg', .72), pal = palette(big), exif = await readGPS(file);
    const geoP = (exif ? Promise.resolve(exif) : Geo.get()).then(async g => ({ g, place: await lookupPlace(g) }));
    $('#cookImg').src = thumb; $('#scanImg').src = drawSquare(bmp, 96).toDataURL('image/png'); $('#scanCard').classList.remove('out'); $('#scanCard').classList.add('on'); setMode('cook'); blip([392, 523]);
    let mi = 0; $('#cookMsg').textContent = COOK[0];
    msgT = setInterval(() => { mi = (mi + 1) % COOK.length; $('#cookMsg').textContent = COOK[mi]; }, 1800);
    abortCtl = new AbortController();
    let spec, note = null;
    try { spec = await sculpt(blob, abortCtl.signal); }
    catch (e) {
      if (e?.code === 'cancelled'){ hideScan(); setMode('idle'); return; }
      if (e?.code === 'bad_key'){ hideScan(); keyRejected(); return; }
      if (e?.code === 'no_key'){ hideScan(); Key.forget(); setMode('setup'); toast('ADD YOUR API KEY FIRST', 4000); return; }

      // connection/credit/capacity problems aren't about this photo, say so and keep nothing
      if (STOP_CODES.includes(e?.code)){ hideScan(); setMode('idle'); toast(stopText(e), 4500); return; }
      note = errText(e);
      spec = { name: 'Mystery Snack', flavor: 'Nobody knows what it is. Delicious anyway.', rarity: 'common', ...fallbackSpec(pal) };
    }
    const { g: gps, place } = await Promise.race([geoP, sleep(4000).then(() => ({ g: null, place: '' }))]);
    if (abortCtl.signal.aborted){ hideScan(); setMode('idle'); return; }
    if (gps && !WX.fetched) await Promise.race([fetchWeather(gps), sleep(2500)]);
    clearInterval(msgT);
    if (note) toast(note, 4000);
    const item = { id: newId(), seed: Math.floor(Math.random() * 1e9), createdAt: Date.now(),
      name: str(spec.name, 40) || 'Mystery Snack', emoji: str(spec.emoji, 4), flavor: str(spec.flavor, 120),
      rarity: okRar(spec.rarity) ? spec.rarity : 'common', model: { parts: spec.parts }, photo: thumb, place, placeOSM: !!place, lat: gps?.lat ?? null, lon: gps?.lon ?? null, rating: 0, weather: WX.fetched ? WX.kind : null };
    await reveal(item);
  } catch (e) { console.error(e); toast('SOMETHING WENT WRONG WITH THAT PHOTO'); hideScan(); setMode('idle'); }
  finally { clearInterval(msgT); busy = false; abortCtl = null; }
}

function hideScan(pop){ const c = $('#scanCard'); if (pop){ c.classList.add('out'); setTimeout(() => c.classList.remove('on', 'out'), 450); } else c.classList.remove('on', 'out'); }
async function reveal(item){
  hideScan(true);

  // pop out in front of the door
  flyer = new THREE.Group();
  const m = new THREE.Mesh(geoFor(item), matItem); m.position.y = -.95; flyer.add(m);
  flyer.position.set(0, 1.25, zF + 1.4); flyer.scale.setScalar(.001); world.add(flyer);
  flyState = { phase: 'pop', t: 0 };
  burst(flyer.position); blip([392, 523, 784, 1047, 1319]);
  const r = rar(item.rarity);
  $('#nName').value = item.name; $('#nRar').textContent = '★ ' + r.label; $('#nRar').style.color = r.c;
  $('#nFlav').textContent = item.flavor; $('#nPlace').value = item.place || ''; $('#nGps').textContent = item.lat != null ? '◉' : '';
  $('#nOsm').classList.toggle('hide', !item.placeOSM);
  $('#nPlace').oninput = () => $('#nOsm').classList.toggle('hide', !(item.placeOSM && $('#nPlace').value.trim() === item.place));
  setMode('new');
  await new Promise(res => { $('#collect').onclick = () => { $('#collect').onclick = null; res(); }; });
  const typed = $('#nPlace').value.trim().slice(0, 80); item.placeOSM = item.placeOSM && typed === item.place; item.place = typed; $('#nPlace').blur(); $('#nName').blur();
  const nn = $('#nName').value.trim().slice(0, 40); const renamed = nn && nn !== item.name;
  if (renamed){ item.name = nn; item.nameEdited = true; }

  // save, jump to the first shelf, fly into slot 0
  landingId = item.id; page = 0;
  await Store.add(item);
  const target = slotPos(0);
  flyState = { phase: 'fly', t: 0, from: flyer.position.clone(), to: target, s0: flyer.scale.x };
  setMode('landing');
  await new Promise(res => flyState.done = res);
  world.remove(flyer); flyer = null; flyState = null;
  landingId = null;
  const h = holders.find(h => h.userData.id === item.id); if (h){ h.visible = true; h.scale.setScalar(1.6); }
  const wp = slotPos(0); world.localToWorld(wp); burst(world.worldToLocal(wp.clone()));
  blip([1047, 1568]);
  setMode('idle');
  if (renamed) refreshFlavor(item.id, item.name);
}

/* ================= input: orbit, tap, swipe ================= */
let yaw = -.5, pitch = .3, dist = 26, tYaw = -.22, tPitch = .17;
const HOME = () => innerWidth < innerHeight ? 21 : 14;
let tDist = HOME();
const lookAt = new THREE.Vector3(0, -.2, 0), tLook = new THREE.Vector3(), camPos = new THREE.Vector3(), tmp = new THREE.Vector3();
let drag = null; const pts = new Map(); let pinch0 = 0, pinchDist0 = 0;

canvas.addEventListener('pointerdown', e => {
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size === 2){ const [a, b] = [...pts.values()]; pinch0 = Math.hypot(a.x - b.x, a.y - b.y); pinchDist0 = tDist; drag = null; return; }
  drag = { x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, t0: performance.now(), yaw0: tYaw, moved: 0 }; canvas.setPointerCapture(e.pointerId); startAudio(); });

canvas.addEventListener('pointermove', e => {
  if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size === 2){ if (mode === 'idle' && pinch0){ const [a, b] = [...pts.values()]; tDist = clamp(pinchDist0 * pinch0 / Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), 7, 26); } return; }
  if (!drag) return;
  const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.moved += Math.abs(dx) + Math.abs(dy); drag.x = e.clientX; drag.y = e.clientY;
  if (mode !== 'idle') return;
  tYaw = clamp(tYaw - dx * .006, -.95, .95); tPitch = clamp(tPitch + dy * .004, -.05, .55);
});

const endPt = e => { pts.delete(e.pointerId); if (pts.size < 2) pinch0 = 0; };

canvas.addEventListener('pointercancel', e => { endPt(e); drag = null; });

canvas.addEventListener('pointerup', e => {
  endPt(e);
  if (!drag) return;
  const dx = e.clientX - drag.x0, dy = e.clientY - drag.y0, dt = performance.now() - drag.t0;
  if (drag.moved < 14) tap(e.clientX, e.clientY);
  else if ((mode === 'idle' || mode === 'shelf') && dt < 400 && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && pages() > 1){ tYaw = drag.yaw0; turnPage(dx < 0 ? 1 : -1); }
  drag = null;
});

canvas.addEventListener('wheel', e => { if (mode === 'idle') tDist = clamp(tDist + e.deltaY * .01, 9, 26); }, { passive: true });
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();

function tap(x, y){
  if (mode !== 'idle' && mode !== 'item' && mode !== 'shelf') return;
  ndc.set(x / innerWidth * 2 - 1, -(y / innerHeight) * 2 + 1); ray.setFromCamera(ndc, cam);
  const targets = holders.filter(h => !h.userData.dying && h.visible).map(h => h.userData.hit);
  const hit = ray.intersectObjects(targets, false)[0];
  if (hit && mode !== 'idle') return select(hit.object.userData.id);
  if (mode === 'idle' && ray.intersectObject(storeHit, false).length){ setMode('shelf'); blip([523, 784]); return; }
  if (mode === 'item'){ setMode(returnTo); blip([660, 440]); }
}

/* ================= sound ================= */
let ac = null, soundOn = false;
function startAudio(){
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}
  if (ac){ if (ac.state !== 'running') ac.resume().catch(() => {}); return; }
  try {
    ac = new (window.AudioContext || window.webkitAudioContext)();
    const b = ac.createBuffer(1, 1, 22050), src = ac.createBufferSource(); src.buffer = b; src.connect(ac.destination); src.start(0);
    if (ac.state !== 'running') ac.resume().catch(() => {});
  } catch {}
}
document.addEventListener('touchend', startAudio, { passive: true });
document.addEventListener('click', startAudio);


const SPK = '<rect x="1" y="4" width="3" height="4" fill="CC"/><rect x="4" y="3" width="1" height="6" fill="CC"/><rect x="5" y="2" width="1" height="8" fill="CC"/><rect x="6" y="1" width="1" height="10" fill="CC"/>';
function setSound(on){
  soundOn = on; const b = $('#snd');
  b.innerHTML = `<svg width="18" height="16" viewBox="0 0 14 12" shape-rendering="crispEdges" aria-hidden="true">${SPK.replace(/CC/g, on ? '#ffe28a' : '#aab4e6')}${on
    ? '<rect x="9" y="4" width="1" height="4" fill="#ffe28a"/><rect x="11" y="2" width="1" height="8" fill="#ffe28a"/>'
    : '<rect x="9" y="4" width="1" height="1" fill="#aab4e6"/><rect x="10" y="5" width="1" height="1" fill="#aab4e6"/><rect x="11" y="6" width="1" height="1" fill="#aab4e6"/><rect x="11" y="4" width="1" height="1" fill="#aab4e6"/><rect x="9" y="6" width="1" height="1" fill="#aab4e6"/>'}</svg>`;
  b.setAttribute('aria-label', on ? 'Sound on' : 'Sound off'); b.setAttribute('aria-pressed', String(on));
  try { localStorage.setItem('snd', on ? '1' : '0'); } catch {}
}
$('#snd').onclick = () => { startAudio(); setSound(!soundOn); if (soundOn) blip([660, 880]); };
try { setSound(localStorage.getItem('snd') !== '0'); } catch { setSound(true); }
function blip(fs){ if (!ac || !soundOn) return; let t = ac.currentTime + .01; for (const f of fs){ const o = ac.createOscillator(), g = ac.createGain(); o.type = 'square'; o.frequency.value = f; g.gain.setValueAtTime(.035, t); g.gain.exponentialRampToValueAtTime(.0001, t + .12); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .13); t += .07; } }

// always dusk
const TOD = { night: .8 };
FOG.set('#221b40'); U.uLight.value = .8; U.uNight.value = TOD.night;
U.uWDeep.value.set('#040a20'); U.uWSky.value.set('#26366a');
$('#sky').style.background = 'linear-gradient(180deg,#03040f 0%,#0c0d2a 16%,#211a45 27%,#4a2a5e 35%,#87406a 40%,#c96a64 44%,#e3975f 47%,#5e3a5c 53%,#100e24 100%)';
$('#vig').style.opacity = 1;

const stars = (() => { const n = 260, p = new Float32Array(n * 3), r = mulberry32(5);
  for (let i = 0; i < n; i++){ const a = r() * 6.283, e = .12 + r() * 1.3, R = 70; p.set([Math.cos(a) * Math.cos(e) * R, Math.sin(e) * R - 4, Math.sin(a) * Math.cos(e) * R], i * 3); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
  const m = new THREE.Points(g, new THREE.PointsMaterial({ color: '#dfe6ff', size: 2, sizeAttenuation: false, transparent: true, opacity: .8, depthWrite: false, fog: false }));
  scene.add(m); return m; })();
glow('#ff9a62', 110, .38, [0, -3.6, -55], scene); glow('#ff6f8f', 60, .22, [-22, -2, -50], scene);
function tick(){ const d = new Date(); $('#clock').textContent = `${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }).toUpperCase()} · ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
tick(); setInterval(tick, 20000);

/* ================= loop ================= */
let cameFromClose = false, flashT = 8;
function flash(){ const f = $('#flash'); f.style.transition = 'none'; f.style.opacity = .55; requestAnimationFrame(() => { f.style.transition = 'opacity .6s'; f.style.opacity = 0; }); }
let last = performance.now() / 1000, flick = 0, blinkT = 3, running = true;
const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const outBack = t => { const c = 1.70158; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
function frame(){
  if (!running) return;
  const t = performance.now() / 1000, dt = Math.min(.05, t - last); last = t;
  U.uTime.value = t;
  world.position.y = Math.sin(t * .55) * .14; water.material.uniforms.uBob.value = world.position.y;
  world.rotation.z = Math.sin(t * .4) * .012; world.rotation.x = Math.sin(t * .33) * .01;

  flick -= dt;
  if (flick < 0){ flick = rnd() < .12 ? .05 + rnd() * .1 : .4 + rnd() * 2.5; matFlicker.uniforms.uBright.value = rnd() < .5 ? .35 : 1; }
  storeGlow.material.opacity = (.26 + Math.sin(t * 2.1) * .02) * (.35 + .65 * TOD.night);
  lampGlow.material.opacity = (.45 + Math.sin(t * 7) * .03 + (rnd() < .01 ? -.3 : 0)) * TOD.night;
  stars.material.opacity = TOD.night * .85 * WX.p.stars;
  if (WX.kind === 'storm'){ flashT -= dt; if (flashT < 0){ flashT = 6 + rnd() * 10; flash(); } }

  tail.forEach((g, i) => { g.rotation.x = -.35 - i * .05 + Math.sin(t * 1.8 - i * .5) * .12; g.rotation.z = Math.sin(t * 1.3 - i * .6) * .35; });
  catHead.rotation.y = flyer ? Math.atan2(flyer.position.x - cat.position.x, flyer.position.z - cat.position.z) - cat.rotation.y : Math.sin(t * .37) * .5;
  catHead.rotation.x = Math.sin(t * .23) * .1;
  blinkT -= dt; catEyes.scale.y = blinkT < .12 ? .15 : 1; if (blinkT < 0) blinkT = 2 + rnd() * 4;

  // shelf items: page slide, idle sway, focus lift
  for (const h of holders){
    h.position.x += (h.userData.tx - h.position.x) * .14;
    if (h.scale.x !== 1) h.scale.setScalar(h.scale.x + (1 - h.scale.x) * .15);
    const m = h.children[0], f = focusId === h.userData.id;
    m.position.y += ((f ? .1 : 0) - m.position.y) * .12;
    if (f) m.rotation.y += dt * .55; else m.rotation.y += (m.userData.baseRot + Math.sin(t * .8 + m.userData.k) * .08 - m.rotation.y) * .05;
    const s = f ? ITEM_S * 1.3 : ITEM_S; m.scale.setScalar(m.scale.x + (s - m.scale.x) * .12);
  }
  holders = holders.filter(h => { if (h.userData.dying && Math.abs(h.position.x - h.userData.tx) < .05){ world.remove(h); return false; } return true; });

  // the new item
  if (flyer && flyState){
    flyState.t += dt;
    if (flyState.phase === 'pop'){
      const k = clamp(flyState.t / .9, 0, 1);
      flyer.scale.setScalar(Math.max(.001, outBack(k) * .55));
      flyer.rotation.y = (1 - k) * Math.PI * 4 + t * .9;
      flyer.position.y = 1.25 + Math.sin(t * 2.2) * .06 + (1 - k) * -.6;
    } else if (flyState.phase === 'fly'){
      const k = clamp(flyState.t / 1.1, 0, 1), e = ease(k), a = flyState.from, b = flyState.to;
      const c = new THREE.Vector3((a.x + b.x) / 2, Math.max(a.y, b.y) + 1.1, (a.z + b.z) / 2 + .4);
      flyer.position.set((1-e)*(1-e)*a.x + 2*(1-e)*e*c.x + e*e*b.x, (1-e)*(1-e)*a.y + 2*(1-e)*e*c.y + e*e*b.y, (1-e)*(1-e)*a.z + 2*(1-e)*e*c.z + e*e*b.z);
      const s = flyState.s0 + (ITEM_S - flyState.s0) * e; flyer.scale.setScalar(s);
      flyer.children[0].position.y = -.95 * (1 - e);  // pivot drops to the base as it lands
      flyer.rotation.y += dt * 6 * (1 - e) + dt;
      if (k >= 1 && flyState.done){ const d = flyState.done; flyState.done = null; d(); }
    }
  }
  for (const k of sparks){ if (!k.s.visible) continue; k.t += dt * 1.4; k.s.position.addScaledVector(k.v, dt); k.v.y -= dt * 1.2; k.s.material.opacity = (1 - k.t) * .9; if (k.t >= 1) k.s.visible = false; }

  // rain
  const roofY = H + world.position.y;
  const ND = WX.p.drops, snowy = WX.kind === 'snow';
  for (let i = 0; i < ND; i++){
    const o = i * 6, dy = rainSpd[i] * dt;
    rainPos[o+1] -= dy; rainPos[o+4] -= dy; if (snowy){ const sw = Math.sin(t * 1.3 + i) * dt * .5; rainPos[o] += sw; rainPos[o+3] += sw; } else { rainPos[o] -= dy * .13; rainPos[o+3] -= dy * .13; }
    const x = rainPos[o], y = rainPos[o+1], z = rainPos[o+2];
    if (Math.abs(x) < W/2 + .15 && Math.abs(z) < Dp/2 + .15 && y < roofY + .3 && y > roofY){ if (!snowy && rnd() < .3) splash(x, roofY + .3, z, .25); seedDrop(i, true); }
    else if (y < WATER_Y){ if (!snowy && Math.abs(x) < 9 && z > -6 && rnd() < .6) splash(x, WATER_Y, z, .45 + rnd() * .3); seedDrop(i, true); }
  }
  rainGeo.attributes.position.needsUpdate = true;
  for (const r of rings){ if (!r.m.visible) continue; r.t += dt * 2.2; const k = Math.min(1, r.t); r.m.scale.setScalar(.05 + k * r.size); r.m.material.opacity = (1 - k) * .5; if (k >= 1) r.m.visible = false; }

  // camera
  if (mode === 'shelf'){
    const hf = 2 * Math.atan(Math.tan(cam.fov * D2R / 2) * cam.aspect);
    tLook.set(0, 1.12 + world.position.y, SH_Z); tYaw = 0; tPitch = .03; tDist = Math.max(4.6, 2.05 / Math.tan(hf / 2));
  } else if (mode === 'item' && focusId){
    const h = holders.find(h => h.userData.id === focusId && !h.userData.dying);
    if (h){ h.getWorldPosition(tmp); tLook.copy(tmp).add(new THREE.Vector3(0, .12, 0)); }
    tYaw = 0; tPitch = .1; tDist = 2.9;
  } else if (mode === 'cook' || mode === 'new'){
    tLook.set(0, 1.0 + world.position.y, zF + 1.0); tYaw = 0; tPitch = .1; tDist = 7.5;
  } else if (mode === 'landing'){
    tLook.set(0, .9 + world.position.y, 0); tYaw = 0; tPitch = .12; tDist = 8.5;
  } else {
    tLook.set(0, -.2 + world.position.y * .5, 0);
    if (tDist < 9 || cameFromClose) { tDist = HOME(); tYaw = -.22; tPitch = .17; cameFromClose = false; }
  }
  yaw += (tYaw - yaw) * .07; pitch += (tPitch - pitch) * .07; dist += (tDist - dist) * .07;
  lookAt.lerp(tLook, .08);
  camPos.set(Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), Math.cos(yaw) * Math.cos(pitch)).multiplyScalar(dist).add(lookAt);
  cam.position.copy(camPos); cam.lookAt(lookAt);
  R.render(scene, cam);
  requestAnimationFrame(frame);
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden){ running = false; if (ac) ac.suspend().catch(() => {}); }
  else if (!running){ running = true; last = performance.now() / 1000; if (ac && soundOn) ac.resume().catch(() => {}); requestAnimationFrame(frame); }
});
(async () => {
  try { await Promise.race([document.fonts.load('40px DotGothic16'), new Promise(r => setTimeout(r, 1500))]); signMat.map = signTexture(); signMat.needsUpdate = true; } catch {}
  $('#load').style.opacity = 0; setTimeout(() => $('#load').remove(), 700);
})();
setWeather('rain');
async function boot(){
  setMode('idle'); layout(0);
  await Store.init();
  if (!MOCK && !Key.load()){ setMode('setup'); }
  if (MOCK){ setWeather('clear'); toast('MOCK MODE · NO NETWORK CALLS', 3000); }
  try { const st = await navigator.permissions?.query({ name: 'geolocation' }); if (st?.state === 'granted') Geo.get().then(fetchWeather); } catch {}
}
$('#keyGo').onclick = () => {
  const k = $('#keyIn').value.trim();
  if (!k) return;
  if (!/^sk-ant-[\w-]{20,}$/.test(k)) return toast('THAT DOESN\u2019T LOOK LIKE AN ANTHROPIC KEY');
  Key.save(k); $('#keyIn').value = ''; $('#keyIn').blur();
  setMode('idle'); blip([523, 784]);
};
$('#keyLater').onclick = () => { $('#keyIn').value = ''; setMode('idle'); toast('ADD A KEY ANY TIME FROM THE CAMERA BUTTON', 3200); };
$('#keyIn').addEventListener('keydown', e => { if (e.key === 'Enter') $('#keyGo').click(); });
let menuFrom = 'idle';
$('#menuBtn').onclick = () => { if (mode === 'idle' || mode === 'shelf'){ menuFrom = mode; setMode('menu'); blip([660, 880]); } };
$('#mClose').onclick = () => setMode(menuFrom);
syncPlacesToggle();
$('#mPlaces').addEventListener('change', e => { Places.setOff(!e.target.checked); toast(e.target.checked ? 'PLACE NAMES ON' : 'PLACE NAMES OFF · NOTHING IS SENT TO OPENSTREETMAP'); });
$('#mExport').onclick = () => exportBag($('#mLoc').checked).catch(() => toast('EXPORT FAILED'));
$('#mImport').addEventListener('change', async e => { const f = e.target.files[0]; e.target.value = ''; await importBag(f); });
$('#mForget').onclick = () => { Key.forget(); toast('API KEY FORGOTTEN ON THIS DEVICE'); setMode(MOCK ? menuFrom : 'setup'); };
boot();
requestAnimationFrame(frame);
