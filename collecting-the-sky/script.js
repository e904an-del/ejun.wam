(() => {
'use strict';
const $ = id => document.getElementById(id);

/* ================= 0. The sky we share: connection =================
   Leave both empty and the "Shared" section stays hidden. To switch it on, create a free Supabase project,
   run the SQL from the setup note once, and paste the project URL and the anon (public) key here.
   The anon key is meant to be public; what it may do is limited by the table's policies, not by hiding it. */
const SHARED = {
  url: 'https://iryyiuemnewqsfasprbx.supabase.co',     // e.g. 'https://abcdefghijklmnop.supabase.co'
  key: 'sb_publishable_dUffG3sh51ntyz1pTfG3hQ_o3X-9m9Z'      // the project's publishable (public) key
};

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
/* The five places from Ejun's own diary (the poster, Beyond the Margins of Earth). Everything else is the visitor's. */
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
  $('from').textContent = FEATURED.includes(p) ? 'From my diary' : 'A new place, in the colors of my sky';   // whose memory this place is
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

/* ---- place: your own location and the diary's five places are always on show; the field searches any city ---- */
let hits = [], qSeq = 0, qTimer, listMsg = '';
function markLoc(){
  const box = $('spots'); box.textContent = '';
  const add = (text, fn, on) => { const b = el('button', {type:'button', className:'caps' + (on ? ' on' : '')}, text); b.addEventListener('click', fn); box.appendChild(b); };
  FEATURED.forEach(c => add(c.name, () => pick(c), place === c));
  const hb = $('hereBtn'); hb.textContent = geo === 'asking' ? 'Locating…' : 'Current location'; hb.classList.toggle('on', !!here && place === here);
}
$('hereBtn').addEventListener('click', () => locate(true));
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

/* ================= 6. The collection: what a kept sky is, and how many become one ================= */
let items = store.get('sky-archive-v1', []);      // newest first; lives only in this browser
if (!Array.isArray(items)) items = [];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const SIZES = [.5, .75, 1];                        // the poster's three sizes
const sizeOf = it => SIZES.includes(+it.size) ? +it.size : .75;
const when = it => `${it.time} ${it.zone||''}${it.manual ? ' · manual time' : ''}`;
const where = it => it.country ? `${it.place}, ${it.country}` : it.place;
const plural = (n, one, many) => `${n} ${n === 1 ? one : (many || one + 's')}`;

/* One colour that stands for a kept sky: its most saturated stop, seen through its own cloud veil. */
function tone(it){
  let best = null, top = -1;
  for (const h of it.stops || []){
    if (!/^#[0-9a-f]{6}$/i.test(h)) continue;
    const p = toLab(h), c = Math.hypot(p[1], p[2]);
    if (c > top){ top = c; best = h; }
  }
  if (!best) return [.5, 0, 0];
  const a = it.veil != null ? +it.veil : (+it.cloud || 0)*.8, g = it.gray || [128,128,128];
  const mix = [1,3,5].map((i, k) => Math.round(parseInt(best.slice(i,i+2),16)*(1 - a) + g[k]*a));
  return toLab('#' + mix.map(v => Math.min(255, Math.max(0, v)).toString(16).padStart(2,'0')).join(''));
}

/* Many skies → one sky. This is deliberately not an average: averaging dawn, noon and night gives mud.
   Each kept sky gives one band of its own colour. Bands are ordered dark (top) to light (bottom), the way a sky
   is, and a band's height is its size (×0.5, ×0.75, ×1). Neighbouring bands melt into each other in OKLab.
   The result is written as plain evenly spaced stops, the same shape as any other sky here. */
const BLEND_N = 25;
function blend(list){
  if (!list.length) return null;
  const bands = list.map(it => ({lab: tone(it), w: sizeOf(it)})).sort((a, b) => a.lab[0] - b.lab[0]);
  const total = bands.reduce((s, b) => s + b.w, 0);
  let acc = 0;
  const pts = bands.map(b => { const p = (acc + b.w/2)/total; acc += b.w; return [p, b.lab]; });
  const stops = [];
  for (let i = 0; i < BLEND_N; i++){
    const t = i/(BLEND_N - 1);
    let j = 0; while (j < pts.length - 1 && t > pts[j+1][0]) j++;
    const [p0, a] = pts[j], [p1, b] = pts[Math.min(j + 1, pts.length - 1)];
    const k = p1 > p0 ? Math.min(1, Math.max(0, (t - p0)/(p1 - p0))) : 0;
    stops.push(toHex(a.map((v, n) => v + (b[n] - v)*k)));
  }
  return {stops, gray:[0,0,0], veil:0};
}

/* ================= 7. Keeping a sky ================= */
function capture(){
  if (!cur || pending) return;
  const s = stampNow();
  // 1. freeze: copy the values of this exact frame. Nothing here points back at the live sky.
  const it = {
    id: Date.now().toString(36) + Math.random().toString(36).slice(2,6),
    stops: cur.stops.slice(), gray: cur.gray.slice(), veil: cur.veil, cloud: cur.cloud, rain: cur.rain,
    size: .75,
    place: place.name, country: place.country || '', weather: wx.state, date: `${s.day} ${s.year}`, time: s.time, zone: s.zone, manual: s.manual, at: Date.now()
  };
  $('capture').querySelector('i').animate([{transform:'scale(1)'},{transform:'scale(.84)'},{transform:'scale(1)'}], {duration:240, easing:'ease-out'});
  // 2. the frame separates from the live sky and waits. Nothing is kept until a size is chosen; no timer.
  const el = document.createElement('div');
  el.className = 'still held';
  el.style.background = skyCSS(it);
  document.body.appendChild(el);
  const r = rects();
  Object.assign(el.style, r.apart, {boxShadow: EDGE});
  if (!calm.matches) el.animate([{...r.full, boxShadow:'0 0 0 1px rgba(255,255,255,0)'}, {...r.apart, boxShadow:EDGE}], {duration:420, easing:'cubic-bezier(.2,.7,.2,1)'});
  el.addEventListener('click', letGo);            // touching the frame anywhere else lets it go
  pending = {it, el};
  document.body.classList.add('asking');
}
/* 3. the poster's three squares: how much this moment matters decides how much room it gets */
const cam = $('capture'), pickEl = $('pick');
let pending = null;
const EDGE = '0 0 0 1px rgba(255,255,255,.9), 0 18px 60px rgba(0,0,0,.2)';
function rects(){
  const W = innerWidth, H = innerHeight, m = Math.min(W, H)*.06;
  return {full: {left:'0px', top:'0px', width:W+'px', height:H+'px'}, apart: {left:m+'px', top:m+'px', width:(W-2*m)+'px', height:(H-2*m)+'px'}};
}
function keep(size){
  if (!pending) return;
  const {it, el} = pending; pending = null;
  it.size = SIZES.includes(size) ? size : .75;
  items.unshift(it); store.set('sky-archive-v1', items);
  document.body.classList.remove('asking');
  lift(it, el);
}
function letGo(){
  if (!pending) return;
  const {el} = pending; pending = null;
  document.body.classList.remove('asking');
  el.animate([{opacity:1},{opacity:0}], {duration:300, fill:'forwards'}).onfinish = () => el.remove();
}
pickEl.querySelectorAll('button').forEach(b => b.addEventListener('click', () => keep(+b.dataset.size)));
cam.addEventListener('click', capture);
addEventListener('keydown', e => { if (e.key === 'Escape' && pending) letGo(); });

/* the still frame: lifted out of the live sky, then carried into the square of the sky I keep */
function lift(it, el){
  const arrive = () => { renderCount(true); if (tab === 'kept') renderKept(); };
  const a = $('thumb').getBoundingClientRect();
  const end = {left: a.left + 'px', top: a.top + 'px', width: a.width + 'px', height: a.height + 'px'};
  el.classList.remove('held');
  if (calm.matches){
    el.animate([{opacity:1},{opacity:0}], {duration:500, fill:'forwards'}).onfinish = () => { el.remove(); arrive(); };
    return;
  }
  el.animate([{...rects().apart, boxShadow:EDGE}, {...end, boxShadow:EDGE}], {duration:800, easing:'cubic-bezier(.7,0,.2,1)', fill:'both'}).onfinish = () => { el.remove(); arrive(); };
}

/* ================= 8. The sheet: Kept / Shared / Origin ================= */
let tab = 'now';
const grid = $('grid');
function save(){ store.set('sky-archive-v1', items); }
function span(list){                   // "23 Nov 2026 – 07 Dec 2026", or one date
  if (!list.length) return '';
  const d = it => (it.date || '').replace(/^\w{3} /, '');
  const a = d(list[list.length - 1]), b = d(list[0]);
  return a === b ? a : `${a} – ${b}`;
}
const places = list => [...new Set(list.map(it => it.place).filter(Boolean))];

/* the square at bottom left is the sky I keep itself, so every capture visibly changes it */
function renderCount(tick){
  const n = items.length, mine = blend(items);
  $('count').textContent = n;
  $('thumb').style.background = mine ? skyCSS(mine) : 'transparent';
  if (tick){ const b = $('count'); b.classList.remove('tick'); void b.offsetWidth; b.classList.add('tick'); }
}
function squares(box, list, line, rest, open){      // earliest first, three sizes, like the poster
  box.textContent = '';
  for (let i = list.length - 1; i >= 0; i--){
    const it = list[i], b = el(open ? 'button' : 'div', {className:'sq'});
    if (open) b.type = 'button';
    b.style.setProperty('--s', sizeOf(it));
    b.style.background = skyCSS(it);
    const text = [where(it), it.date, when(it), '×' + sizeOf(it)].filter(Boolean).join(' · ');
    b.setAttribute('aria-label', text);
    if (line) b.addEventListener('mouseenter', () => line.textContent = text);     // only where a square cannot be opened
    if (open) b.addEventListener('click', () => open(i));
    box.appendChild(b);
  }
  if (line){ box.onmouseleave = () => line.textContent = rest; line.textContent = rest; }
}
function renderKept(){
  const n = items.length;
  $('keptFacts').textContent = n ? [plural(n, 'sky', 'skies'), span(items)].join(' · ') : '';
  $('empty').hidden = n > 0;
  $('showMine').disabled = !n;
  squares(grid, items, null, '', openView);
}

/* The sheet covers the whole screen: the album (mine or everyone's) or Origin. Leave with × or Esc. */
function openSheet(t){
  tab = t;
  $('paneKept').hidden = t !== 'kept'; $('paneShared').hidden = t !== 'shared'; $('paneOrigin').hidden = t !== 'origin';
  if (t === 'kept') renderKept();
  if (t === 'shared'){ renderShared(); loadShared(); }
  clearInterval(sharedTimer);
  if (t === 'shared') sharedTimer = setInterval(loadShared, 60*1000);       // the shared sky keeps changing while it is open
  $('archive').classList.add('open'); document.body.classList.add('archive-open');
  $('archive').querySelector('.scroll').scrollTop = 0;
}
function closeArchive(){
  $('archive').classList.remove('open'); document.body.classList.remove('archive-open');
  clearInterval(sharedTimer); tab = 'now';
}
$('openOrigin').addEventListener('click', () => openSheet('origin'));
$('toShared').addEventListener('click', () => openSheet('shared'));
$('toKept').addEventListener('click', () => openSheet('kept'));
$('openArchive').addEventListener('click', () => openSheet('kept'));
$('closeArchive').addEventListener('click', closeArchive);

/* ---- every sky as one, large: mine, or everyone's ---- */
let mineKind = 'kept';
const setOf = kind => kind === 'shared' ? shared : items;
const nameOf = kind => kind === 'shared' ? 'The sky we share' : 'The sky I keep';
function openMine(kind){
  const list = setOf(kind), one = blend(list); if (!one) return;
  mineKind = kind;
  $('mineSky').style.background = skyCSS(one);
  const [ink, inv] = inkOf(one); $('mine').style.setProperty('--ink', ink); $('mine').style.setProperty('--ink-inv', inv);
  $('mineFacts').textContent = [nameOf(kind), plural(list.length, 'sky', 'skies'), kind === 'shared' ? 'last 24 hours' : span(list)].join(' · ');
  $('mine').classList.add('open');
}
function closeMine(){ $('mine').classList.remove('open'); }
$('showMine').addEventListener('click', () => openMine('kept'));
$('showOurs').addEventListener('click', () => openMine('shared'));
$('mineClose').addEventListener('click', closeMine);
$('mineSky').addEventListener('click', closeMine);

/* the title is the way home: back to the live sky, the live clock, nothing open */
function goHome(){
  if (vi >= 0) closeView();
  closeShot(); closeMine(); closeArchive();
  scrub = null; lastStamp = '';
  timeEl.value = liveMinutes(); markTime(); done();
}
document.querySelectorAll('.home').forEach(b => b.addEventListener('click', goHome));

/* ---- one kept sky, large ---- */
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
  $('vIndex').textContent = `No. ${items.length - vi} / ${items.length}`;
  markView();
  $('view').classList.add('open');
  drawStrip();
}
function markView(){
  const it = items[vi]; if (!it) return;
  // sharing is a choice made per sky, and only for skies kept live (not ones made with the time slider)
  const b = $('vShare'), note = $('vShareNote');
  b.hidden = !sharedOn() || !!it.manual; note.hidden = !sharedOn() || !it.manual;
  note.textContent = 'Kept with the time slider. Only live skies can be shared.';
  b.disabled = !!it.shared; b.textContent = it.shared ? 'In the sky we share' : 'Add to the sky we share';
}
$('vShare').addEventListener('click', async () => {
  const it = items[vi], b = $('vShare'); if (!it || it.shared) return;
  b.disabled = true; b.textContent = 'Adding…';
  try{ await shareSky(it); it.shared = true; save(); }
  catch(err){ console.warn('Could not share this sky:', err); b.disabled = false; b.textContent = 'Could not reach the shared sky. Try again'; return; }
  if (items[vi] === it) markView();
});

/* the row of kept skies under one of them: earliest on the left, the current one larger */
let stripSig = '';
function drawStrip(){
  const box = $('vstrip'), n = items.length, sig = n + ':' + (n ? items[0].id : '');
  if (sig !== stripSig){                       // rebuild only when the collection itself changed
    stripSig = sig; box.textContent = '';
    for (let i = n - 1; i >= 0; i--){
      const it = items[i], b = el('button', {type:'button'});
      b.style.background = skyCSS(it); b.dataset.i = i;
      b.setAttribute('aria-label', `No. ${n - i}, ${where(it)}, ${it.date}`);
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
/* on a phone: swipe left or right to move through the kept skies */
let swipeX = null;
$('view').addEventListener('touchstart', e => { swipeX = e.target.closest('#vstrip, .vtools') ? null : e.touches[0].clientX; }, {passive:true});
$('view').addEventListener('touchend', e => {
  if (swipeX == null || vi < 0) return;
  const dx = e.changedTouches[0].clientX - swipeX; swipeX = null;
  if (Math.abs(dx) > 45) openView(dx < 0 ? vi - 1 : vi + 1);   // swipe left = later
});
function closeView(){ $('view').classList.remove('open'); vi = -1; }
$('vClose').addEventListener('click', closeView);
$('vsky').addEventListener('click', closeView);              // clicking the sky itself also leaves
addEventListener('keydown', e => {
  const viewing = vi >= 0, inArchive = $('archive').classList.contains('open');
  if (e.key === 'Escape'){ !$('shot').hidden ? closeShot() : $('mine').classList.contains('open') ? closeMine() : viewing ? closeView() : inArchive && closeArchive(); }
  else if (viewing && e.key === 'ArrowLeft') openView(vi + 1);
  else if (viewing && e.key === 'ArrowRight') openView(vi - 1);
});

/* ================= 9. The sky we share =================
   A real shared table, read and written with fetch(). Nothing is sent unless a visitor presses
   "Add to the sky we share" on one of their own kept skies, and only this is sent: the colours, the size,
   the city and country, and the local date and time. No name, no coordinates, no device information.
   Until SHARED (top of this file) is filled in, this whole section stays hidden. Nothing here is ever simulated. */
const sharedOn = () => /^https:\/\/\S+$/.test(SHARED.url) && SHARED.key.length > 20;
const sharedApi = (path, opt = {}) => fetch(SHARED.url.replace(/\/+$/, '') + '/rest/v1/' + path, {
  ...opt, headers: {apikey: SHARED.key, ...(SHARED.key.startsWith('sb_') ? {} : {Authorization: 'Bearer ' + SHARED.key}), 'Content-Type': 'application/json', ...(opt.headers || {})}
});
async function shareSky(it){
  const r = await sharedApi('skies', {method:'POST', headers:{Prefer:'return=minimal'}, body: JSON.stringify({
    stops: it.stops, gray: it.gray, veil: it.veil != null ? it.veil : 0, size: sizeOf(it),
    place: it.place || '', country: it.country || '', local_date: it.date || '', local_time: it.time || '', zone: it.zone || ''
  })});
  if (!r.ok) throw new Error('HTTP ' + r.status);
}
function cleanRow(r){                  // never trust what comes back: keep only rows shaped like a sky
  const hexes = Array.isArray(r.stops) && r.stops.length >= 2 && r.stops.length <= 12 && r.stops.every(h => typeof h === 'string' && /^#[0-9a-f]{6}$/i.test(h));
  const gray = Array.isArray(r.gray) && r.gray.length === 3 && r.gray.every(v => Number.isFinite(+v) && v >= 0 && v <= 255);
  if (!hexes || !gray) return null;
  const txt = v => String(v == null ? '' : v).slice(0, 80);
  return {stops: r.stops, gray: r.gray.map(Number), veil: Math.min(1, Math.max(0, +r.veil || 0)), size: SIZES.includes(+r.size) ? +r.size : .75,
          place: txt(r.place), country: txt(r.country), date: txt(r.local_date), time: txt(r.local_time), zone: txt(r.zone), at: Date.parse(r.created_at) || 0};
}
let shared = [], sharedState = 'idle', sharedRead = '', sharedTimer = 0;
async function loadShared(){
  if (!sharedOn()) return;
  const since = new Date(Date.now() - 24*60*60*1000).toISOString();        // the last 24 hours
  try{
    const r = await sharedApi(`skies?select=stops,gray,veil,size,place,country,local_date,local_time,zone,created_at&created_at=gte.${encodeURIComponent(since)}&order=created_at.desc&limit=500`);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    shared = (await r.json()).map(cleanRow).filter(Boolean);                // newest first, like the kept skies
    sharedState = 'ok'; sharedRead = new Date().toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'});
  }catch(err){ console.warn('Could not read the shared sky:', err); sharedState = 'error'; }
  if (tab === 'shared') renderShared();
}
function renderShared(){
  const n = shared.length, empty = $('sharedEmpty');
  $('sharedFacts').textContent =
    sharedState === 'error' ? 'Could not be reached' :
    sharedState !== 'ok'    ? 'Reading…' :
    n ? [plural(n, 'sky', 'skies'), plural(places(shared).length, 'place'), 'last 24 hours'].join(' · ') : '';
  empty.hidden = !(sharedState === 'ok' && !n);
  empty.textContent = 'No skies in the last 24 hours';
  $('showOurs').disabled = !n;
  squares($('sharedGrid'), shared, $('sharedLine'), '', null);
}

/* ================= 10. Taking something away: images made in the browser ================= */
function paintSky(ctx, s, x, y, w, h){
  const g = ctx.createLinearGradient(0, y, 0, y + h), n = s.stops.length, old = s.veil == null && n === 4;
  s.stops.forEach((c, i) => g.addColorStop(old ? LEGACY_STOPS[i]/100 : i/(n - 1), c));
  ctx.fillStyle = g; ctx.fillRect(x, y, w, h);
  const a = s.veil != null ? +s.veil : (+s.cloud || 0)*.8;
  if (a > 0){ ctx.fillStyle = `rgba(${s.gray.join(',')},${a})`; ctx.fillRect(x, y, w, h); }
}
async function canvasOf(w, h){
  try{ await document.fonts.ready; }catch(e){}
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d'), fam = getComputedStyle(document.body).fontFamily;
  const type = (px, color, ls) => { ctx.font = `${px}px ${fam}`; ctx.fillStyle = color; try{ ctx.letterSpacing = (ls == null ? px*.05 : ls) + 'px'; }catch(e){} };
  return {c, ctx, type};
}
const stamp = () => { const d = new Date(); return `${d.getFullYear()}-${two(d.getMonth()+1)}-${two(d.getDate())}`; };

/* every sky as one, alone */
async function imageOf(kind){
  const list = setOf(kind), one = blend(list); if (!one) return;
  const W = 1600, H = 2000, {c, ctx, type} = await canvasOf(W, H);
  paintSky(ctx, one, 0, 0, W, H);
  const [ink] = inkOf({stops: one.stops.slice(-6)});
  type(26, ink); ctx.textBaseline = 'alphabetic';
  ctx.fillText(nameOf(kind).toUpperCase(), 70, H - 104);
  ctx.globalAlpha = .8; ctx.fillText([plural(list.length, 'sky', 'skies'), kind === 'shared' ? 'last 24 hours' : span(list)].join(' · ').toUpperCase(), 70, H - 66); ctx.globalAlpha = 1;
  deliver(c, `${kind === 'shared' ? 'the-sky-we-share' : 'the-sky-i-keep'}-${stamp()}.png`);
}
/* hand the image over: start a download, and also hold it up so it can be kept by hand (long-press, right-click) */
let shotUrl = '';
function deliver(canvas, name){
  canvas.toBlob(blob => {
    if (!blob) return;
    if (shotUrl) URL.revokeObjectURL(shotUrl);
    shotUrl = URL.createObjectURL(blob);
    try{ const a = el('a', {href: shotUrl, download: name}); document.body.appendChild(a); a.click(); a.remove(); }catch(e){}
    $('shotImg').src = shotUrl; $('shotImg').alt = name;
    $('shotNote').textContent = `${name} · If nothing downloaded, press and hold the image, or right-click it, to save it`;
    $('shot').hidden = false;
  }, 'image/png');
}
function closeShot(){ $('shot').hidden = true; }
$('shotClose').addEventListener('click', closeShot);
$('shot').addEventListener('click', e => { if (e.target === $('shot')) closeShot(); });
$('saveSky').addEventListener('click', () => imageOf(mineKind));

/* ================= 11. Origin ================= */
$('paletteStrip').style.background = `var(--grain),linear-gradient(transparent,transparent),linear-gradient(to bottom,${PALETTE.join(',')})`;
$('fivePlaces').textContent = FEATURED.map(c => c.name).join('  |  ');       // as on the poster: named, not a menu
document.querySelectorAll('.oimg img').forEach(img => {                   // optional images: a missing file leaves no gap
  const drop = () => img.closest('figure').remove();
  img.addEventListener('error', drop);
  if (img.complete && !img.naturalWidth) drop();
});

/* ================= 12. Start ================= */
// A place from the diary holds the screen until (and unless) the browser shares a location. It is never labelled as "current".
setPlace(FEATURED.find(c => c.tz === browserTz) || FEATURED[2]);
$('toShared').hidden = !sharedOn();
renderCount();
requestAnimationFrame(frame);
locate(false);
})();