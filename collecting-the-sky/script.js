(() => {
'use strict';
const $ = id => document.getElementById(id);

/* ================= 1. Sky palette =================
   PALETTE is Ejun's own vertical sky gradient, read top to bottom in 64 steps.
   It is treated as one 24-hour loop: index 0 = the middle of the night, then dawn,
   day, dusk, and back to night. No other base colours exist in this file. */
const PALETTE = [
  '#191b20','#1a1e27','#1b212e','#1d2435','#1e273b','#202a42','#242f4a','#293552',
  '#2e3b5a','#334060','#374467','#3b496d','#3e4c72','#414e73','#4e5068','#5e525b',
  '#70544f','#815744','#94593c','#a65d37','#b96136','#c76939','#cc7945','#d08953',
  '#d69b66','#dbad79','#e1bf8d','#e8d2a1','#eadeb2','#dcd4b3','#cbc9b3','#bbbeb3',
  '#abb3b3','#9ca6b4','#8c9bb5','#7e91b6','#7b90ba','#7a91c0','#7891c3','#7791c8',
  '#7591ce','#7492d2','#7190d4','#6b8ace','#6484c7','#5e7ec2','#5777bc','#5171b6',
  '#4b6cb0','#566fa7','#6a759d','#7f7c94','#95838b','#ad8a83','#c5927c','#d99977',
  '#cf9372','#bd8a6e','#ab816a','#987866','#866f62','#75675f','#635d5c','#525559',
];
const BRIDGE = 3;      // extra blended steps where the bottom of the image loops back to its top, so midnight has no hard edge
const U_RISE = .43*64/(64 + BRIDGE);   // where sunrise sits on the loop (the pale yellow), 0–1
const U_SET  = .86*64/(64 + BRIDGE);   // where sunset sits (the peach)
const WINDOW = .10;    // how much of the loop is on screen at once: about 2.4 palette-hours
const NSTOP  = 7;      // colour stops drawn top → bottom
const LEGACY_STOPS = [0, 38, 72, 100];   // positions used by captures saved before this palette

/* OKLab mixing keeps the in-between colours clean instead of muddy */
const lin = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
const gam = c => c <= .0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - .055;
function toLab(hex){
  const [r,g,b] = [1,3,5].map(i => lin(parseInt(hex.slice(i,i+2),16)/255));
  const l = Math.cbrt(.4122214708*r+.5363325363*g+.0514459929*b),
        m = Math.cbrt(.2119034982*r+.6806995451*g+.1073969566*b),
        s = Math.cbrt(.0883024619*r+.2817188376*g+.6299787005*b);
  return [.2104542553*l+.793617785*m-.0040720468*s, 1.9779984951*l-2.428592205*m+.4505937099*s, .0259040371*l+.7827717662*m-.808675766*s];
}
function toHex([L,a,b]){
  const l=(L+.3963377774*a+.2158037573*b)**3, m=(L-.1055613458*a-.0638541728*b)**3, s=(L-.0894841775*a-1.291485548*b)**3;
  const rgb=[4.0767416621*l-3.3077115913*m+.2309699292*s, -1.2684380046*l+2.6097574011*m-.3413193965*s, -.0041960863*l-.7034186147*m+1.707614701*s];
  return '#'+rgb.map(c=>Math.round(255*Math.min(1,Math.max(0,gam(c)))).toString(16).padStart(2,'0')).join('');
}
const PLAB = PALETTE.map(toLab);
for (let i = 1; i <= BRIDGE; i++){     // last colour → first colour, mixed; no new hues
  const a = PLAB[63], b = PLAB[0], t = i/(BRIDGE + 1);
  PLAB.push(a.map((v, k) => v + (b[k] - v)*t));
}
function paletteAt(u){             // any point on the loop, 0–1, blended between neighbouring steps
  const x = ((u % 1) + 1) % 1 * PLAB.length, i = Math.floor(x), t = x - i;
  const a = PLAB[i], b = PLAB[(i + 1) % PLAB.length];
  return a.map((v, k) => v + (b[k] - v)*t);
}

/* The sky for one moment → a plain, storable object.
   u     position on the palette loop (from local time + sunrise/sunset)
   cloud 0–1 cloud cover      → blue-grey veil, less saturation, less contrast
   rain  0–1 precipitation    → slightly darker and softer
   With cloud = 0 and rain = 0 the palette colours come through untouched. */
function skyAt(u, cloud, rain){
  let labs = [];
  for (let i = 0; i < NSTOP; i++) labs.push(paletteAt(u - WINDOW/2 + WINDOW*i/(NSTOP - 1)));   // top = a little earlier, bottom = a little later
  const mean = labs.reduce((s, p) => s + p[0], 0)/NSTOP;
  const sat  = (1 - .35*cloud)*(1 - .15*rain);       // saturation kept
  const con  = (1 - .25*cloud)*(1 - .20*rain);       // top-to-bottom contrast kept
  const dark = 1 - .12*rain;                         // brightness kept
  labs = labs.map(([L, a, b]) => [(mean + (L - mean)*con)*dark, a*sat, b*sat]);
  const L = labs.reduce((s, p) => s + p[0], 0)/NSTOP;
  const g = Math.round(40 + L*150);                  // veil follows daylight: pale by day, dark at night
  return { stops: labs.map(toHex), gray: [g-4, g, g+10], veil: +(cloud*.5).toFixed(3), cloud: +cloud.toFixed(3), rain: +rain.toFixed(3) };
}
function skyCSS(s){
  const alpha = s.veil != null ? s.veil : s.cloud*.8;                     // older captures stored only cloud
  const veil = `rgba(${s.gray.join(',')},${(+alpha).toFixed(3)})`;
  const n = s.stops.length, old = s.veil == null && n === 4;
  const at = i => old ? LEGACY_STOPS[i] : +(100*i/(n - 1)).toFixed(2);
  return `var(--grain),linear-gradient(${veil},${veil}),linear-gradient(to bottom,${s.stops.map((c,i)=>`${c} ${at(i)}%`).join(',')})`;
}
function inkOf(s){                 // type turns dark while the sky behind it is pale (around sunrise)
  const L = s.stops.reduce((t, c) => t + toLab(c)[0], 0)/s.stops.length;
  return L > .72 ? ['#1b2233', '#ffffff'] : ['#ffffff', '#222222'];
}

/* ================= 2. Place and time ================= */
/* Featured: the five cities on the poster, Beyond the Margins of Earth. */
const FEATURED = [
  {name:'Seoul',         country:'South Korea',   lat:37.5665, lon:126.9780,  tz:'Asia/Seoul'},
  {name:'Tokyo',         country:'Japan',         lat:35.6762, lon:139.6503,  tz:'Asia/Tokyo'},
  {name:'Los Angeles',   country:'United States', lat:34.0522, lon:-118.2437, tz:'America/Los_Angeles'},
  {name:'San Francisco', country:'United States', lat:37.7749, lon:-122.4194, tz:'America/Los_Angeles'},
  {name:'Arizona',       country:'United States', lat:33.4484, lon:-112.0740, tz:'America/Phoenix'},
];
const store = {
  get(k, d){ try{ const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); }catch(e){ return d; } },
  set(k, v){ try{ localStorage.setItem(k, JSON.stringify(v)); }catch(e){} }
};
let browserTz = 'UTC'; try{ browserTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; }catch(e){}

let place, offMs = 0, pts = [], zone = '';
let here = null;                  // the visitor's own location, once the browser gives it
let geo = 'idle';                 // idle | asking | ok | off
let chosen = false;               // the visitor picked a place themselves
let scrub = null;                 // null = live clock, otherwise an hour 0–24 set by hand
let cloudTarget = 0;              // 0–1. Only ever set from the API, or by hand when the API is unreachable
let rainTarget = 0;               // 0–1, from the API's precipitation
let wx = {state:'loading', at:'', rise:'', set:''};   // loading | live | stale | none
let sunSrc = 'calc';              // 'api' once Open-Meteo's sunrise/sunset are in use

function tzOffsetMs(tz){          // real offset right now, daylight saving included
  try{
    const d = new Date();
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:tz,hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'}).formatToParts(d).map(x=>[x.type,x.value]));
    return Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second) - Math.floor(d.getTime()/1000)*1000;
  }catch(e){ return 0; }
}
function tzAbbr(tz){
  try{ return new Intl.DateTimeFormat('en-US',{timeZone:tz,timeZoneName:'short'}).formatToParts(new Date()).find(p=>p.type==='timeZoneName').value; }catch(e){ return ''; }
}
const local = () => new Date(Date.now() + offMs);     // read with getUTC*
const title = p => p.country ? `${p.name}, ${p.country}` : p.name;

/* Sunrise and sunset pin the palette: the pale yellow arrives at the real sunrise, the peach at the real sunset.
   setSun() takes clock hours. The values come from Open-Meteo; solar() is the stand-in
   estimate used for the moment before the response arrives, or if it never does. */
function setSun(rise, set){
  const noon = (rise + set)/2;
  pts = [[noon-12, 0], [rise, U_RISE], [set, U_SET], [noon+12, 1]];
}
function solar(){
  const d = local(), rad = Math.PI/180;
  const N = Math.floor((d - Date.UTC(d.getUTCFullYear(),0,0))/864e5), g = 2*Math.PI/365*(N-1);
  const decl = .006918-.399912*Math.cos(g)+.070257*Math.sin(g)-.006758*Math.cos(2*g)+.000907*Math.sin(2*g)-.002697*Math.cos(3*g)+.00148*Math.sin(3*g);
  const eot = 229.18*(.000075+.001868*Math.cos(g)-.032077*Math.sin(g)-.014615*Math.cos(2*g)-.040849*Math.sin(2*g));
  const cosH = (Math.cos(90.833*rad)-Math.sin(place.lat*rad)*Math.sin(decl))/(Math.cos(place.lat*rad)*Math.cos(decl));
  const H = Math.min(11.5, Math.max(.5, Math.acos(Math.min(1,Math.max(-1,cosH)))/rad/15));
  const noon = (720-4*place.lon-eot)/60 + offMs/36e5;
  sunSrc = 'calc'; setSun(noon-H, noon+H);
}
function warp(h){                 // clock hour → position on the palette loop, 0–1
  const last = pts.length - 1;
  let x = h; while (x < pts[0][0]) x += 24; while (x >= pts[last][0]) x -= 24;
  for (let i = 0; i < last; i++) if (x <= pts[i+1][0]) {
    const [a,ua] = pts[i], [b,ub] = pts[i+1];
    return ua + (x-a)/(b-a)*(ub-ua);
  }
  return 0;
}

const two = n => String(n).padStart(2,'0');
const DAYS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
function stampNow(){
  const d = local(), manual = scrub != null;
  const day = `${DAYS[d.getUTCDay()]} ${two(d.getUTCDate())} ${MONTHS[d.getUTCMonth()]}`;
  const hm = manual ? `${two(Math.floor(scrub))}:${two(Math.round(scrub*60)%60)}` : `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
  return {day, year: d.getUTCFullYear(), hm, time: `${hm}:${manual ? '00' : two(d.getUTCSeconds())}`, zone, manual};
}

function setPlace(p){
  place = p; if (!p.tz) p.tz = browserTz;
  offMs = tzOffsetMs(p.tz); zone = p.zone || tzAbbr(p.tz); solar();
  $('city').textContent = title(p); lastStamp = '';
  wx = {state:'loading', at:'', rise:'', set:'', mm:0}; wxPlace = null; wxFails = 0;
  loadSky(); markLoc(); markAtm();
}

/* ================= 3. External data: Open-Meteo Forecast API =================
   GET https://api.open-meteo.com/v1/forecast
     latitude, longitude     the selected place
     current=cloud_cover     total cloud cover now, 0–100 %      → veil, saturation, contrast
     current=precipitation   rain + showers + snow, mm in the last 15 min → darker, softer
     daily=sunrise,sunset    today's sun times, local ISO strings → where dawn and dusk sit in the palette
     timezone=auto           answer in the place's own time zone  → the local clock (IANA name, DST-aware)
     forecast_days=1
   The response is JSON. Nothing below invents a value: if the request fails the page says so. */
const WX_URL = p => `https://api.open-meteo.com/v1/forecast?latitude=${p.lat}&longitude=${p.lon}&current=cloud_cover,precipitation&daily=sunrise,sunset&timezone=auto&forecast_days=1`;
const hourOf = iso => { const m = /T(\d\d):(\d\d)/.exec(iso || ''); return m ? +m[1] + m[2]/60 : NaN; };
let wxPlace = null, wxTimer;
let wxFails = 0, wxLogged = false, wxLastTry = 0, wxWhy = '';
const WX_RETRY_MIN = [1, 2, 5, 10, 15];                    // wait longer after each failure, never more often than this

async function loadSky(){
  const p = place;
  clearTimeout(wxTimer);                                   // only ever one request loop running
  wxLastTry = Date.now();
  const ctl = new AbortController(), giveUp = setTimeout(() => ctl.abort(), 12000);
  try{
    const response = await fetch(WX_URL(p), {cache:'no-store', signal: ctl.signal});
    if (!response.ok){                                     // Open-Meteo explains bad requests as {"error":true,"reason":"…"}
      let reason = ''; try{ reason = (await response.json()).reason || ''; }catch(e){}
      throw new Error(`HTTP ${response.status} ${reason}`.trim());
    }
    const data = await response.json();
    if (p !== place) return;                               // the visitor moved on while this was loading

    const cloud = data.current.cloud_cover;                // number, 0–100
    const rise = hourOf(data.daily.sunrise[0]), set = hourOf(data.daily.sunset[0]);
    if (typeof cloud !== 'number') throw new Error('no cloud_cover in response');
    const mm = +data.current.precipitation || 0;           // mm in the preceding 15 minutes

    if (data.timezone && data.timezone !== p.tz){ p.tz = data.timezone; offMs = tzOffsetMs(p.tz); zone = tzAbbr(p.tz); }
    if (data.timezone_abbreviation && !/^GMT|^[+-]/.test(data.timezone_abbreviation)) p.zone = zone = data.timezone_abbreviation;
    if (set > rise){ sunSrc = 'api'; setSun(rise, set); } else solar();

    cloudTarget = cloud/100; rainTarget = Math.min(1, mm/1.5); wxPlace = p; lastStamp = '';
    wx = {state:'live', mm, at:(data.current.time || '').slice(11,16), rise:(data.daily.sunrise[0] || '').slice(11,16), set:(data.daily.sunset[0] || '').slice(11,16)};
    if (wxLogged) console.info('Open-Meteo is reachable again.');
    wxFails = 0; wxLogged = false; wxWhy = '';
    wxTimer = setTimeout(loadSky, 10*60*1000);             // read again in 10 minutes
  }catch(err){
    if (p !== place) return;
    wxWhy = !navigator.onLine              ? 'no internet connection'
          : /^HTTP/.test(err.message)      ? `Open-Meteo answered ${err.message}`
          : err.name === 'AbortError'      ? 'Open-Meteo did not answer in time'
          : err instanceof TypeError       ? 'request blocked by this page, or network unreachable'
          :                                  err.message;
    if (!wxLogged){                                        // say it once per outage, not on every retry
      console.warn(`Open-Meteo request failed (${wxWhy}). Retrying quietly.`, err, WX_URL(p));
      wxLogged = true;
    }
    if (wxPlace === p) wx.state = 'stale';                 // keep the last real reading, marked as old
    else { wx = {state:'none', at:'', rise:'', set:'', mm:0}; cloudTarget = 0; rainTarget = 0; }   // never carry another city's clouds
    const wait = WX_RETRY_MIN[Math.min(wxFails, WX_RETRY_MIN.length - 1)]; wxFails++;
    wxTimer = setTimeout(loadSky, wait*60*1000);           // 1, 2, 5, 10, then every 15 minutes
  }finally{ clearTimeout(giveUp); }
  markAtm();
}
// recover as soon as there is a reason to think the connection is back
addEventListener('online', () => { wxFails = 0; loadSky(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - wxLastTry > 60*1000) loadSky(); });

/* ================= 4. Controls: place, time, cloud ================= */
const el = (tag, props, text) => { const n = document.createElement(tag); Object.assign(n, props||{}); if (text != null) n.textContent = text; return n; };
const qEl = $('q'), listEl = $('results'), timeEl = $('time'), cloudEl = $('cloud');
function liveMinutes(){ const d = local(); return d.getUTCHours()*60 + d.getUTCMinutes(); }

/* ---- time: drag to look at another hour, "Live" to come back ---- */
function markTime(){
  const b = $('now');
  b.classList.toggle('back', scrub != null);
}
timeEl.addEventListener('input', () => { scrub = timeEl.value/60; lastStamp = ''; markTime(); });
$('now').addEventListener('click', () => { scrub = null; lastStamp = ''; timeEl.value = liveMinutes(); markTime(); });

/* ---- cloud: a reading while Open-Meteo answers, a control only when it doesn't ---- */
cloudEl.addEventListener('input', () => { if (wx.state === 'none'){ cloudTarget = cloudEl.value/100; markAtm(); } });
function markAtm(){
  const pct = Math.round(cloudTarget*100), byHand = wx.state === 'none';
  cloudEl.disabled = !byHand;
  if (!byHand || document.activeElement !== cloudEl) cloudEl.value = pct;
  $('cloudVal').textContent = wx.state === 'loading' ? '…' : pct + '%';
  const sun = wx.rise ? `Sun ${wx.rise}–${wx.set}` : '';
  const note = $('wxNote');
  note.textContent =
    wx.state === 'live'    ? [`Open-Meteo ${wx.at}`, sun, wx.mm > 0 ? `Rain ${wx.mm} mm` : ''].filter(Boolean).join(' · ') :
    wx.state === 'stale'   ? `Last read ${wx.at}, not current` :
    wx.state === 'loading' ? 'Reading weather…' :
                             'Weather offline · cloud set by hand';
  note.title = wxWhy || '';
}

/* ---- place: current location and the poster's cities are always on show; the field searches any city ---- */
let hits = [], qSeq = 0, qTimer, listMsg = '';
function markLoc(){
  const box = $('spots'); box.textContent = '';
  const add = (text, fn, on) => { const b = el('button', {type:'button', className:'caps' + (on ? ' on' : '')}, text); b.addEventListener('click', fn); box.appendChild(b); };
  add(geo === 'asking' ? 'Locating…' : 'Current location', () => locate(true), !!here && place === here);
  box.appendChild(el('span', {className:'sep'}, '/'));
  FEATURED.forEach(c => add(c.name, () => pick(c), place === c));
}
function say(text){ listMsg = text || ''; renderList(); }
function renderList(){               // search results, or a short message, under the field
  listEl.textContent = '';
  if (listMsg) listEl.appendChild(el('span', null, listMsg));
  hits.forEach(h => {
    const b = el('button', {type:'button', className:'caps'}, [h.name, h.region !== h.name && h.region, h.country].filter(Boolean).join(', '));
    b.addEventListener('click', () => pick(h));
    listEl.appendChild(b);
  });
  listEl.hidden = !listMsg && !hits.length;
}
function done(){ hits = []; listMsg = ''; qSeq++; qEl.value = ''; qEl.blur(); renderList(); }
function pick(p){ chosen = true; setPlace(p); done(); }
qEl.addEventListener('focus', renderList);
qEl.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== qEl && !listMsg) listEl.hidden = true; }, 180));
listEl.addEventListener('mousedown', e => e.preventDefault());      // choosing a result does not take focus from the field
qEl.addEventListener('keydown', e => {
  if (e.key === 'Enter' && hits[0]) pick(hits[0]);
  if (e.key === 'Escape'){ e.stopPropagation(); done(); }
});

/* current location: asked once on open, and again whenever "Current location" is chosen */
function locate(asked){
  if (here && asked){ setPlace(here); done(); return; }
  const fail = () => { geo = 'off'; markLoc(); if (asked) say('Current location is not available. Pick a city or search instead.'); };
  if (!navigator.geolocation) return fail();
  geo = 'asking'; markLoc();
  try{
    navigator.geolocation.getCurrentPosition(async pos => {
      const lat = pos.coords.latitude, lon = pos.coords.longitude;
      let name = '', country = '';
      try{                         // coordinates → approximate city
        const r = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=en`);
        const j = await r.json();
        name = j.city || j.locality || j.principalSubdivision || '';
        country = (j.countryName || '').replace(/\s*\(the\)$/i, '');
      }catch(e){}
      here = {name: name || `${lat.toFixed(1)}°, ${lon.toFixed(1)}°`, country, lat, lon, tz: browserTz};
      geo = 'ok';
      if (asked){ setPlace(here); done(); } else if (!chosen) setPlace(here); else markLoc();
    }, fail, {timeout:10000, maximumAge:10*60*1000});
  }catch(e){ fail(); }
}

/* search any city (Open-Meteo geocoding) */
qEl.addEventListener('input', () => {
  const v = qEl.value.trim(), seq = ++qSeq;
  clearTimeout(qTimer); hits = []; listMsg = ''; renderList();
  if (v.length < 2) return;
  qTimer = setTimeout(async () => {
    try{
      const r = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(v)}&count=6&language=en&format=json`);
      if (!r.ok) throw 0;
      const j = await r.json();
      if (seq !== qSeq) return;
      hits = (j.results || []).map(x => ({name:x.name, region:x.admin1, country:x.country || x.country_code || '', lat:x.latitude, lon:x.longitude, tz:x.timezone}));
      listMsg = hits.length ? '' : 'No city found.';
    }catch(err){ if (seq !== qSeq) return; listMsg = 'City search could not be reached from this page.'; }
    renderList();
  }, 260);
});

/* ================= 5. The live loop ================= */
let dispH = null, dispC = cloudTarget, dispR = 0, cur = null, lastCSS = '', lastStamp = '', lastT = performance.now();
const skyEl = $('sky');

function frame(t){
  const dt = Math.min(120, t - lastT); lastT = t;
  const d = local();
  const liveH = d.getUTCHours() + d.getUTCMinutes()/60 + d.getUTCSeconds()/3600;
  const target = warp(scrub == null ? liveH : scrub);
  const k = 1 - Math.exp(-dt/420);                       // eases every change, never jumps
  if (dispH == null) { dispH = target; dispC = cloudTarget; dispR = rainTarget; }
  const diff = ((target - dispH) % 1 + 1.5) % 1 - .5;      // shortest way round the loop
  dispH = (dispH + diff*k + 1) % 1;
  dispC += (cloudTarget - dispC)*k;
  dispR += (rainTarget - dispR)*k;

  cur = skyAt(dispH, dispC, dispR);
  const css = skyCSS(cur);
  if (css !== lastCSS){
    skyEl.style.background = lastCSS = css;
    const [ink, inv] = inkOf(cur);
    document.documentElement.style.setProperty('--ink', ink);
    document.documentElement.style.setProperty('--ink-inv', inv);
  }

  const s = stampNow(), txt = s.hm + s.day + s.manual;
  if (txt !== lastStamp){
    lastStamp = txt;
    if (scrub == null && document.activeElement !== timeEl) timeEl.value = liveMinutes();
    $('clock').textContent = s.hm;
    $('day').textContent = `${s.day} ${s.zone}` + (s.manual ? ' · Manual time' : '');
  }
  requestAnimationFrame(frame);
}
setInterval(() => { offMs = tzOffsetMs(place.tz); if (sunSrc !== 'api') solar(); }, 5*60*1000);

/* ================= 6. Capture ================= */
let items = store.get('sky-archive-v1', []);
if (!Array.isArray(items)) items = [];
const calm = matchMedia('(prefers-reduced-motion: reduce)');

function capture(){
  if (!cur) return;
  const s = stampNow();
  // 1. freeze: copy the values of this exact frame. Nothing here points back at the live sky.
  const it = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2,6),
    stops: cur.stops.slice(), gray: cur.gray.slice(), veil: cur.veil, cloud: cur.cloud, rain: cur.rain,
    place: place.name, country: place.country || '', weather: wx.state, date: `${s.day} ${s.year}`, time: s.time, zone: s.zone, manual: s.manual, at: Date.now()
  };
  items.unshift(it);
  store.set('sky-archive-v1', items);
  // 2. the shutter gives a little, then the still leaves the live sky for the thumbnail
  $('capture').querySelector('i').animate([{transform:'scale(1)'},{transform:'scale(.84)'},{transform:'scale(1)'}], {duration:240, easing:'ease-out'});
  lift(it);
}
$('capture').addEventListener('click', capture);

/* ================= 7. The still frame ================= */
function lift(it){
  const arrive = () => { renderCount(true); if ($('archive').classList.contains('open')) renderGrid(); };
  const W = innerWidth, H = innerHeight;
  const a = $('thumb').getBoundingClientRect();             // lands exactly on the recent-capture square
  const end = {left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px'};
  const el = document.createElement('div');
  el.className = 'still';
  el.style.background = skyCSS(it);
  document.body.appendChild(el);

  if (calm.matches){
    Object.assign(el.style, end);
    el.animate([{opacity:0},{opacity:1,offset:.3},{opacity:1,offset:.7},{opacity:0}], {duration:900}).onfinish = () => { el.remove(); arrive(); };
    return;
  }
  const m = Math.min(W, H)*.06;
  const full = {left:'0px', top:'0px', width:W+'px', height:H+'px'};
  const apart = {left:m+'px', top:m+'px', width:(W-2*m)+'px', height:(H-2*m)+'px'};
  const edge = '0 0 0 1px rgba(255,255,255,.9), 0 18px 60px rgba(0,0,0,.2)';
  el.animate([
    {...full,  boxShadow:'0 0 0 1px rgba(255,255,255,0), 0 18px 60px rgba(0,0,0,0)', opacity:1, easing:'cubic-bezier(.2,.7,.2,1)'},
    {...apart, boxShadow:edge, opacity:1, offset:.28},                                   // separates from the live sky
    {...apart, boxShadow:edge, opacity:1, offset:.46, easing:'cubic-bezier(.7,0,.2,1)'}, // held still
    {...end,   boxShadow:edge, opacity:1}                                                // shrinks into the thumbnail and becomes it
  ], {duration:1500, fill:'both'}).onfinish = () => { el.remove(); arrive(); };
}

/* ================= 8. Archive ================= */
const grid = $('grid');
const when = it => `${it.time} ${it.zone||''}${it.manual ? ' · manual time' : ''}`;
const where = it => it.country ? `${it.place}, ${it.country}` : it.place;
const DIARY_START = 232;           // sky photos already in the poster; captures here continue that count
function renderCount(tick){
  const n = String(DIARY_START + items.length);
  $('count').textContent = n;
  $('thumb').style.background = items.length ? skyCSS(items[0]) : 'transparent';   // most recent capture, or an empty square
  if (tick){ const b = $('count'); b.classList.remove('tick'); void b.offsetWidth; b.classList.add('tick'); }
}
function renderGrid(){
  grid.textContent = '';
  $('empty').hidden = items.length > 0;
  items.forEach((it, i) => {
    const b = el('button', {className:'tile caps', type:'button'});
    const sw = el('i'); sw.style.background = skyCSS(it);
    b.append(sw, el('b', {style:'font-weight:400'}, where(it)), el('span', null, `${it.date}\n${when(it)}`));
    b.setAttribute('aria-label', `${where(it)}, ${it.date}, ${it.time}`);
    b.addEventListener('click', () => openView(i));
    grid.appendChild(b);
  });
}
/* The archive is a sheet that rises to just below the top band (title on the left, place on the right).
   That band keeps showing the live sky. Leave by clicking the band, the title, or Esc. */
function fitArchive(){
  const pad = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--pad')) || 20;
  const bottom = Math.max(document.querySelector('.tl').getBoundingClientRect().bottom, qEl.getBoundingClientRect().bottom);
  document.documentElement.style.setProperty('--head', Math.round(bottom + pad*.8) + 'px');
}
function openArchive(){ fitArchive(); renderGrid(); $('archive').classList.add('open'); document.body.classList.add('archive-open'); }
function closeArchive(){ $('archive').classList.remove('open'); document.body.classList.remove('archive-open'); }
$('openArchive').addEventListener('click', openArchive);
$('closeArchive').addEventListener('click', closeArchive);
$('sky').addEventListener('click', () => { if (document.body.classList.contains('archive-open')) closeArchive(); });
addEventListener('resize', () => { if (document.body.classList.contains('archive-open')) fitArchive(); });

/* the title is the way home: back to the live sky, the live clock, nothing open */
function goHome(){
  if (vi >= 0) closeView();
  closeArchive();
  scrub = null; lastStamp = '';
  timeEl.value = liveMinutes(); markTime(); done();
}
document.querySelectorAll('.home').forEach(b => b.addEventListener('click', goHome));

let vi = -1;
function openView(i){
  if (!items.length) return closeView();
  vi = (i + items.length) % items.length;
  const it = items[vi];
  $('vsky').style.background = skyCSS(it);
  const [ink, inv] = inkOf(it); $('view').style.setProperty('--ink', ink); $('view').style.setProperty('--ink-inv', inv);
  $('vCity').textContent = where(it);
  $('vClock').textContent = it.time.slice(0,5);
  $('vDay').textContent = `${it.date} · ${when(it)}`;
  $('vIndex').textContent = `No. ${DIARY_START + items.length - vi} / ${DIARY_START + items.length}`;
  $('view').classList.add('open');
  drawStrip();
}

/* the row of captures under a kept moment: earliest on the left, the current one larger */
let stripSig = '';
function drawStrip(){
  const box = $('vstrip'), n = items.length, sig = n + ':' + (n ? items[0].id : '');
  if (sig !== stripSig){                       // rebuild only when the collection itself changed
    stripSig = sig; box.textContent = '';
    for (let i = n - 1; i >= 0; i--){
      const it = items[i], b = el('button', {type:'button'});
      b.style.background = skyCSS(it); b.dataset.i = i;
      b.setAttribute('aria-label', `No. ${DIARY_START + n - i}, ${where(it)}, ${it.date}`);
      b.addEventListener('click', () => openView(i));
      box.appendChild(b);
    }
  }
  for (const b of box.children){
    const on = +b.dataset.i === vi;
    b.classList.toggle('on', on);
    if (on) b.scrollIntoView({inline:'center', block:'nearest', behavior:'smooth'});
  }
}
/* on a phone: swipe left or right to move through the captures */
let swipeX = null;
$('view').addEventListener('touchstart', e => { swipeX = e.target.closest('#vstrip') ? null : e.touches[0].clientX; }, {passive:true});
$('view').addEventListener('touchend', e => {
  if (swipeX == null || vi < 0) return;
  const dx = e.changedTouches[0].clientX - swipeX; swipeX = null;
  if (Math.abs(dx) > 45) openView(dx < 0 ? vi - 1 : vi + 1);   // swipe left = later capture
});
function closeView(){ $('view').classList.remove('open'); vi = -1; }
$('vClose').addEventListener('click', closeView);
$('vsky').addEventListener('click', closeView);              // clicking the sky itself also leaves; the row of captures and × are separate
addEventListener('keydown', e => {
  const viewing = vi >= 0, inArchive = $('archive').classList.contains('open');
  if (e.key === 'Escape'){ viewing ? closeView() : inArchive && closeArchive(); }
  else if (viewing && e.key === 'ArrowLeft') openView(vi + 1);
  else if (viewing && e.key === 'ArrowRight') openView(vi - 1);
});

/* ================= 9. Start ================= */
// A featured city holds the screen until (and unless) the browser shares a location. It is never labelled as "current".
setPlace(FEATURED.find(c => c.tz === browserTz) || FEATURED[2]);
renderCount();
requestAnimationFrame(frame);
locate(false);
})();