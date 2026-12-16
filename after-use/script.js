"use strict";
/* =====================================================================================================================
   STRUCTURE
     1. measuring   camera -> movement numbers, microphone -> voice numbers, 20 times a second
     2. keeping     optional: the original video (with sound) and the original audio, recorded by the browser itself
     3. drawing     paint(ctx, record, options, row0, row1) draws any stretch of rows of a record. Screen tiles, the PNG,
                    and the printer strips are all made by this one function, so they cannot disagree.
     4. recording   start / stop. No prompt, no set length. One recording = one record with its own identity.
     5. records     kept in this browser's own storage (IndexedDB), exported as a PNG or as a ZIP of everything
     6. printing    1-bit strips sent to the bridge while recording, never the same rows twice
   A record: { id, startMs, endMs, durationMs, timeZone, utcOffsetMin, kind, hasVoice, samples, audio, video, generated }
   A sample: [t ms, activity 0..1, centre x, centre y, spread, drift x, drift y, voice level 0..1, speaking 0/1, utterance ms]
       x is in mirror coordinates (0 = left of the preview). x and y are -1 while nothing moves.
   ===================================================================================================================== */
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v)), lerp = (a, b, t) => a + (b - a) * t, sleep = ms => new Promise(r => setTimeout(r, ms));
const h32 = n => { n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d); n = Math.imul(n ^ (n >>> 12), 0x297a2d39); n ^= n >>> 15; return (n >>> 0) / 4294967296; };
const RPS = 12, W0 = 576, ML = 62, MR = 18, HEAD = 152, FOOT = 176, TICK = 50, TILE = 360, VERSION = "after-use-diary-2";
const p2 = n => String(n).padStart(2, "0");
const clock = ms => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
const dateLong = ms => new Date(ms).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
const dateDots = ms => { const d = new Date(ms); return `${d.getFullYear()}.${p2(d.getMonth() + 1)}.${p2(d.getDate())}`; };
const idOf = ms => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}_${p2(d.getHours())}-${p2(d.getMinutes())}-${p2(d.getSeconds())}`; };
const hms = ms => { const s = Math.max(0, Math.round(ms / 1000)); return `${p2(Math.floor(s / 3600))}:${p2(Math.floor(s / 60) % 60)}:${p2(s % 60)}`; };
const state = { phase: "open", pending: null, kind: "personal", on: false, t0: 0, cur: null, records: [], sel: -1, view: "B", fade: false, timer: 0, lastDraw: 0, busy: false };
const say = t => { $("msg").textContent = t; };
// The page is one of four things: open (a few questions and Begin), rec (a timer and End), reveal (the record, shown for the
// first time, and the choice to keep it or let it go), view (a kept record).
const QUESTIONS = ["How was your day?", "What's on your mind?", "What have you been thinking about lately?", "Is there anything you want to let out?", "What stayed with you today?", "How are things lately?", "What did you notice today?", "How do you feel right now?"];
function setPhase(ph, saved) { state.phase = ph; document.body.dataset.phase = ph; document.body.dataset.saved = saved ? "1" : ""; say("");
  if (ph === "open") { state.sel = -1; state.pending = null; sheetClear(); let q; do { q = QUESTIONS[Math.floor(Math.random() * QUESTIONS.length)]; } while (q === state.lastQ); state.lastQ = q; $("qs").textContent = q; }
  if (ph === "index") { state.sel = -1; state.pending = null; sheetClear(); }
  $("indexB").setAttribute("aria-pressed", ph === "index" || ph === "view"); $("indexB").hidden = !state.records.length; face(); window.scrollTo(0, 0);
  listRecords(); ui(); }

/* ============ 1. MEASURING ============ */
const video = $("video"), ov = $("ov").getContext("2d");
const cam = { stream: null, cv: document.createElement("canvas"), c: null, prev: null, prevMean: null, lastRun: 0, hist: [], act: 0, cx: -1, cy: -1, spread: 0, dx: 0, dy: 0 };
cam.cv.width = 80; cam.cv.height = 60; cam.c = cam.cv.getContext("2d", { willReadFrequently: true });
const mic = { stream: null, ctx: null, an: null, buf: null, src: null, floor: 0.01, level: 0, speaking: false, since: 0, lastLoud: 0, utt: 0, lastT: 0 };

// MOVEMENT: the frame, shrunk to 80 x 60 grey pixels, is compared with the frame before. What changed is movement: its share
// of the picture is the activity, its centre the position, its width the spread, the drift of the centre the direction.
// The raw camera picture is not mirrored; the preview is. Position is therefore flipped here (x = 1 - raw x), once, so that
// the preview, the white overlay on it, and the record all use the mirror's left and right.
function motionStep(now) {
  if (!cam.stream || video.readyState < 2 || now - cam.lastRun < 45) return;
  cam.lastRun = now;
  cam.c.drawImage(video, 0, 0, 80, 60); const d = cam.c.getImageData(0, 0, 80, 60).data, N = 4800, g = new Float32Array(N);
  let mean = 0; for (let i = 0; i < N; i++) { g[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; mean += g[i]; } mean /= N;
  const prev = cam.prev, pm = cam.prevMean; cam.prev = g; cam.prevMean = mean; if (!prev) return;
  const shift = mean - pm;                                                       // the camera changing its exposure is not movement
  let m = 0, sx = 0, sy = 0; const col = new Uint16Array(80), img = ov.createImageData(80, 60);
  for (let i = 0; i < N; i++) { const df = g[i] - prev[i] - shift; if (df > 16 || df < -16) { m++; sx += i % 80; sy += (i / 80) | 0; col[i % 80]++; const j = i * 4; img.data[j] = img.data[j + 1] = img.data[j + 2] = 255; img.data[j + 3] = 220; } }
  const share = m / N, act = share < 0.004 || share > 0.7 ? 0 : clamp(Math.sqrt(share / 0.12), 0, 1);
  ov.putImageData(img, 0, 0);                                                    // drawn unmirrored; the canvas is mirrored by CSS together with the video
  let cx = -1, cy = -1, spread = 0, dx = 0, dy = 0;
  if (act > 0) {
    cx = 1 - (sx / m + 0.5) / 80; cy = (sy / m + 0.5) / 60;
    let a = 0, lo = 0, hi = 79; for (let x = 0; x < 80; x++) { a += col[x]; if (a >= m * 0.1) { lo = x; break; } } a = 0; for (let x = 79; x >= 0; x--) { a += col[x]; if (a >= m * 0.1) { hi = x; break; } }
    spread = (hi - lo + 1) / 80;
    cam.hist.push([now, cx, cy]); while (cam.hist.length && now - cam.hist[0][0] > 400) cam.hist.shift();
    const old = cam.hist.find(q => now - q[0] <= 180) || cam.hist[0];
    if (old && now - old[0] >= 80) { const s = (now - old[0]) / 1000; dx = (cx - old[1]) * (4 / 3) / s; dy = (cy - old[2]) / s; }
  } else cam.hist.length = 0;
  Object.assign(cam, { act: lerp(cam.act, act, act > cam.act ? 0.7 : 0.4), cx, cy, spread, dx: lerp(cam.dx, dx, 0.5), dy: lerp(cam.dy, dy, 0.5) });
  if (cam.act < 0.02) cam.act = 0;
  $("mvSt").textContent = cam.act > 0 ? Math.round(cam.act * 100) + " %" : "still";
}
// VOICE: loudness against the room's own noise. The noise follows quiet quickly, creeps up slowly when it is not speech,
// and all but stands still while speech is heard. Only level, speaking-or-not, and the length of the stretch are measured.
function voiceStep(now) {
  if (!mic.an) return;
  mic.an.getFloatTimeDomainData(mic.buf); let s = 0; for (let i = 0; i < mic.buf.length; i++) s += mic.buf[i] * mic.buf[i];
  const rms = Math.sqrt(s / mic.buf.length), dt = clamp((now - (mic.lastT || now)) / 1000, 0, 0.1), rate = tc => 1 - Math.exp(-dt / tc); mic.lastT = now;
  mic.floor = clamp(lerp(mic.floor, rms, rms < mic.floor ? rate(0.25) : mic.speaking ? rate(120) : rate(4)), 0.0008, 0.05);
  const db = 20 * Math.log10((rms + 1e-6) / mic.floor), level = clamp((db - 5) / 28, 0, 1);
  mic.level = lerp(mic.level, level, level > mic.level ? 0.6 : 0.25);
  if (db > (mic.speaking ? 6 : 8)) { mic.lastLoud = now; if (!mic.speaking) { mic.speaking = true; mic.since = now; } }
  else if (mic.speaking && now - mic.lastLoud > 450) mic.speaking = false;
  mic.utt = mic.speaking ? now - mic.since : 0;
  $("lvl").style.width = Math.round(mic.level * 100) + "%"; $("vcSt").textContent = mic.speaking ? "speaking" : "quiet";
}
async function openInputs() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error("no media"), { name: "NotSupportedError" });
  cam.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user" }, audio: false });
  video.srcObject = cam.stream; await video.play(); Object.assign(cam, { prev: null, prevMean: null, lastRun: performance.now(), act: 0 }); cam.hist.length = 0;
  $("cam").classList.remove("off"); $("camSt").textContent = "on";
  try {
    mic.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
    mic.ctx = new (window.AudioContext || window.webkitAudioContext)(); if (mic.ctx.state === "suspended") await mic.ctx.resume();
    mic.src = mic.ctx.createMediaStreamSource(mic.stream); mic.an = mic.ctx.createAnalyser(); mic.an.fftSize = 1024; mic.buf = new Float32Array(1024); mic.src.connect(mic.an);
    Object.assign(mic, { floor: 0.01, level: 0, speaking: false, utt: 0, lastT: 0 }); $("micSt").textContent = "on"; return true;
  } catch (e) { closeMic(); $("micSt").textContent = "refused"; return false; }
}
function closeMic() { if (mic.stream) mic.stream.getTracks().forEach(t => t.stop()); if (mic.ctx) { try { mic.ctx.close(); } catch (_) {} } Object.assign(mic, { stream: null, ctx: null, an: null, src: null, level: 0, speaking: false, utt: 0 }); $("lvl").style.width = "0"; $("vcSt").textContent = "—"; if ($("micSt").textContent === "on") $("micSt").textContent = "off"; }
function closeInputs() {
  if (cam.stream) cam.stream.getTracks().forEach(t => t.stop()); cam.stream = null; video.pause(); video.srcObject = null; cam.prev = null; cam.act = 0;
  ov.clearRect(0, 0, 80, 60); $("cam").classList.add("off"); $("camSt").textContent = "off"; $("mvSt").textContent = "—"; closeMic(); $("keepSt").textContent = "Nothing is being recorded";
}

/* ============ 2. KEEPING THE ORIGINALS ============
   The browser's own recorder writes the camera picture with its sound, and the sound alone, while the measuring goes on.
   Both start and stop with the recording, so they cover the same stretch of time as the visual. They stay in this browser. */
const keep = { v: null, p: null, a: null, vParts: [], pParts: [], aParts: [], cv: document.createElement("canvas"), cc: null };
keep.cv.width = 640; keep.cv.height = 480; keep.cc = keep.cv.getContext("2d");
const pickType = list => (window.MediaRecorder && list.find(t => MediaRecorder.isTypeSupported(t))) || "";
function recorder(tracks, types, parts) { const type = pickType(types); try { const r = new MediaRecorder(new MediaStream(tracks), type ? { mimeType: type } : {}); r.ondataavailable = e => { if (e.data && e.data.size) parts.push(e.data); }; r.start(1000); return r; } catch (_) { return null; } }
function startKeeping(wantV, wantA) {
  Object.assign(keep, { v: null, p: null, a: null, vParts: [], pParts: [], aParts: [] }); if (!window.MediaRecorder) return;
  const vt = cam.stream && cam.stream.getVideoTracks()[0], at = mic.stream && mic.stream.getAudioTracks()[0];
  // presence: what the system saw. The mirror picture in grey with the white marks where movement was recognised. No sound:
  // what was said is not at this layer.
  if (wantV && vt) { keepFrame(); const ct = keep.cv.captureStream ? keep.cv.captureStream(30).getVideoTracks()[0] : null;
    if (ct) keep.p = recorder([ct], ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm", "video/mp4"], keep.pParts); }
  // voice: the microphone, as it was
  if (wantA && at) keep.a = recorder([at], ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"], keep.aParts);
}
function keepFrame() { const c = keep.cc; c.save(); c.globalCompositeOperation = "source-over"; c.translate(640, 0); c.scale(-1, 1); c.filter = "grayscale(1) contrast(1.1)";
  if (video.readyState >= 2) c.drawImage(video, 0, 0, 640, 480); else { c.fillStyle = "#000"; c.fillRect(0, 0, 640, 480); }
  c.filter = "none"; c.globalCompositeOperation = "screen"; c.imageSmoothingEnabled = false; c.drawImage($("ov"), 0, 0, 640, 480); c.restore(); }
// resolves only when every recorder has written its last piece: a record is not offered for export before this
function stopKeeping() {
  const end = (r, parts) => !r ? Promise.resolve(null) : new Promise(res => { let done = false; const fin = () => { if (done) return; done = true; res(parts.length ? new Blob(parts, { type: (r.mimeType || "").split(";")[0] || "video/webm" }) : null); };
    r.onstop = fin; r.onerror = fin; try { r.state !== "inactive" ? r.stop() : fin(); } catch (_) { fin(); } setTimeout(fin, 5000); });
  return Promise.all([end(keep.v, keep.vParts), end(keep.p, keep.pParts), end(keep.a, keep.aParts)]);
}
const extOf = b => !b ? "" : /mp4/.test(b.type) ? "mp4" : /ogg/.test(b.type) ? "ogg" : "webm";

/* ============ 3. DRAWING ============
   Everything is in dots of an 80 mm receipt at 8 dots per mm: 576 wide. k scales it (1 on screen and on paper, 2 in the PNG).
   A record is HEAD rows of text, then 12 rows for every second, then FOOT rows of text. paint() draws rows row0..row1 of that.
   Where a mark has to fall "somewhere" inside a cluster, the place is fixed by the number of its sample, so the same record
   always gives the same picture, whichever rows are asked for. */
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const FONT = (px, bold) => `${bold ? "700 " : ""}${px}px "IBM Plex Mono", ui-monospace, Menlo, monospace`;
const layout = (e, o) => { const dur = o.dur != null ? o.dur : e.durationMs, rows = Math.max(1, Math.ceil(dur / 1000 * RPS)); return { dur, rows, H: HEAD + rows + (o.open ? 0 : FOOT) }; };
function idxAt(S, t) { let a = 0, b = S.length - 1, r = -1; while (a <= b) { const m = (a + b) >> 1; if (S[m][0] <= t) { r = m; a = m + 1; } else b = m - 1; } return r; }
function voiceX(e) {            // where the voice is placed: the position of the last movement, eased. Extended as the record grows.
  const S = e.samples, a = e._xv || (e._xv = []); let xv = a.length ? a[a.length - 1] : 0.5;
  for (let i = a.length; i < S.length; i++) { if (S[i][2] >= 0) xv = lerp(xv, S[i][2], 0.12); a.push(xv); } return a;
}
function paint(c, e, o, y0, y1) {
  const k = o.k || 1, W = W0 * k, L = layout(e, o), Wd = W0 - ML - MR, voice = (o.mode || "B") === "B" && e.hasVoice;
  c.save(); c.fillStyle = "#fff"; c.fillRect(0, 0, W, (y1 - y0) * k); c.translate(0, -y0 * k); c.fillStyle = "#000"; c.strokeStyle = "#000"; c.textBaseline = "top";
  // ---- top: what is known when the recording starts
  // Set like a receipt: the name centred, broken rules, a label at the left edge and its value at the right.
  const E0 = 18, E1 = W0 - MR, rule = y => { for (let x = E0; x < E1; x += 14) c.fillRect(x * k, y * k, Math.min(8, E1 - x) * k, 2 * k); },
    row = (y, label, value) => { c.font = FONT(20 * k); c.textAlign = "left"; c.fillText(label, E0 * k, y * k); c.textAlign = "right"; c.fillText(value, E1 * k, y * k); c.textAlign = "left"; },
    mid = (y, text, px, bold) => { c.font = FONT(px * k, bold); c.textAlign = "center"; c.fillText(text, (E0 + E1) / 2 * k, y * k); c.textAlign = "left"; };
  if (y0 < HEAD) { mid(18, "AFTER USE", 24, true); rule(56); row(72, "DATE", dateDots(e.startMs)); row(100, "START", clock(e.startMs)); rule(134); }
  // ---- the time itself
  const b0 = Math.max(y0, HEAD), b1 = Math.min(y1, HEAD + L.rows);
  if (b1 > b0) {
    c.save(); c.beginPath(); c.rect(0, b0 * k, W, (b1 - b0) * k); c.clip();
    const S = e.samples, tA = (b0 - HEAD - 34) / RPS * 1000, tB = Math.min(L.dur, (b1 - HEAD + 34) / RPS * 1000), Y = t => (HEAD + t / 1000 * RPS) * k, X = v => (ML + v * Wd) * k;
    // voice: a fixed dot screen (7 across, 4 down). A point is inked while speech is heard, inside a band around the last movement.
    if (voice) { const xvA = voiceX(e), gx = 7 * k;
      for (let jy = Math.max(0, Math.floor((b0 - HEAD) / 4) - 1); jy * 4 <= b1 - HEAD + 4; jy++) {
        const t = jy * 4 / RPS * 1000; if (t > L.dur) break; const si = idxAt(S, t); if (si < 0) continue; const s = S[si]; if (!s[8] || t - s[0] > 200) continue;
        const lv = s[7], hw = (14 + 120 * lv) * k, dens = (0.45 + 0.55 * lv) * (0.5 + 0.5 * Math.min(1, s[9] / 8000)), r = (0.85 + 0.75 * lv) * k, o2 = jy & 1 ? gx / 2 : 0, xc = X(xvA[si]);
        for (let ix = Math.ceil((xc - hw - o2) / gx); ix * gx + o2 <= xc + hw; ix++) { const px = ix * gx + o2, d = Math.abs(px - xc) / hw; if (px < (ML - 6) * k || px > W - 4 * k) continue;
          if (h32(ix * 73856093 + jy * 19349663) < dens * Math.pow(1 - d, 0.7)) { c.beginPath(); c.arc(px, (HEAD + jy * 4) * k, r, 0, 6.3); c.fill(); } } } }
    // movement
    c.lineCap = "round";
    for (let i = Math.max(0, idxAt(S, tA)); i < S.length; i++) {
      const s = S[i]; if (s[0] > tB) break; const a = s[1]; if (!(a > 0) || s[2] < 0) continue;
      const x = X(s[2]), y = Y(s[0]), sp = Math.hypot(s[5], s[6]), lean = sp > 0.05 ? s[5] / sp : 0, th0 = lean * 0.87, pv = i ? S[i - 1] : null;
      if (pv && pv[1] > 0 && pv[2] >= 0 && s[0] - pv[0] <= 160) { c.lineWidth = k; c.beginPath(); c.moveTo(X(pv[2]), Y(pv[0])); c.lineTo(x, y); c.stroke(); }
      const n = 1 + Math.round(a * 5), reach = s[4] * Wd * k * 0.5;
      for (let j = 0; j < n; j++) { const q = i * 31 + j * 977, ox = j ? (h32(q) - 0.5) * 2 * reach : 0, oy = j ? (h32(q + 1) - 0.5) * 8 * k : 0;
        const len = (4 + 15 * a) * (0.6 + 0.8 * h32(q + 2)) * k, th = th0 + (h32(q + 3) - 0.5) * 0.35, hx = Math.sin(th) * len / 2, hy = Math.cos(th) * len / 2;
        c.lineWidth = (1.1 + 4.4 * a) * (j ? 0.45 + 0.4 * h32(q + 4) : 1) * k; c.beginPath(); c.moveTo(x + ox - hx, y + oy - hy); c.lineTo(x + ox + hx, y + oy + hy); c.stroke(); }
      const dots = Math.round(a * 5);
      for (let j = 0; j < dots; j++) { const q = i * 131 + j * 7919 + 5, ox = (h32(q) - 0.5) * 2 * (reach + 14 * k), oy = (h32(q + 1) - 0.5) * 12 * k; c.beginPath(); c.arc(x + ox, y + oy, 0.9 * k, 0, 6.3); c.fill(); }
    }
    c.restore();
    // the left column: a tick every ten seconds; at every full minute, the clock time of that row
    for (let t = Math.max(0, Math.floor(((b0 - HEAD) / RPS * 1000 - 2000) / 10000) * 10000); t <= L.dur && t <= (b1 - HEAD) / RPS * 1000 + 1000; t += 10000) {
      const y = Math.round(HEAD + t / 1000 * RPS) * k, minute = t > 0 && t % 60000 === 0; c.fillRect(6 * k, y, (minute ? 48 : 5) * k, k);
      if (minute) { c.font = FONT(8 * k); c.fillText(clock(e.startMs + t), 6 * k, y + 3 * k); } }
  }
  // ---- bottom: what is only known when it is over
  if (!o.open && y1 > HEAD + L.rows) { const f = HEAD + L.rows;
    rule(f + 14); row(f + 30, "END", clock(e.endMs)); row(f + 58, "DURATION", hms(e.durationMs)); rule(f + 92); mid(f + 108, "NO. " + e.id, 18); }
  c.restore();
  // ---- fading (screen and PNG only): older rows are thinned through a 4 x 4 dither pattern, the newest stay solid
  if (o.fade && b1 > b0) { const top = (b0 - y0) * k, h = (b1 - b0) * k, im = c.getImageData(0, top, W, h), d = im.data;
    for (let y = 0; y < h; y++) { const row = (b0 - HEAD) * k + y, lv = lerp(0.28, 1, row / (L.rows * k)) * 16; for (let x = 0; x < W; x++) { const p = (y * W + x) * 4; if (d[p] < 128 && BAYER[((row / k | 0) & 3) * 4 + ((x / k | 0) & 3)] >= lv) d[p] = d[p + 1] = d[p + 2] = 255; } }
    c.putImageData(im, 0, top); }
}
// One stretch of rows as its own canvas. The browser rasterises a stroke slightly differently when it runs off the edge of
// a canvas, so the stretch is drawn with 44 spare rows above and below (further than any mark that touches it can reach)
// and the middle is cut out. That makes a row come out the same whatever stretch it is drawn in: tile, PNG slice or printer strip.
const PAD = 44;
function band(e, o, y0, y1) { const k = o.k || 1, big = document.createElement("canvas"); big.width = W0 * k; big.height = (y1 - y0 + 2 * PAD) * k; paint(big.getContext("2d", { willReadFrequently: true }), e, o, y0 - PAD, y1 + PAD);
  const cv = document.createElement("canvas"); cv.width = W0 * k; cv.height = Math.max(1, (y1 - y0) * k); cv.getContext("2d", { willReadFrequently: true }).drawImage(big, 0, -PAD * k); return cv; }

/* ---- the sheet on screen: the record as a column of tiles, so that any length can be shown ---- */
const sheet = { tiles: [], e: null, o: null };
function sheetClear() { for (const t of sheet.tiles) t.remove(); sheet.tiles = []; sheet.e = null; }
function sheetDraw(e, o, live) {
  const L = layout(e, o), n = Math.ceil(L.H / TILE), box = $("sheet"), kk = (window.devicePixelRatio || 1) >= 1.5 ? 2 : 1;      // sharp on dense screens
  if (sheet.e !== e) { sheetClear(); sheet.e = e; }
  while (sheet.tiles.length > n) sheet.tiles.pop().remove();
  const from = live ? Math.max(0, Math.min(sheet.tiles.length, n) - 2) : 0;          // while recording only the last two tiles can still change
  for (let i = from; i < n; i++) { const y0 = i * TILE, y1 = Math.min(L.H, y0 + TILE); let cv = sheet.tiles[i]; if (!cv) { cv = document.createElement("canvas"); box.appendChild(cv); sheet.tiles[i] = cv; }
    if (cv.width !== W0 * kk || cv.height !== (y1 - y0) * kk) { cv.width = W0 * kk; cv.height = (y1 - y0) * kk; } cv.getContext("2d").drawImage(band(e, { ...o, k: kk }, y0, y1), 0, 0); }
  if (live) box.scrollTop = box.scrollHeight;
}

/* ============ 4. RECORDING ============ */
function kindUI() {
  const pub = state.kind === "public", on = state.on; $("kindP").setAttribute("aria-pressed", !pub); $("kindL").setAttribute("aria-pressed", pub); $("kindP").disabled = $("kindL").disabled = on;
  $("consentRow").hidden = !pub; const allowed = !pub || $("consent").checked;
  for (const id of ["keepV", "keepA"]) { $(id).disabled = on || !allowed; if (!allowed) $(id).checked = false; $(id).parentElement.classList.toggle("off", on || !allowed); }
  $("consent").disabled = on;
  const v = $("keepV").checked && !$("keepV").disabled, au = $("keepA").checked && !$("keepA").disabled;
  $("will").textContent = v || au ? `${v && au ? "Video and voice are" : v ? "Video is" : "Voice is"} recorded privately.` : "No video or voice is recorded.";
}
$("kindP").onclick = () => { state.kind = "personal"; $("keepV").checked = $("keepA").checked = true; kindUI(); };
$("kindL").onclick = () => { state.kind = "public"; $("consent").checked = false; kindUI(); };
$("consent").onchange = kindUI; $("keepV").onchange = kindUI; $("keepA").onchange = kindUI;
function ui() {
  const on = state.on, e = shown(); $("recL").textContent = on ? "End" : "Begin"; $("rec").setAttribute("aria-pressed", on); $("rec").disabled = state.busy; face();
  for (const id of ["expVisual", "again"]) $(id).disabled = state.busy; $("expRecord").disabled = state.busy || !e || !e.finalized; $("del").disabled = state.phase !== "view" || !e || state.busy; $("sim").disabled = on || state.busy;
  kindUI(); prUI();
}
function face() {
  const e = state.on ? state.cur : shown(); $("dateL").textContent = dateDots(e ? e.startMs : Date.now()); $("day").textContent = dateLong(Date.now()); if (state.phase === "view") $("avail").textContent = document.body.dataset.saved ? "Kept" : e ? `${dateLong(e.startMs)}, ${new Date(e.startMs).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}` : "";
  if (!state.on) $("timer").textContent = e ? hms(e.durationMs) : "00:00:00";
}
setInterval(() => { if (!state.on && !shown()) face(); }, 30000);
async function start() {
  if (state.on || state.busy) return; state.busy = true; ui(); say("");
  let micOk = false;
  try { micOk = await openInputs(); }
  catch (err) { closeInputs(); state.busy = false; ui(); const blocked = err && (err.name === "NotAllowedError" || err.name === "SecurityError");
    say(blocked ? "The camera was refused." : "No camera could be opened."); return; }
  const wantV = $("keepV").checked && !$("keepV").disabled, wantA = $("keepA").checked && !$("keepA").disabled;
  const startMs = Date.now(); let id = idOf(startMs); while (state.records.some(r => r.id === id)) id += "_b";
  state.cur = { id, startMs, endMs: startMs, durationMs: 0, timeZone: (Intl.DateTimeFormat().resolvedOptions().timeZone || ""), utcOffsetMin: -new Date(startMs).getTimezoneOffset(), kind: state.kind, hasVoice: micOk, samples: [], audio: null, video: null, finalized: false };
  startKeeping(wantV, wantA);
  $("indT").textContent = keep.p || keep.a ? "Recording " + [keep.p && "video", keep.a && "voice"].filter(Boolean).join(" and ") : "Recording";       // always says what is being recorded
  state.on = true; state.busy = false; state.t0 = performance.now(); state.lastS = -1e9; state.sel = -1; setView(micOk ? "B" : "A"); $("timer").textContent = "00:00:00";
  setPhase("rec");
  say(micOk ? "" : "The microphone was refused: movement only.");
  prBegin(state.cur);
  clearInterval(state.timer); state.timer = setInterval(loop, 33);
}
function loop() {
  if (!state.on) return; const now = performance.now(), e = state.cur, t = now - state.t0;
  motionStep(now); voiceStep(now); if (keep.p) keepFrame();
  if (t - state.lastS >= TICK) { state.lastS = t;
    e.samples.push([Math.round(t), +cam.act.toFixed(3), cam.act > 0 ? +cam.cx.toFixed(4) : -1, cam.act > 0 ? +cam.cy.toFixed(4) : -1, +cam.spread.toFixed(3), +cam.dx.toFixed(3), +cam.dy.toFixed(3), e.hasVoice ? +mic.level.toFixed(3) : 0, e.hasVoice && mic.speaking ? 1 : 0, e.hasVoice ? Math.round(mic.utt) : 0]); }
  e.durationMs = t; $("timer").textContent = hms(t);
  if (now - state.lastDraw > 250) { state.lastDraw = now; prLive(e, t); }          // the record is being made, but it is not shown until it is over
}
async function stop() {
  if (!state.on) return; state.on = false; clearInterval(state.timer); state.busy = true;
  const e = state.cur; e.durationMs = Math.round(performance.now() - state.t0); e.endMs = e.startMs + e.durationMs; ui();
  const [, pv, a] = await stopKeeping(); closeInputs(); state.cur = null; state.busy = false;
  if (e.durationMs < 1500) { prAbort(); setPhase("open"); return; }
  e.video = pv; e.audio = a; e.finalized = true; prEnd(e);
  state.pending = e; setPhase("reveal"); sheetDraw(e, viewOpts(e), false); window.scrollTo(0, 0); issue();          // seen now for the first time
}
// Keep: the record goes into this browser's archive and its package is written to the computer. Let go: it is gone, all of it.
// A finished record is issued for thirty seconds. Downloading it, whole or as an image, keeps it: it goes into this
// browser's archive. Otherwise it is gone when the time is up, with its video, voice and measurements.
const STAY = 30000; let stay = { until: 0, hold: 0, timer: 0 };
function issue() { clearInterval(stay.timer); stay.until = Date.now() + STAY; stay.hold = 0; stay.timer = setInterval(stayTick, 250); stayTick(); }
function stayTick() {
  if (state.phase !== "reveal" || !state.pending) { clearInterval(stay.timer); return; }
  if (stay.hold) return;                                                  // a download is being made: the clock waits for it
  const left = stay.until - Date.now(); if (left <= 0) { clearInterval(stay.timer); discard(); setPhase("open"); return; }
  $("avail").textContent = "Available for 00:" + p2(Math.ceil(left / 1000));
}
function discard() { const e = state.pending; if (e) { e.video = e.audio = null; e.samples = []; } state.pending = null; }
// One download, of a record on screen. If that record was still only issued, a successful download is what keeps it.
async function take(make) { const e = shown(); if (!e || state.busy) return; const issued = e === state.pending; state.busy = true; ui(); say(""); if (issued) stay.hold = Date.now();
  try { const [name, blob] = await make(e); if (issued) await addRecord(e); download(name, blob); }
  catch (err) { say("It could not be made: " + (err.message || err)); if (issued) { stay.until += Date.now() - stay.hold; stay.hold = 0; } state.busy = false; ui(); return; }
  state.busy = false; if (issued) { clearInterval(stay.timer); state.pending = null; state.sel = state.records.indexOf(e); setPhase("view", true); } else ui(); }
$("again").onclick = () => { if (state.on || state.busy) return; setPhase("open"); };
$("closeV").onclick = () => setPhase("index");
$("indexB").onclick = () => { if (state.on || state.busy || state.pending) return; setPhase(state.phase === "index" ? "open" : "index"); };
$("rec").onclick = () => state.on ? stop() : start();

/* ============ 5. RECORDS ============
   Kept in this browser's own storage, so they are still here after the page is closed. They are not uploaded anywhere.
   The storage belongs to this browser and to the way the page was opened; exporting is the way to take a record elsewhere. */
const db = { h: null, ok: false };
function dbOpen() { return new Promise(res => { try { const rq = indexedDB.open("after-use-diary", 1); rq.onupgradeneeded = () => rq.result.createObjectStore("records", { keyPath: "id" }); rq.onsuccess = () => { db.h = rq.result; db.ok = true; res(true); }; rq.onerror = () => res(false); rq.onblocked = () => res(false); } catch (_) { res(false); } }); }
const dbTx = (mode, fn) => new Promise((res, rej) => { if (!db.ok) return res(null); try { const tx = db.h.transaction("records", mode), st = tx.objectStore("records"), rq = fn(st); tx.oncomplete = () => res(rq && rq.result); tx.onerror = tx.onabort = () => rej(tx.error || new Error("storage failed")); } catch (e) { rej(e); } });
const plain = e => { const o = {}; for (const k2 in e) if (k2[0] !== "_") o[k2] = e[k2]; return o; };
async function addRecord(e) {
  state.records.push(e); let stored = true;
  try { await dbTx("readwrite", st => st.put(plain(e))); if (!db.ok) stored = false; } catch (_) { stored = false; }
  if (!stored) e.unsaved = true;
}
const shown = () => state.phase === "reveal" ? state.pending : state.phase === "view" ? state.records[state.sel] || null : null;
function setView(v) { state.view = v; }
function review() { const e = shown(); if (!e) return; sheetClear(); sheetDraw(e, viewOpts(e), false); window.scrollTo(0, 0); ui(); }
function thumb(e) {
  if (e._thumb) return e._thumb;
  const o = { mode: e.hasVoice ? "B" : "A", k: 1 }, L = layout(e, o), sc = Math.min(240 / W0, 16000 / L.H), cv = document.createElement("canvas"); cv.width = Math.max(1, Math.round(W0 * sc)); cv.height = Math.max(1, Math.round(L.H * sc));
  const c = cv.getContext("2d"); c.fillStyle = "#fff"; c.fillRect(0, 0, cv.width, cv.height); c.imageSmoothingQuality = "high";
  for (let y0 = 0; y0 < L.H; y0 += TILE) { const y1 = Math.min(L.H, y0 + TILE); c.drawImage(band(e, o, y0, y1), 0, y0 * sc, W0 * sc, (y1 - y0) * sc); }
  e._thumb = cv; return cv;
}
// My diary: the saved records by day, the latest day first, and within a day in the order they were made.
let listRun = 0;
function listRecords() {
  const box = $("list"); box.textContent = ""; const run = ++listRun; if (state.phase !== "index") return;
  const days = new Map(); state.records.forEach((e, i) => { const k = dateLong(e.startMs); if (!days.has(k)) days.set(k, []); days.get(k).push(i); });
  const todo = [];
  for (const [day, idx] of [...days.entries()].sort((a, b) => state.records[b[1][0]].startMs - state.records[a[1][0]].startMs)) {
    const g = document.createElement("div"); g.className = "dgroup"; const h = document.createElement("div"); h.textContent = day; g.appendChild(h); const row = document.createElement("div"); row.className = "drow"; g.appendChild(row);
    for (const i of idx.sort((a, b) => state.records[a].startMs - state.records[b].startMs)) { const e = state.records[i], b = document.createElement("button"), t = document.createElement("span");
      t.textContent = new Date(e.startMs).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); b.setAttribute("aria-label", `${day}, ${t.textContent}`);
      const ph = document.createElement("canvas"); ph.width = 120; ph.height = Math.max(1, Math.round(120 * layout(e, { mode: e.hasVoice ? "B" : "A" }).H / W0)); b.appendChild(ph); b.appendChild(t);
      b.onclick = () => { if (state.on) return; delArmed = 0; state.sel = i; setPhase("view"); review(); }; row.appendChild(b); todo.push([e, ph]); }
    box.appendChild(g); }
  const next = () => { if (run !== listRun || !todo.length) return; const [e, ph] = todo.shift(), cv = thumb(e); ph.width = cv.width; ph.height = cv.height; ph.getContext("2d").drawImage(cv, 0, 0); setTimeout(next, 0); };
  setTimeout(next, 0);
}
let delArmed = 0;
$("del").onclick = async () => { const e = shown(); if (!e) return;
  if (Date.now() - delArmed > 4000) { delArmed = Date.now(); say("Press Delete again to remove it for good."); return; }
  delArmed = 0; try { await dbTx("readwrite", st => st.delete(e.id)); } catch (_) {}
  state.records.splice(state.sel, 1); say(""); setPhase(state.records.length ? "index" : "open"); };
/* ---- exports ---- */
const CRC_T = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crcAdd = (c, u8) => { for (let i = 0; i < u8.length; i++) c = CRC_T[(c ^ u8[i]) & 255] ^ (c >>> 8); return c; };
const crc32 = u8 => (crcAdd(0xffffffff, u8) ^ 0xffffffff) >>> 0;
// The whole record as one PNG, twice the screen size, however long it is. It is drawn and compressed a slice at a time,
// so nothing is cropped, turned or cut into pages, and a long recording does not hit the browser's limit on canvas size.
async function visualPng(e, o) {
  const k = 2, L = layout(e, o), W = W0 * k, H = L.H * k, u32 = n => new Uint8Array([n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255]);
  const chunk = (type, data) => { const td = new Uint8Array(4 + data.length); td.set([...type].map(ch => ch.charCodeAt(0))); td.set(data, 4); return [u32(data.length), td, u32(crc32(td))]; };
  const cs = new CompressionStream("deflate"), wr = cs.writable.getWriter(), out = [];
  const reading = (async () => { const rd = cs.readable.getReader(); for (;;) { const { done, value } = await rd.read(); if (done) break; out.push(value); } })();
  for (let y = 0; y < L.H; y += 128) { const y1 = Math.min(L.H, y + 128), cv = band(e, { ...o, k }, y, y1), h = cv.height, d = cv.getContext("2d").getImageData(0, 0, W, h).data, line = new Uint8Array(h * (W + 1));
    for (let r = 0; r < h; r++) { const b = r * (W + 1) + 1, s = r * W * 4; for (let x = 0; x < W; x++) line[b + x] = d[s + x * 4]; }
    await wr.write(line); if ((y / 128) % 8 === 7) await sleep(0); }
  await wr.close(); await reading;
  const ihdr = new Uint8Array(13); ihdr.set(u32(W), 0); ihdr.set(u32(H), 4); ihdr[8] = 8;        // 8-bit greyscale
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), ...chunk("IHDR", ihdr)]; for (const z of out) parts.push(...chunk("IDAT", z)); parts.push(...chunk("IEND", new Uint8Array(0)));
  return new Blob(parts, { type: "image/png" });
}
// ZIP, stored without compression (the files inside are compressed already). Written here so that no library is needed.
async function zipOf(files) {
  const enc = new TextEncoder(), parts = [], central = []; let off = 0; const now = new Date(), dt = ((now.getFullYear() - 1980) << 9 | (now.getMonth() + 1) << 5 | now.getDate()) & 0xffff, tm = (now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1) & 0xffff;
  for (const f of files) { let c = 0xffffffff; for (let p = 0; p < f.blob.size; p += 4 << 20) c = crcAdd(c, new Uint8Array(await f.blob.slice(p, p + (4 << 20)).arrayBuffer())); c = (c ^ 0xffffffff) >>> 0;
    if (f.blob.size > 0xfffffffe || off > 0xfffffffe) throw new Error("too large for one ZIP (over 4 GB)");
    const name = enc.encode(f.name), lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(10, tm, true); lh.setUint16(12, dt, true); lh.setUint32(14, c, true); lh.setUint32(18, f.blob.size, true); lh.setUint32(22, f.blob.size, true); lh.setUint16(26, name.length, true);
    parts.push(lh.buffer, name, f.blob);
    const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(12, tm, true); ch.setUint16(14, dt, true); ch.setUint32(16, c, true); ch.setUint32(20, f.blob.size, true); ch.setUint32(24, f.blob.size, true); ch.setUint16(28, name.length, true); ch.setUint32(42, off, true);
    central.push(ch.buffer, name); off += 30 + name.length + f.blob.size; }
  const cdSize = central.reduce((a, p) => a + (p.byteLength || p.length), 0), end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, off, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
}
// What goes with the visual at the outermost layer: when it was, how long, and how the picture was made. Nothing else.
function recordJson(e) {
  return { project: "AFTER USE", recordingId: e.id, date: dateDots(e.startMs), startTime: clock(e.startMs), endTime: clock(e.endMs), duration: hms(e.durationMs), timeZone: e.timeZone, utcOffsetMinutes: e.utcOffsetMin,
    layers: ["visual trace", e.video ? "recorded presence" : null, e.audio ? "private voice" : null].filter(Boolean),
    visualSystem: { version: VERSION, widthDots: W0, dotsPerMm: 8, rowsPerSecond: RPS, leftRight: "mirror", timeMarks: "a tick every 10 s; clock time at every full minute" } };
}
// The record as layers, each inside the one before:
//   ID.zip            visual.png (the trace: what can be shown), record.json, within.zip
//     within.zip          movement.webm (presence: the silent mirror picture with the white marks), further_within.zip
//       further_within.zip    voice.webm (the voice)
// Depth here is a form, not a lock: a ZIP protects nothing. The package stays on this computer.
// Three layers, one inside the other: the visual at the surface, the movement video within, the voice further within.
// Every archive holds one folder named after itself, so opening a layer always gives a folder (never a loose file beside
// the archive), and each file exists exactly once in the whole package.
async function packageOf(e) {
  const outer = [{ name: `${e.id}/visual.png`, blob: await visualPng(e, { mode: e.hasVoice ? "B" : "A" }) }, { name: `${e.id}/record.json`, blob: new Blob([JSON.stringify(recordJson(e), null, 1)], { type: "application/json" }) }];
  const voice = e.audio ? await zipOf([{ name: `further_within/voice.${extOf(e.audio)}`, blob: e.audio }]) : null, inner = [];
  if (e.video) inner.push({ name: `within/movement.${extOf(e.video)}`, blob: e.video });
  if (voice) inner.push({ name: "within/further_within.zip", blob: voice });
  if (inner.length) outer.push({ name: `${e.id}/within.zip`, blob: await zipOf(inner) });
  return zipOf(outer);
}
function download(name, blob) { const u = URL.createObjectURL(blob), a = document.createElement("a"); a.download = name; a.href = u; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 20000); }
const viewOpts = e => ({ mode: e.hasVoice ? state.view : "A", fade: state.fade });
$("expVisual").onclick = () => take(async e => [`${e.id}_visual.png`, await visualPng(e, viewOpts(e))]);
$("expRecord").onclick = () => take(async e => [`${e.id}.zip`, await packageOf(e)]);

/* ============ 6. PRINTING ============
   The page cannot talk to a USB printer. It sends 1-bit strips to the bridge (bridge.js), which hands them to the printer.
   While recording, rows are sent once they can no longer change (2.5 s behind the present), in order, each exactly once.
   If the bridge does not answer, the strip is kept and tried again: nothing is skipped and nothing is printed twice. */
const pr = { url: "http://localhost:8787", connected: false, info: null, armed: false, q: [], busy: false, err: "", session: "", seq: 0, sent: 0, rows: 0, live: false, halted: false, log: null };
const b64 = u8 => { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
function bits(cv) { const W = cv.width, H = cv.height, d = cv.getContext("2d").getImageData(0, 0, W, H).data, bpr = W >> 3, out = new Uint8Array(bpr * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4] < 128) out[y * bpr + (x >> 3)] |= 0x80 >> (x & 7); return out; }
function prUI() {
  const c = pr.connected, e = shown(); $("prTest").disabled = !c || state.on; $("prArm").disabled = !c || state.on; $("prArm").setAttribute("aria-pressed", pr.armed); $("prOne").disabled = !c || !e || state.on || pr.q.length > 0; $("prStop").disabled = !pr.q.length && !pr.live; $("prUrl").disabled = state.on;
  const where = !c ? "Not connected" : !pr.info.hardware ? "Connected, but this bridge has no printer: nothing is printed on paper" : "Connected";
  $("prSt").textContent = `${where}${pr.q.length ? ` · ${pr.q.length} waiting` : ""}${pr.rows ? ` · ${(pr.rows / 80).toFixed(1)} cm sent` : ""}${pr.err ? " · " + pr.err : ""}`;
}
$("prConnect").onclick = async () => { pr.url = $("prUrl").value.trim().replace(/\/$/, ""); pr.err = "";
  try { const r = await fetch(pr.url + "/status", { cache: "no-store" }), j = await r.json(); if (!j.afterUseBridge) throw new Error("not the bridge"); if (j.maxWidth < W0) throw new Error(`the bridge is set to ${j.maxWidth} dots; this record is ${W0} wide`);
    pr.info = j; pr.connected = true; } catch (err) { pr.connected = false; pr.armed = false; pr.info = null; pr.err = "no bridge answers at " + pr.url; ui(); pr.err = ""; return; }
  ui(); };
$("prArm").onclick = () => { pr.armed = !pr.armed; prUI(); };
function prSend(e, o, y0, y1) { for (let y = y0; y < y1; y += 240) { const h = Math.min(240, y1 - y), data = bits(band(e, o, y, y + h)); if (pr.log) pr.log.push(data); pr.q.push({ path: "/print", body: { session: pr.session, seq: pr.seq++, width: W0, height: h, data: b64(data) }, rows: h }); } prPump(); }
async function prPump() { if (pr.busy) return; pr.busy = true;
  while (pr.q.length && !pr.halted) { const it = pr.q[0];
    try { const r = await fetch(pr.url + it.path, { method: "POST", body: JSON.stringify(it.body) }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || "bridge answered " + r.status); pr.q.shift(); pr.rows += it.rows || 0; pr.err = ""; }
    catch (err) { pr.err = String(err.message || err); prUI(); await sleep(1500); }
    prUI(); }
  pr.busy = false; prUI(); }
const prOpts = e => ({ mode: e.hasVoice ? "B" : "A", k: 1 });
function prBegin(e) { pr.live = pr.connected && pr.armed; if (!pr.live) return; pr.halted = false; pr.session = e.id + "-" + Date.now().toString(36); pr.seq = 0; pr.sent = 0; prSend(e, { ...prOpts(e), open: true, dur: 0 }, 0, HEAD); pr.sent = HEAD; }
function prLive(e, t) { if (!pr.live) return; const fin = HEAD + Math.floor((t - 2500) / 1000 * RPS); if (fin - pr.sent >= 12) { prSend(e, { ...prOpts(e), open: true, dur: t }, pr.sent, fin); pr.sent = fin; } }
function prEnd(e) { if (!pr.live) return; pr.live = false; const L = layout(e, {}); prSend(e, prOpts(e), pr.sent, L.H); pr.q.push({ path: "/end", body: { session: pr.session, seq: pr.seq++ } }); prPump(); }
function prAbort() { if (!pr.live) return; pr.live = false; pr.q.push({ path: "/end", body: { session: pr.session, seq: pr.seq++ } }); prPump(); }
$("prOne").onclick = () => { const e = shown(); if (!e || !pr.connected) return; pr.halted = false; pr.session = e.id + "-" + Date.now().toString(36); pr.seq = 0; prSend(e, prOpts(e), 0, layout(e, {}).H); pr.q.push({ path: "/end", body: { session: pr.session, seq: pr.seq++ } }); prPump(); };
$("prTest").onclick = () => { if (!pr.connected) return; const now = Date.now(), cv = document.createElement("canvas"); cv.width = W0; cv.height = 120; const c = cv.getContext("2d"); c.fillStyle = "#fff"; c.fillRect(0, 0, W0, 120); c.fillStyle = "#000"; c.textBaseline = "top";
  c.font = FONT(11, true); c.fillText("AFTER USE · PRINTER TEST", ML, 8); c.font = FONT(10); c.fillText(`${dateDots(now)}  ${clock(now)}`, ML, 26); c.fillText("576 dots = 72 mm. The frame below should be whole.", ML, 42);
  c.fillRect(0, 64, W0, 1); c.fillRect(0, 64, 1, 30); c.fillRect(W0 - 1, 64, 1, 30); c.fillRect(0, 93, W0, 1); for (let x = 0; x < W0; x += 8) c.fillRect(x, 64, 1, x % 80 ? 5 : 12);
  pr.halted = false; pr.session = "test-" + now.toString(36); pr.seq = 0; pr.q.push({ path: "/print", body: { session: pr.session, seq: pr.seq++, width: W0, height: 120, data: b64(bits(cv)) }, rows: 120 }, { path: "/end", body: { session: pr.session, seq: pr.seq++ } }); prPump(); };
$("prStop").onclick = async () => { pr.halted = true; pr.live = false; const n = pr.q.length; pr.q = []; pr.err = ""; try { await fetch(pr.url + "/cancel", { method: "POST", body: "{}" }); } catch (_) {} prUI(); };

/* ---- a generated record, for checking without a camera ---- */
function generated(ms = 40000) {
  const S = []; let utt = 0, spk = false, px = 0.5;
  for (let t = 0; t <= ms; t += TICK) { const u = t / 1000;
    const burst = Math.max(0, Math.sin(u * 0.9) * Math.sin(u * 0.23 + 1)) * (u > 12 && u < 16 ? 0 : 1), a = burst > 0.12 ? clamp(burst * (0.6 + 0.6 * Math.abs(Math.sin(u * 3.1))), 0, 1) : 0;
    const cx = clamp(0.5 + 0.32 * Math.sin(u * 0.7) + 0.08 * Math.sin(u * 2.9), 0.04, 0.96), dxv = (cx - px) / (TICK / 1000) * (4 / 3); px = cx;
    const talk = (u > 2 && u < 9) || (u > 11 && u < 18.5) || (u > 21 && u < 28) || u > 33, was = spk; spk = talk && Math.sin(u * 2.2) > -0.8; utt = spk ? (was ? utt + TICK : 0) : 0;
    const lv = spk ? clamp(0.35 + 0.4 * Math.abs(Math.sin(u * 1.7)) + 0.2 * Math.sin(u * 0.4), 0.05, 1) : 0;
    S.push([t, +a.toFixed(3), a > 0 ? +cx.toFixed(4) : -1, a > 0 ? 0.5 : -1, a > 0 ? +(0.08 + 0.3 * a).toFixed(3) : 0, a > 0 ? +dxv.toFixed(3) : 0, a > 0 ? +(0.2 * Math.sin(u * 5)).toFixed(3) : 0, +lv.toFixed(3), spk ? 1 : 0, utt]); }
  const startMs = Date.now() - ms; let id = idOf(startMs) + "_test"; while (state.records.some(r => r.id === id)) id += "_b";
  return { id, startMs, endMs: startMs + ms, durationMs: ms, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "", utcOffsetMin: -new Date(startMs).getTimezoneOffset(), kind: "personal", hasVoice: true, samples: S, audio: null, video: null, finalized: true, generated: true };
}
$("sim").onclick = async () => { if (state.on) return; await addRecord(generated()); state.sel = state.records.length - 1; setPhase("view"); review(); };
window.addEventListener("beforeunload", ev => { if (state.on || state.records.some(r => r.unsaved)) { ev.preventDefault(); ev.returnValue = ""; } });
window.AFTER_USE_DIARY = { state, paint, band, layout, bits, generated, addRecord, visualPng, zipOf, packageOf, recordJson, pr, HEAD, FOOT, RPS };
if (/[?&]test\b/.test(location.search)) $("sim").hidden = false;
(async () => { kindUI(); ui(); await dbOpen();
  try { const all = await dbTx("readonly", st => st.getAll()); if (all && all.length) { state.records = all.sort((a, b) => a.startMs - b.startMs); state.sel = -1; } } catch (_) {}
  setPhase("open"); if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (!state.on && shown()) review(); }); })();