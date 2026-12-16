"use strict";
/* ============ 1. CONSTANTS + ENCODING RULES ============ */
const RW = 1600, RH = 900, ASPECT = RW / RH;      // reference plate; x, y are stored 0..1
const GC = 96, GR = 54, CELL = RW / GC;           // translation grid
const DUR = 30000, FADE_MS = 1900, SLOTS = 150;   // 150 transcript slots = 200 ms each
const PAUSE_SPEED = 0.06, RETURN_GAP = 700;       // below this speed (heights/s) the hand counts as still; a return needs this many ms away
const FG = "#F2F2F2", DIM = "#8A8A8A", BLACK = "#000";
const DEFAULT_RULES = { slow: ".", fast: "/", pause: "o", repeat: "#", fastFrom: 1.0, pauseFrom: 350, repeatFrom: 3 };
const FONT = (w, s) => `${w} ${s}px "IBM Plex Mono", ui-monospace, "SFMono-Regular", Menlo, Consolas, monospace`;
const $ = id => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const p2 = n => String(n).padStart(2, "0");
const r4 = v => Math.round(v * 1e4) / 1e4;
const setLS = (c, px) => { if ("letterSpacing" in c) c.letterSpacing = px + "px"; };
const clock = ms => { const d = new Date(ms); return `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
function say(t) { $("msg").textContent = t; }

let rules = Object.assign({}, DEFAULT_RULES), rulesVersion = 0;
try { const r = JSON.parse(localStorage.getItem("after-use-03-rules")); if (r) rules = Object.assign({}, DEFAULT_RULES, r); } catch (_) {}

/* ============ 2. A FINISHED DEMO RECORD ON SCREEN (tools only): across = position, down = time ============ */
const Y_TOP = 84, LX = x => 24 + x * (RW - 48);
function drawRecord(c, rec) {
  const A = analyzePaper(rec, 150), S = rec.samples, dur = Math.max(1, rec.durationMs), Y = t => Y_TOP + t / dur * (RH - 60 - Y_TOP);
  c.fillStyle = BLACK; c.fillRect(0, 0, RW, RH); c.strokeStyle = FG; c.fillStyle = FG; c.lineWidth = 4; c.lineCap = "round"; c.lineJoin = "round";
  for (const sp of A.spans) { c.beginPath(); c.moveTo(LX(S[sp.i0][0]), Y(S[sp.i0][2])); for (let i = sp.i0 + 1; i <= sp.i1; i++) c.lineTo(LX(S[i][0]), Y(S[i][2])); c.stroke();
    c.beginPath(); c.arc(LX(S[sp.i0][0]), Y(sp.t0), 7, 0, 6.3); c.fill(); }
  c.textAlign = "left"; c.textBaseline = "alphabetic"; c.font = FONT(700, 12); setLS(c, 1.5);
  c.fillText(`RECORD ${p2(rec.n)}${rec.simulation ? " — SIMULATION: " + rec.simulation.toUpperCase() : ""}${rec.test ? " — TEST " + rec.test : ""}`, 24, 34);
  c.fillStyle = DIM; c.font = FONT(400, 10); setLS(c, 1);
  c.fillText(`${clock(rec.startMs)} · ${tinyDur(dur).toUpperCase()} · ${rec.input.toUpperCase()} · FIXED`, 24, 52);
  c.fillText(`ACROSS: POSITION · DOWN: TIME, ${(dur / 1000).toFixed(0)} S = FULL HEIGHT, NOT COMPRESSED`, 24, RH - 28); setLS(c, 0);
}
function renderRecordTo(cv, rec, pxW) { cv.width = pxW; cv.height = Math.round(pxW / ASPECT); const c = cv.getContext("2d"), sc = pxW / RW; c.setTransform(sc, 0, 0, sc, 0, 0); drawRecord(c, rec); }

/* ============ 4. STATE, SESSION, MOUSE ============ */
const state = {
  phase: "before",                 // before → live → developing → end
  rec: null, viewing: null, archive: [],
  input: "mouse", camOn: false,
  ptr: { present: false, x: 0.5, y: 0.5, pinch: false },
  t0: 0, rate: 1, sim: null, simT: 0, devT0: 0, lastPt: null,
};
const STORE = "after-use-03-records";
try { const raw = localStorage.getItem(STORE); if (raw) state.archive = JSON.parse(raw).filter(r => r && Array.isArray(r.samples)); } catch (_) {}
function persist() { try { localStorage.setItem(STORE, JSON.stringify(state.archive.filter(r => !r.simulation).slice(-8))); } catch (_) {} }

function begin(sim) {
  if (sys.on) return;
  if (state.phase === "live" || state.phase === "developing") return;
  if (!sim && (state.phase !== "before" || state.viewing)) return;
  const n = state.archive.reduce((m, r) => Math.max(m, r.n), 0) + 1;
  state.viewing = null;
  state.rec = { format: "after-use/3", n, startMs: Date.now(), startedAt: new Date().toISOString(), durationMs: DUR,
    input: sim ? "simulated" : inputName(), simulation: sim ? sim.name : undefined, test: !sim && state.nextTest ? state.nextTest : undefined, samples: [] };
  state.sim = sim ? sim.fn : null; state.rate = sim ? 6 : 1; state.simT = -16; state.t0 = performance.now(); state.lastPt = null; state.phase = "live";
  clearTrail(); newPrintSession("demo-" + p2(n)); state.paperT = 0; paperTick(state.rec, 0, false); syncUI();
  say(sim ? `Simulation: ${sim.name}. Generated input at 6× speed, translated by the same rules.` : "The moment has begun. The line you see will not be kept.");
}
function addSample(x, y, t, k, now) {
  const S = state.rec.samples, last = S[S.length - 1];
  if (last && t - last[2] < 10) return;
  S.push([r4(x), r4(y), Math.round(t), k ? 1 : 0]);
  drawTrail(x, y, t, k);
}
function drawTrail(x, y, t, k) {            // LEFT: the moment itself. Drawn at full strength now; everything older is fading.
  const px = x * RW, py = y * RH, lp = state.lastPt;
  if (lp && t - lp.t <= 220) {
    const sp = Math.hypot(px - lp.x, py - lp.y) / RH / Math.max(1, t - lp.t) * 1000;
    const w = lerp(lp.w, clamp(13 - sp * 5, 2, 13), 0.25), mx = (lp.x + px) / 2, my = (lp.y + py) / 2;
    tctx.strokeStyle = FG; tctx.lineCap = "round"; tctx.lineJoin = "round"; tctx.lineWidth = w;
    tctx.beginPath(); tctx.moveTo(lp.mx, lp.my); tctx.quadraticCurveTo(lp.x, lp.y, mx, my); tctx.stroke();
    state.lastPt = { x: px, y: py, mx, my, t, w };
  } else state.lastPt = { x: px, y: py, mx: px, my: py, t, w: 5 };
}
function finish(now) {
  const rec = state.rec; state.phase = "end"; state.sim = null;
  state.archive.push(rec); persist(); paperTick(rec, DUR, true); syncUI();
  buildArchive(); say(`Record ${p2(rec.n)} is fixed. On screen it is shown whole; on paper it has joined the roll.`);
}
function fresh() {
  if (state.phase === "live" || state.phase === "developing") return;
  state.phase = "before"; state.rec = null; state.viewing = null; clearTrail(); syncUI();
  say("Nothing has happened yet. Press on the plate, or pinch, to begin. You will have 30 seconds.");
}
const plate = $("plate"), ctx = plate.getContext("2d");
const trail = document.createElement("canvas"), tctx = trail.getContext("2d");      // the fading live line
function clearTrail() { tctx.setTransform(1, 0, 0, 1, 0, 0); tctx.clearRect(0, 0, trail.width, trail.height); const sc = trail.width / RW; tctx.setTransform(sc, 0, 0, sc, 0, 0); state.lastPt = null; }
function ptrFrom(ev) { const r = plate.getBoundingClientRect(), x = (ev.clientX - r.left) / r.width, y = (ev.clientY - r.top) / r.height; Object.assign(state.ptr, { x: clamp(x, 0, 1), y: clamp(y, 0, 1), present: x >= 0 && x <= 1 && y >= 0 && y <= 1 }); }
const mouseActive = () => !state.camOn;
plate.addEventListener("pointerdown", ev => { if (!mouseActive()) return; ptrFrom(ev); state.ptr.pinch = true; try { plate.setPointerCapture(ev.pointerId); } catch (_) {} ev.preventDefault(); });
plate.addEventListener("pointermove", ev => { if (mouseActive()) ptrFrom(ev); });
const release = ev => { if (!mouseActive()) return; state.ptr.pinch = false; if (ev.pointerType !== "mouse") state.ptr.present = false; };
plate.addEventListener("pointerup", release); plate.addEventListener("pointercancel", release);
plate.addEventListener("pointerleave", () => { if (mouseActive() && !state.ptr.pinch) state.ptr.present = false; });

/* ============ 5. WEBCAM HAND TRACKING (MediaPipe Hand Landmarker; runs locally, nothing is stored or sent) ============ */
const MP = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const MP_MODEL = "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task";
const video = $("video"), ov = $("camOverlay").getContext("2d");
const inputName = () => state.camOn ? cam.mode : "mouse";
const cam = { mode: "body", stream: null, landmarker: null, raf: 0, lastT: -1, lastRun: 0, starting: false };
const hand = { present: false, lastSeen: 0, pinched: false, on: 0, off: 0, ratio: 1, rmin: 0.25 };
function oneEuro(minCut = 1.4, beta = 0.045) { let x = null, dx = 0, t = 0; const al = (cut, dt) => { const r = 2 * Math.PI * cut * dt; return r / (r + 1); };
  return { reset() { x = null; }, f(v, now) { if (x == null) { x = v; t = now; return v; } const dt = Math.max(1e-3, (now - t) / 1000); t = now; dx = lerp(dx, (v - x) / dt, al(1, dt)); x = lerp(x, v, al(minCut + beta * Math.abs(dx) * 100, dt)); return x; } }; }
const fx = oneEuro(), fy = oneEuro();
function onHand(lm, now, aspect = 4 / 3) {
  if (!lm) { if (hand.present && now - hand.lastSeen > 280) { hand.present = false; hand.pinched = false; hand.on = hand.off = 0; fx.reset(); fy.reset(); state.ptr.present = false; state.ptr.pinch = false; $("trkStatus").textContent = "No hand"; } return; }
  hand.present = true; hand.lastSeen = now;
  const dist = (a, b) => Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y);
  const size = Math.max(1e-4, (dist(0, 9) + dist(5, 17) * 1.4) / 2);          // palm size: independent of hand size and distance
  hand.ratio = lerp(hand.ratio, dist(4, 8) / size, 0.55);
  hand.rmin = Math.min(lerp(hand.rmin, 0.25, 0.002), Math.max(0.05, hand.ratio));
  const ON = Math.max(0.25, hand.rmin + 0.10), OFF = ON + 0.16;               // hysteresis
  if (!hand.pinched) { hand.on = hand.ratio < ON ? hand.on + 1 : 0; if (hand.on >= 2) { hand.pinched = true; hand.off = 0; } }
  else { hand.off = hand.ratio > OFF ? hand.off + 1 : 0; if (hand.off >= 2) { hand.pinched = false; hand.on = 0; } }
  const nx = (1 - lm[8].x - 0.12) / 0.76, ny = (lm[8].y - 0.12) / 0.76;             // mirrored; the central 76% of the camera frame is the designated area
  if (nx < -0.04 || nx > 1.04 || ny < -0.04 || ny > 1.04) { state.ptr.present = false; state.ptr.pinch = false; fx.reset(); fy.reset(); $("trkStatus").textContent = "Outside area"; return; }
  Object.assign(state.ptr, { x: fx.f(clamp(nx, 0, 1), now), y: fy.f(clamp(ny, 0, 1), now), present: true, pinch: hand.pinched });
  $("trkStatus").textContent = hand.pinched ? "Pinch" : "Hand";
}
async function startCamera() {
  if (cam.starting || state.camOn) return;
  const mode = state.input === "hand" ? "hand" : state.input === "pose" ? "pose" : "body";
  cam.starting = true; $("camStart").disabled = true; $("camStatus").textContent = "Requesting";
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw Object.assign(new Error("none"), { name: "NotSupportedError" });
    cam.stream = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: "user", frameRate: { ideal: 30 } }, audio: false });
    video.srcObject = cam.stream; await video.play(); cam.mode = mode; bodyRelearn();
    if (mode !== "body") $("camStatus").textContent = "Loading model";
    if (mode === "pose") await loadPose();
    if (mode === "hand" && !cam.landmarker) {
      const vision = await import(`${MP}/vision_bundle.mjs`), files = await vision.FilesetResolver.forVisionTasks(`${MP}/wasm`);
      const opts = d => ({ baseOptions: { modelAssetPath: MP_MODEL, delegate: d }, runningMode: "VIDEO", numHands: 1 });
      try { cam.landmarker = await vision.HandLandmarker.createFromOptions(files, opts("GPU")); } catch (_) { cam.landmarker = await vision.HandLandmarker.createFromOptions(files, opts("CPU")); }
    }
    if (!cam.stream) throw new Error("stopped");
    state.camOn = true; state.ptr.present = false; cam.lastT = -1;
    $("camStatus").textContent = "On"; $("trkStatus").textContent = mode === "hand" ? "No hand" : mode === "pose" ? "No one" : "Learning empty space"; $("camStop").disabled = false; $("cam").classList.remove("off");
    say((sys.on ? "ON, recording. " : "Camera on, but NOT recording yet: press START. ") + (mode === "hand" ? "Your index fingertip is the point." : mode === "pose" ? "The point between your shoulders is the position. Nothing needs to be learned first." : "Step out of the camera's view now: in 4 seconds the empty space is learned, and whatever differs from it afterwards is someone."));
    cam.raf = requestAnimationFrame(camLoop);
  } catch (err) {
    const blocked = err && (err.name === "NotAllowedError" || err.name === "SecurityError"), none = err && (err.name === "NotFoundError" || err.name === "NotSupportedError");
    stopCamera(true); $("camStatus").textContent = blocked ? "Blocked" : none ? "No camera" : "Failed";
    say(blocked ? "Camera access is blocked here. Open this page from localhost to use the camera. The mouse is active." : none ? "No camera was found. The mouse is active." : "Tracking could not start (hand and pose tracking need an internet connection to load their model). The mouse is active.");
  } finally { cam.starting = false; $("camStart").disabled = state.camOn; }
}
function camLoop(now) {
  if (!state.camOn) return; cam.raf = requestAnimationFrame(camLoop);
  if (cam.mode === "hand" && (video.readyState < 2 || video.currentTime === cam.lastT || now - cam.lastRun < 30)) return;      // new frames only, about 30 per second
  if (cam.mode === "body") { bodyStep(now); return; }
  if (cam.mode === "pose") { poseStep(now); return; }
  cam.lastT = video.currentTime; cam.lastRun = now;
  let res; try { res = cam.landmarker.detectForVideo(video, now); } catch (_) { return; }
  const lm = res && res.landmarks && res.landmarks[0] ? res.landmarks[0] : null;
  onHand(lm, now, (video.videoWidth || 640) / (video.videoHeight || 480));
  ov.clearRect(0, 0, 128, 96); ov.strokeStyle = "#fff"; ov.lineWidth = 1; ov.strokeRect(0.12 * 128, 0.12 * 96, 0.76 * 128, 0.76 * 96);
  if (lm) { ov.fillStyle = "#fff"; for (const p of lm) ov.fillRect(p.x * 128 - 1, p.y * 96 - 1, 2, 2); ov.strokeStyle = "#fff"; ov.lineWidth = hand.pinched ? 3 : 1; ov.beginPath(); ov.moveTo(lm[4].x * 128, lm[4].y * 96); ov.lineTo(lm[8].x * 128, lm[8].y * 96); ov.stroke(); }
}
function stopCamera(quiet) {
  cancelAnimationFrame(cam.raf); body.present = false; state.ptr.w = 0; state.ptr.regions = null; pose.present = false; pose.busy = false;
  if (cam.stream) { cam.stream.getTracks().forEach(t => t.stop()); cam.stream = null; }
  video.pause(); video.srcObject = null;
  if (cam.landmarker) { try { cam.landmarker.close(); } catch (_) {} cam.landmarker = null; }
  state.camOn = false; hand.present = false; hand.pinched = false; hand.on = hand.off = 0; state.ptr.present = false; state.ptr.pinch = false;
  ov.clearRect(0, 0, 128, 96); $("cam").classList.add("off"); $("camStop").disabled = true; $("camStart").disabled = false;
  $("camStatus").textContent = "Off"; $("trkStatus").textContent = "—";
  if (!quiet) say("Camera stopped. The mouse is active.");
}
function setInput(w) {
  const was = state.input; state.input = w; state.ptr.w = 0;
  for (const [id, k] of [["inMouse", "mouse"], ["inBody", "body"], ["inPose", "pose"], ["inHand", "hand"]]) $(id).setAttribute("aria-pressed", w === k);
  $("camBlock").hidden = w === "mouse"; $("bodyRow").hidden = w !== "body";
  $("camNote").textContent = w === "hand" ? "Your index fingertip is the point; the middle of the camera view is the area." : w === "pose" ? "A pose model finds people by their joints. The point between the shoulders is the position, the spread of the joints the width. Several people each leave their own trace. No one is identified and no picture is kept." : "Whatever differs from the learned empty space is someone. Its centre is the position, its spread the width. No body or face is identified.";
  if ((state.camOn || cam.starting) && w !== was) stopCamera(w !== "mouse");
}

/* ============ 5c. POSE TRACKING (ml5.js BodyPose, MoveNet multi-pose) ============
   A pose model finds the joints of every person in view. For each person the point between the shoulders is the position
   (one shoulder, or the nose, if that is all it can see), and the spread of the confident joints is the width.
   One person: that point is recorded. Several: each is a region with its own track, exactly as with separate regions in
   body tracking, and the main sample is their mean. Joints are positions only: nobody is identified, and the small
   picture handed to the model is drawn over on the next frame and never stored or sent.
   The library and the model are downloaded when this input is first used, so it needs a connection. */
const ML5_URL = "https://unpkg.com/ml5@1.4.0/dist/ml5.min.js";
const pose = { model: null, loading: null, busy: false, present: false, lastSeen: 0, cv: document.createElement("canvas"), c: null };
pose.cv.width = 320; pose.cv.height = 240; pose.c = pose.cv.getContext("2d");
function loadPose() {
  if (pose.model) return Promise.resolve();
  return pose.loading || (pose.loading = (async () => {
    if (!window.ml5) await new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = ML5_URL; sc.onload = res; sc.onerror = () => rej(new Error("ml5 could not be loaded")); document.head.appendChild(sc); });
    const m = await new Promise((res, rej) => { let inst; const to = setTimeout(() => rej(new Error("the pose model did not load")), 45000);
      try { inst = window.ml5.bodyPose("MoveNet", { modelType: "MULTIPOSE_LIGHTNING", enableSmoothing: true, minPoseScore: 0.25 }, () => { clearTimeout(to); res(inst); }); if (inst && inst.ready && inst.ready.catch) inst.ready.catch(e => { clearTimeout(to); rej(e); }); } catch (e) { clearTimeout(to); rej(e); } });
    if (!m || !m.model) throw new Error("the pose model did not load");
    pose.model = m;
  })().catch(e => { pose.loading = null; throw e; }));
}
// poses: what the model returned, in pixels of a W x H picture. Turned into the same pointer and regions the other inputs give.
function onPoses(poses, now, W = 320, H = 240) {
  const people = [];
  for (const p of poses || []) {
    const ok = n => p[n] && p[n].confidence > 0.3 ? p[n] : null, ls = ok("left_shoulder"), rs = ok("right_shoulder"), ns = ok("nose");
    const c = ls && rs ? { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 } : ls || rs || ns; if (!c) continue;
    let x0 = 1e9, x1 = -1e9; for (const q of p.keypoints || []) if (q.confidence > 0.3) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); }
    people.push({ x: clamp(1 - c.x / W, 0, 1), y: clamp(c.y / H, 0, 1), w: clamp((x1 - x0) / W, 0.03, 1), cx: c.x / W, kp: p.keypoints || [] });     // mirrored
  }
  ov.clearRect(0, 0, 128, 96); ov.fillStyle = "#fff";
  for (const q of people) { for (const k2 of q.kp) if (k2.confidence > 0.3) ov.fillRect(k2.x / W * 128 - 1, k2.y / H * 96 - 1, 3, 3); ov.fillRect(q.cx * 128 - 1, 0, 1, 96); }
  if (!people.length) {
    if (pose.present && now - pose.lastSeen > 300) { pose.present = false; fx.reset(); fy.reset(); state.ptr.present = false; state.ptr.regions = null; state.ptr.w = 0; $("trkStatus").textContent = "No one"; }
    return;
  }
  pose.present = true; pose.lastSeen = now; people.sort((a, b) => a.x - b.x);
  const n = people.length, mx = people.reduce((a, q) => a + q.x, 0) / n, my = people.reduce((a, q) => a + q.y, 0) / n;
  Object.assign(state.ptr, { x: fx.f(mx, now), y: fy.f(my, now), present: true, pinch: false, w: n === 1 ? people[0].w : clamp(people[n - 1].x - people[0].x + (people[0].w + people[n - 1].w) / 2, 0.03, 1),
    regions: n > 1 ? people.map(q => ({ x: q.x, y: q.y, w: q.w })) : null });
  $("trkStatus").textContent = n > 1 ? `${n} people` : "Someone";
}
function poseStep(now) {
  if (!pose.model || pose.busy || video.readyState < 2 || now - cam.lastRun < 40) return;
  pose.busy = true; cam.lastRun = now; pose.c.drawImage(video, 0, 0, 320, 240);
  Promise.resolve(pose.model.detect(pose.cv)).then(r => { pose.busy = false; if (state.camOn && cam.mode === "pose") onPoses(r, performance.now()); }, () => { pose.busy = false; });
}

/* ============ 5b. BODY TRACKING: where is the moving shape, and how wide is it? ============
   No model, no pose, no face: the camera frame is shrunk to 80 × 60 grey pixels and compared with a
   learned picture of the empty space. What differs is "someone". Its centre gives the position, its spread the width.
   A person who stands still stays different from the empty space, so a pause is not mistaken for absence.
   Frames are compared and thrown away; nothing is stored or sent. */
const body = { cv: document.createElement("canvas"), c: null, bg: null, g: new Float32Array(4800), mask: new Uint8Array(4800), learn: 0, present: false, lastRun: 0, wS: 0, thr: 26, area: 0 };
body.cv.width = 80; body.cv.height = 60; body.c = body.cv.getContext("2d", { willReadFrequently: true });
function bodyRelearn(wait = 4000) { body.bg = null; body.learn = 0; body.present = false; state.ptr.present = false; state.ptr.regions = null; body.learnAt = performance.now() + wait; }
function bodyStep(now) {
  if (video.readyState < 2 || now - body.lastRun < 60) return; body.lastRun = now;          // about 15 comparisons a second
  if (now < body.learnAt) { state.ptr.present = false; ov.clearRect(0, 0, 128, 96); $("trkStatus").textContent = `Step out of view: ${Math.ceil((body.learnAt - now) / 1000)}`; return; }      // whoever pressed the button needs time to leave
  body.c.drawImage(video, 0, 0, 80, 60); const d = body.c.getImageData(0, 0, 80, 60).data, N = 4800, g = body.g, T = body.thr;
  for (let i = 0; i < N; i++) g[i] = d[i * 4] * 0.299 + d[i * 4 + 1] * 0.587 + d[i * 4 + 2] * 0.114;
  if (!body.bg) { body.bg = Float32Array.from(g); body.learn = 1; $("trkStatus").textContent = "Learning empty space"; return; }
  const bg = body.bg;
  if (body.learn < 15) { for (let i = 0; i < N; i++) bg[i] += (g[i] - bg[i]) / (body.learn + 1); body.learn++; state.ptr.present = false; return; }
  let s = 0, k = 0; for (let i = 0; i < N; i++) { const df = g[i] - bg[i]; if (df > -T && df < T) { s += df; k++; } }
  const shift = k ? s / k : 0;                                         // the camera's exposure drifting is not a person
  let m = 0, sx = 0, sy = 0; const hist = new Uint16Array(80), colY = new Uint32Array(80), rowH = new Uint16Array(60);
  for (let i = 0; i < N; i++) { const df = g[i] - bg[i] - shift; if (df > T || df < -T) { body.mask[i] = 1; m++; sx += i % 80; sy += (i / 80) | 0; hist[i % 80]++; colY[i % 80] += (i / 80) | 0; rowH[(i / 80) | 0]++; } else { body.mask[i] = 0; bg[i] += 0.02 * (g[i] - bg[i]); } }
  body.area = m / N;
  if (body.area > 0.6) { bodyRelearn(0); $("trkStatus").textContent = "Light changed: relearning"; return; }
  body.present = body.present ? body.area > 0.008 : body.area > 0.015;  // hysteresis
  ov.clearRect(0, 0, 128, 96); ov.fillStyle = "#fff"; for (let i = 0; i < N; i++) if (body.mask[i]) ov.fillRect((i % 80) * 1.6, ((i / 80) | 0) * 1.6, 1.6, 1.6);
  if (!body.present) { if (state.ptr.present) { fx.reset(); fy.reset(); } state.ptr.present = false; state.ptr.regions = null; body.wS = 0; $("trkStatus").textContent = "Empty"; return; }
  let acc = 0, lo = 0, hi = 79; for (let x = 0; x < 80; x++) { acc += hist[x]; if (acc >= m * 0.1) { lo = x; break; } } acc = 0; for (let x = 79; x >= 0; x--) { acc += hist[x]; if (acc >= m * 0.1) { hi = x; break; } }
  const w = (hi - lo + 1) / 80; body.wS = body.wS ? lerp(body.wS, w, 0.2) : w;
  // POSITION. The centre of a body cannot reach the edge of the frame: a body half as wide as the frame has its centre between
  // 25 % and 75 %, so everything gathers in the middle. With "reach" on, position is instead where the body is within the room
  // it has to move: 0 when its left side touches the left edge, 1 when its right side touches the right edge (the free space
  // on its left, divided by all the free space). Same up and down, unless the body is cut by the top or bottom of the frame.
  // When the body nearly fills the frame there is no room to measure, and the plain centre is used.
  let cxN = (sx / m + 0.5) / 80, cyN = (sy / m + 0.5) / 60;
  if (G2.reach) {
    const L = lo / 80, R = (hi + 1) / 80, free = L + 1 - R, gx = clamp((free - 0.15) / 0.25, 0, 1); if (gx > 0) cxN = lerp(cxN, L / free, gx);
    let a2 = 0, tp = 0, bt = 59; for (let y = 0; y < 60; y++) { a2 += rowH[y]; if (a2 >= m * 0.1) { tp = y; break; } } a2 = 0; for (let y = 59; y >= 0; y--) { a2 += rowH[y]; if (a2 >= m * 0.1) { bt = y; break; } }
    const T = tp / 60, B = (bt + 1) / 60, fy2 = T + 1 - B, gy = T > 0.03 && B < 0.97 ? clamp((fy2 - 0.15) / 0.25, 0, 1) : 0; if (gy > 0) cyN = lerp(cyN, T / fy2, gy);
  }
  Object.assign(state.ptr, { x: fx.f(clamp(1 - cxN, 0, 1), now), y: fy.f(clamp(cyN, 0, 1), now), present: true, pinch: false, w: body.wS });   // mirrored
  // SEPARATE REGIONS: columns of the frame that hold something, split wherever at least three neighbouring columns hold nothing.
  // Each piece that is large enough is one region, with its own centre and width. Two bodies that overlap as seen from the camera
  // are one region; nothing here tells people apart or knows who is who.
  const runs = []; for (let x = 0; x < 80; ) { if (hist[x] >= 2) { let b = x, gapc = 0; for (let q = x + 1; q < 80; q++) { if (hist[q] >= 2) { b = q; gapc = 0; } else if (++gapc >= 3) break; } runs.push([x, b]); x = b + 1; } else x++; }
  let big = 0; const rs = runs.map(([a, b]) => { let mm = 0, sxx = 0, syy = 0; for (let q = a; q <= b; q++) { mm += hist[q]; sxx += q * hist[q]; syy += colY[q]; } big = Math.max(big, mm); return { a, b, mm, cx: sxx / mm, cy: syy / mm }; });
  const regs = rs.filter(r => r.mm >= Math.max(30, 0.2 * big)).map(r => ({ x: clamp(1 - (r.cx + 0.5) / 80, 0, 1), y: clamp((r.cy + 0.5) / 60, 0, 1), w: (r.b - r.a + 1) / 80, cx: r.cx }));
  state.ptr.regions = regs.length > 1 ? regs : null;
  ov.fillStyle = "#000"; if (regs.length > 1) for (const r of regs) ov.fillRect(r.cx * 1.6 - 1, 0, 2, 96); else ov.fillRect((sx / m) * 1.6 - 1, 0, 2, 96);
  $("trkStatus").textContent = regs.length > 1 ? `${regs.length} regions` : "Someone";
}

/* ============ 6. DEMONSTRATIONS: generated input, same rules ============ */
function h32(a) { a |= 0; a = Math.imul(a ^ (a >>> 16), 0x7feb352d); a = Math.imul(a ^ (a >>> 15), 0x846ca68b); return ((a ^ (a >>> 16)) >>> 0) / 4294967296; }
const ease = q => q * q * (3 - 2 * q);
const glide = (t, a, b, x0, x1) => lerp(x0, x1, ease(clamp((t - a) / (b - a), 0, 1)));
const DEMOS = {      // the three test movements, generated. Each leaves the frame before the 30 seconds are over.
  passing: { name: "passing", fn: t => ({ present: t >= 3000 && t <= 9000, x: glide(t, 3000, 9000, 0.04, 0.96), y: 0.5 + 0.06 * Math.sin(t / 900), pinch: false }) },
  pausing: { name: "pausing", fn: t => ({ present: t >= 2000 && t <= 18000, x: t < 6000 ? glide(t, 2000, 6000, 0.1, 0.5) : t < 14000 ? 0.5 : glide(t, 14000, 18000, 0.5, 0.9), y: t < 6000 || t > 14000 ? 0.5 + 0.05 * Math.sin(t / 700) : 0.5 + 0.05 * Math.sin(6000 / 700), pinch: false }) },
  returning: { name: "returning", fn: t => ({ present: t >= 2000 && t <= 19000, x: t < 8000 ? glide(t, 2000, 8000, 0.15, 0.85) : t < 14000 ? glide(t, 8000, 14000, 0.85, 0.2) : glide(t, 14000, 19000, 0.2, 0.7), y: 0.5 + 0.08 * Math.sin(t / 1100), pinch: false }) },
};

/* ============ 6b. PAPER: the same samples, written as a continuous 80 mm record ============
   ACROSS = horizontal position.  DOWN = time.  Every mark comes from a sample; nothing is drawn when there is no data.
   renderPaper() is a pure function of the record. Rows older than the hold-back time never change again,
   so they can be cut into strips and printed while the moment is still going on. */
const DPMM = 8, PAUSE_RADIUS = 0.02, LBL = 24, HEADER_H = 30, FOOTER_H = 120, TINY = 11;
const tinyDur = ms => { const s = ms / 1000; if (s < 60) return s.toFixed(1) + " s"; const m = Math.floor(s / 60); return m < 60 ? `${m} m ${p2(Math.floor(s % 60))} s` : `${Math.floor(m / 60)} h ${p2(m % 60)} m`; };
const locText = () => { const el = document.getElementById("loc"); return el && el.value.trim() ? "   " + el.value.trim().slice(0, 48) : ""; };
function stipple(c) { const t = document.createElement("canvas"); t.width = t.height = 8; const g = t.getContext("2d"); g.fillStyle = "#000"; g.fillRect(0, 0, 2, 2); g.fillRect(4, 4, 2, 2); return c.createPattern(t, "repeat"); }
const DEFAULT_PAPER = { dots: 576, mmps: 1.5, strip: 24, wLine: 5, style: "surface", acc: "surface", leaveMs: 1000, pauseMaxS: 8, vmmps: 60, rollM: 50, gram: "v2" };
/* GRAMMAR V2 (accumulated surface only). The marks are the same marks; what changes is what sets their size, lean and gathering.
   Each rule can be switched on its own, and "v1" draws exactly what was drawn before.
     speed   "balance" | "scale" | "weight" | "density" | "off"   how fast the tracked point travels (frame heights per second, from its displacement)
     pause   "residual" | "space" | "mass" | "v1"   what stillness leaves: thinning single dots, nothing, a widening stipple, or the V1 ring
     dir     the lean of a mark and the shear of the dot raster follow how sideways the movement is
     multi   separate moving regions each leave their own trace in the one record (camera: body)
     fullTime    a long pause is never shortened: equal time, equal paper
     emptyTime   paper also advances while nobody is there (up to EMPTY_CAP_S per absence) */
const DEFAULT_G2 = { speed: "balance", pause: "residual", dir: true, multi: true, fullTime: true, emptyTime: true, reach: true };
const S_REF = 0.3, EMPTY_CAP_S = 60;        // S_REF: the speed at which a V2 mark has exactly its V1 size
let G2 = Object.assign({}, DEFAULT_G2);
try { Object.assign(G2, JSON.parse(localStorage.getItem("after-use-04-g2") || "{}")); } catch (_) {}
if (typeof G2.pause !== "string") G2.pause = DEFAULT_G2.pause;
const BREAK_H = 28, EXIT_H = 30;
function fmtDur(ms) { const s = ms / 1000; if (s < 60) return s.toFixed(1) + " S"; const m = Math.floor(s / 60); return m < 60 ? `${m} MIN ${p2(Math.floor(s % 60))} S` : `${Math.floor(m / 60)} H ${p2(m % 60)} MIN`; }
let P = Object.assign({}, DEFAULT_PAPER);
try { const s = JSON.parse(localStorage.getItem("after-use-03-paper")); if (s) P = Object.assign({}, DEFAULT_PAPER, s); } catch (_) {}
if (!P.surfaceSeen) { P.style = P.acc = "surface"; P.surfaceSeen = 1; }      // the newest rendering becomes the starting point once
const holdBack = () => rules.pauseFrom + 450;       // ms a row waits before it is final (a pause must be confirmed first)

function analyzePaper(rec, gap = 150) {
  const S = rec.samples, n = S.length, spans = [], pauses = [], returns = [], v = new Float32Array(n), inPause = new Uint8Array(n);
  let i0 = 0;
  for (let i = 1; i <= n; i++) if (i === n || S[i][2] - S[i - 1][2] > gap) { if (n) spans.push({ i0, i1: i - 1, t0: S[i0][2], t1: S[i - 1][2] }); i0 = i; }
  for (const sp of spans) {
    for (let i = sp.i0 + 1; i <= sp.i1; i++) {                    // speed, plate heights per second
      const raw = Math.hypot((S[i][0] - S[i - 1][0]) * ASPECT, S[i][1] - S[i - 1][1]) / (Math.max(1, S[i][2] - S[i - 1][2]) / 1000);
      v[i] = i === sp.i0 + 1 ? raw : lerp(v[i - 1], raw, 0.5);
    }
    v[sp.i0] = sp.i1 > sp.i0 ? v[sp.i0 + 1] : 0;
    // PAUSE: present, and staying within a small radius of one point for longer than the threshold
    let a = sp.i0;
    const close = last => { if (S[last][2] - S[a][2] >= rules.pauseFrom) { pauses.push({ t0: S[a][2], t1: S[last][2], x: S[a][0], sp }); for (let q = a; q <= last; q++) inPause[q] = 1; } };
    for (let i = sp.i0 + 1; i <= sp.i1; i++) if (Math.hypot((S[i][0] - S[a][0]) * ASPECT, S[i][1] - S[a][1]) > PAUSE_RADIUS) { close(i - 1); a = i; }
    close(sp.i1);
  }
  return { spans, pauses, returns, v, inPause };
}

// opts: { final: the moment is over, now: elapsed ms (live), bare: no header/footer (specimens), dots: override width }
function renderPaper(rec, opts = {}) {
  const V = opts.visit ? rec.visit : null;                        // continuous mode: one visit = one block on the roll
  const W = opts.dots || P.dots, k = W / 576, rps = P.mmps * DPMM, S = rec.samples, A = analyzePaper(rec, V ? Infinity : 150);
  const M = Math.round(26 * k), px = x => M + x * (W - 2 * M), sec = ms => (ms / 1000).toFixed(1), top = opts.bare || V ? 4 : HEADER_H;
  const G = opts.g2 || G2, v2 = (opts.gram || P.gram) === "v2" && (opts.style || P.style) === "surface";
  const MAXP = v2 && G.fullTime ? 1e15 : (opts.maxPauseS || P.pauseMaxS) * 1000, lastT = S.length ? S[S.length - 1][2] : 0;
  const closed = p => opts.final || opts.bare || p.t1 < lastT - 1 || (!V && (opts.now || 0) - p.t1 > 150);
  // a pause longer than the limit stops feeding paper: its bar is cut, and the full duration is written when it ends
  const rowOf = (sp, t) => { let cutMs = 0, br = 0; for (const e of sp.el) { if (t >= e.b) { cutMs += e.b - e.a; if (closed(e.p)) br += BREAK_H; } else if (t > e.a) cutMs += t - e.a; } return sp.y0 + (t - sp.t0 - cutMs) / 1000 * rps + br; };
  let y = top, prevEnd = 0;
  for (const sp of A.spans) { sp.el = A.pauses.filter(p => p.sp === sp && p.t1 - p.t0 > MAXP).map(p => ({ a: p.t0 + MAXP, b: p.t1, p }));
    sp.gap = sp.t0 - prevEnd; sp.yL = y; y += LBL; sp.y0 = y; sp.rows = Math.max(2, Math.ceil(rowOf(sp, sp.t1) - sp.y0)); y += sp.rows; prevEnd = sp.t1; }
  const row = rowOf;
  const Hh = Math.max(8, Math.ceil(y + (opts.bare ? 12 : !opts.final ? 40 : V ? EXIT_H : FOOTER_H)));   // spare rows below, so no stroke is ever clipped by the canvas edge
  const cv = document.createElement("canvas"); cv.width = W; cv.height = Hh;
  const c = cv.getContext("2d", { willReadFrequently: true });
  c.fillStyle = "#fff"; c.fillRect(0, 0, W, Hh); c.fillStyle = "#000"; c.strokeStyle = "#000"; c.textBaseline = "alphabetic";
  const text = (str, x, yy, size, bold, align) => { if (opts.bare) return; c.font = FONT(bold ? 700 : 400, Math.round(size * k)); c.textAlign = align || "left"; setLS(c, 0); c.fillText(str, x, yy); };

  // the only words on the paper: date and time, place if given, durations. All small.
  if (!opts.bare && !V) text(`${clock(rec.startMs)}${locText()}`, M, 20, TINY, false);
  for (const sp of A.spans) {
    // ENTRY: the first recorded point. Its clock time is set small at the edge.
    const ex = px(S[sp.i0][0]), er = Math.max(3, 6 * k);
    c.beginPath(); c.arc(ex, sp.y0, er, 0, 6.3); c.fill();
    const gapMs = V ? (V.continued ? 0 : V.emptyMs) : sp.gap, right = ex < W / 2;
    text((gapMs >= 1000 && right ? tinyDur(gapMs) + "   " : "") + clock(rec.startMs + (V ? 0 : sp.t0)) + (gapMs >= 1000 && !right ? "   " + tinyDur(gapMs) : ""), right ? W - M : M, sp.y0 + 4, TINY, false, right ? "right" : "left");
    if (gapMs >= 1000 && !opts.bare) { const bx = right ? W - M - 14 : M; c.fillRect(bx, sp.y0 - 18, 14, 2); c.fillRect(bx, sp.y0 - 13, 14, 2); }      // nobody was there: time passed, paper did not
    // MOVE: position against time. Slope is speed: steep = slow, flat = fast. PAUSE: position holds, time goes on, so the trace runs straight down.
    // A change of direction is simply a bend. Nothing here is a symbol.
    c.lineJoin = "round"; c.textAlign = "left"; c.textBaseline = "alphabetic";
    const cutNow = i => sp.el.some(e => closed(e.p) && S[i - 1][2] < e.b && S[i][2] >= e.b);       // the trace is broken where time was compressed
    if ((opts.style || P.style) === "line") {
      // A. LINE NOTATION: one line of constant weight through every sample. Where tracking dropped out, nothing is joined.
      c.lineCap = "round"; c.lineWidth = Math.max(1, P.wLine * k);
      for (let i = sp.i0 + 1; i <= sp.i1; i++) { if (cutNow(i) || S[i][2] - S[i - 1][2] > 250) continue; c.beginPath(); c.moveTo(px(S[i - 1][0]), row(sp, S[i - 1][2])); c.lineTo(px(S[i][0]), row(sp, S[i][2])); c.stroke(); }
    } else {
      // B. ACCUMULATED NOTATION: the same samples, the same mapping, the same three events. No line is drawn.
      //   MARKS    one short mark every 50 ms of recorded time, at the position held at that instant:
      //            \ moving right, / moving left, | not moving. Equal steps in time mean that speed sets the spacing by itself:
      //            fast movement pulls the marks apart, slow movement packs them, stillness stacks them into a solid vertical.
      //   RETURNS  short horizontal ticks across a mark: one tick for each earlier, separate time this position was occupied
      //            in the session (it must have been left for 0.7 s to count). Countable, at most four.
      //   FIELD    a raster of dots between the position and the same position shifted by the height in the frame:
      //            its width is how far above or below the middle the movement was. This is the dimension the trace leaves out.
      //   EDGES    (camera body tracking) two dotted lines: how wide the body was.
      const hasTracks = !!(V && rec.tracks && rec.tracks.length);
      const drawAcc = (S, inPause, i0, i1, t0, t1, trk) => {
        const Wd = W - 2 * M, vis = Uint16Array.from(V && V.bins0 ? V.bins0 : new Array(48).fill(0)), last = Float64Array.from(V && V.last0 ? V.last0 : new Array(48).fill(-1e12)), visAt = new Uint8Array(i1 - i0 + 1);
        for (let i = i0; i <= i1; i++) { const b = clamp(Math.floor(S[i][0] * 48), 0, 47); if (S[i][2] - last[b] > RETURN_GAP) vis[b]++; last[b] = S[i][2]; visAt[i - i0] = Math.min(255, vis[b]); }
        const variant = opts.style || P.style, sharp = variant === "textured", dotsOn = variant === "rounddots" || variant === "surface", surf = variant === "surface"; let lastMx = -1e9, lastMy = -1e9, still = 0; let spdS = -1, ph = 0, lastRes = 0;
        c.lineCap = "butt"; let j = i0, n = 0;
        const at = t => { while (j < i1 && S[j + 1][2] < t) j++; while (j > i0 && S[j][2] > t) j--; const a = S[j], b = S[Math.min(i1, j + 1)], q = b[2] > a[2] ? clamp((t - a[2]) / (b[2] - a[2]), 0, 1) : 0; return [lerp(a[0], b[0], q), lerp(a[1], b[1], q), b[2] - a[2], Math.min(i1, j + 1)]; };
        for (let t = t0 + 50; t <= t1; t += 50, n++) {
          if (sp.el.some(e => t > e.a && (t < e.b || !closed(e.p)))) continue;         // inside a compressed pause nothing is drawn
          const [xn, yn, gap, i1] = at(t); if (gap > 250) continue;                         // tracking dropped out: no data, no mark
          if (v2 && G.multi && !trk && hasTracks && S[i1][5] > 1) continue;                  // several regions here: each is drawn from its own track, not from their average
          const [xb, yb] = at(Math.max(t0, t - 150)); at(t);
          const hv = (xn - xb) / 0.15, dir = inPause[i1] || Math.abs(hv) < 0.03 ? 0 : hv > 0 ? 1 : -1;
          const x = px(xn), y = row(sp, t), ret = Math.min(visAt[i1 - i0] - 1, 4);
          if (sharp) {
            // B1 SHARP HATCHING: long thin slashes, square ends; returns as horizontal ticks; square raster
            const len = (dir ? 14 : 12) * k, hx = dir * 0.5 * len / 2, hy = (dir ? 0.866 : 1) * len / 2;
            c.lineCap = "butt"; c.lineWidth = Math.max(1.6, 2 * k); c.beginPath(); c.moveTo(x - hx, y - hy); c.lineTo(x + hx, y + hy); c.stroke();
            if (ret > 0 && n % 2 === 0) { c.lineWidth = Math.max(1.4, 1.6 * k); c.beginPath(); for (let r = 0; r < ret; r++) { const yy = y + (r - (ret - 1) / 2) * 3.2 * k; c.moveTo(x - 7 * k, yy); c.lineTo(x + 7 * k, yy); } c.stroke(); }
            if (n % 4 === 0) { const xs = clamp(x + (yn - 0.5) * Wd * 0.6, 4, W - 6), a = Math.min(x, xs), b = Math.max(x, xs), g = 6, o = (n / 4) % 2 ? 3 : 0, yy = Math.round(y);
              for (let gx = Math.ceil((a - o) / g) * g + o; gx <= b; gx += g) c.fillRect(gx, yy, 2, 2); }
          } else {
            // B2 ROUNDED MICRO-STROKES: the same direction rule, shorter and round-ended. A mark is set only when it is at least
            //    5.5 dots from the last one, so slow passages and pauses keep white between marks instead of closing into black.
            //    A return makes the mark thicker instead of crossing it.
            still = dir === 0 ? still + 1 : 0;
            if (surf && v2) {
              // V2. One vocabulary: the dense round mark (core), the dot raster (halftone), and fine fragments. Nothing new is drawn;
              // what the movement decides is how much of each there is.
              //   SPEED      displacement of the tracked point over the last 150 ms (frame heights per second), smoothed and clamped.
              //              "balance": slow = the core thins and breaks into fragments while a soft dithered band of raster dots
              //              opens around it; at S_REF the mark is exactly the V1 mark; fast = long heavy marks and no band.
              //   DIRECTION  the mark leans by how sideways the movement is (up to 46 degrees; up/down stands upright), and the dot
              //              raster is sheared the same way, so its dots line up along the direction of travel.
              //   PAUSE      "residual": the core tapers off within 0.6 s and single dots continue at the held position, further and
              //              further apart, for as long as the stillness lasts. "space": the same, without the dots. Either way
              //              the paper keeps its pace, so the length of the quiet stretch is the duration.
              const vx = (xn - xb) / 0.15 * ASPECT, vy = (yn - yb) / 0.15, spd = Math.hypot(vx, vy), paused = !!inPause[i1];
              if (!paused && spd >= 0.04) still = 0;                                        // moving up or down is movement, not stillness
              spdS = n === 0 || spdS < 0 ? spd : lerp(spdS, spd, 0.35);
              const f = clamp(Math.pow(Math.max(spdS, 0.02) / S_REF, 0.8), 0.5, 2), slow = clamp((1 - f) * 2, 0, 1), fast = clamp(f - 1, 0, 1);   // slow, fast: 0..1 either side of S_REF
              const lean = !G.dir ? dir * 0.6545 : dir === 0 || spd < 1e-6 ? 0 : vx / spd, th = lean * 0.8;                 // 0.8 rad = 46 degrees; 0.6545 * 46 = the V1 lean of 30
              const quiet = paused && (G.pause === "residual" || G.pause === "space"), bal = G.speed === "balance";
              let fs = 1, fw = 1, keep = true, halo = 0;
              if (bal) { fs = lerp(1, 0.8, slow) + 0.85 * fast; fw = lerp(1, 0.42, slow) + 0.9 * fast; keep = h32(n * 7919 + S[i0][2]) < 1 - 0.5 * slow; halo = 26 * slow * k; }
              else if (G.speed === "scale") { fs = f; fw = f; } else if (G.speed === "weight") fw = f;
              if (paused) { fs = 1; fw = 1; keep = true; halo = 0; }                         // a pause is not slow movement
              if (quiet) { const tp = 1 - still / 12; fw = tp; keep = tp > 0.3; }           // the core lets go of the position within 0.6 s
              const len = lerp(7, 9, Math.min(1, Math.abs(lean) / 0.6545)) * k * fs, hx = Math.sin(th) * len / 2, hy = Math.cos(th) * len / 2; c.lineCap = "round"; c.lineWidth = 2.8 * k * fw;
              const reps = quiet ? 0 : Math.max(ret, 0);
              const put = (X, Y) => { for (let r = 0; r <= reps; r++) { const ox = (r % 2 ? 1 : -1) * Math.ceil(r / 2) * 3.4 * k * fs; c.beginPath(); c.moveTo(X + ox - hx, Y - hy); c.lineTo(X + ox + hx, Y + hy); c.stroke(); } };
              if (!keep) {}
              else if (G.speed !== "density" || paused) put(x, y);
              else if (f >= 1) { const m = Math.min(4, Math.round(f * f)); for (let q = 0; q < m; q++) { const tq = t - 50 * q / m; if (tq < t0) break; const [xq] = at(tq); put(px(xq), row(sp, tq)); } at(t); }
              else if (dir === 0 || n % (f < 0.62 ? 3 : 2) === 0) put(x, y);
              if (!paused || still === 0) lastRes = 0;
              if (quiet) { if (G.pause === "residual" && still > 8 && still - lastRes >= 2 + Math.min(14, Math.floor(still / 10))) { lastRes = still; c.beginPath(); c.arc(x, y, 1.3 * k, 0, 6.3); c.fill(); } }
              else if (still > 2 && G.pause !== "mass") { const r = 2.6 * Math.sqrt(still % 72) * k, a2 = still * 2.39996; c.beginPath(); c.arc(x + r * Math.cos(a2), y + 0.3 * r * Math.sin(a2), 1.4 * k, 0, 6.3); c.fill(); }
              else if (still > 2) {
                const R = Math.min(2.6 * Math.sqrt(still), 62) * k, a2 = still * 2.39996;
                for (let q = 0; q < 2; q++) { const u = h32(still * 7919 + q * 104729), r = R * (q ? Math.sqrt(u) : Math.pow(u, 1.5)), aa = a2 + q * 2.1;
                  c.beginPath(); c.arc(x + r * Math.cos(aa), y + 0.16 * r * Math.sin(aa), (h32(still * 31 + q) < 0.22 ? 2 : 1.4) * k, 0, 6.3); c.fill(); }
              }
              // the dot raster: the height field of V1, plus (balance) the band that opens around slow movement. One lattice for both;
              // each raster row is shifted by the lean, which shears the lattice along the direction of travel. Nothing while quiet.
              if (n % 4 === 0 && !quiet) {
                const g = 7; ph = G.dir ? ((ph + lean * g / 3) % g + g) % g : (n / 4) % 2 ? 3.5 : 0;
                const xs = clamp(x + (yn - 0.5) * Wd * 0.6, 4, W - 6), a = Math.min(x, xs) + 5 * k, b = Math.max(x, xs) - (xs > x ? 0 : 5 * k);
                for (let gx = Math.ceil((a - ph) / g) * g + ph; gx <= b; gx += g) { c.beginPath(); c.arc(gx, y, 1.2 * k, 0, 6.3); c.fill(); }
              }
              // the band around slow movement: points of one fixed staggered screen on the paper (7 across, 4 down) are inked where
              // the slow trace passes near them. Each point has its own fixed threshold, so the band is dense beside the trace and
              // dithers out toward its edge. It reaches at most 9 rows up, inside what live printing holds back.
              if (halo > 0.5 && !quiet) { const Rh = halo * 1.1, Rv = halo * 0.42, gy = 4, g = 7;
                for (let jy = Math.ceil((y - Rv) / gy); jy * gy <= y + Rv; jy++) { const o = jy & 1 ? 3.5 : 0, Y = jy * gy, dy = (Y - y) / Rv;
                  for (let ix = Math.ceil((x - Rh - o) / g); ix * g + o <= x + Rh; ix++) { const X = ix * g + o, d = Math.hypot((X - x) / Rh, dy); if (d >= 1 || X < 4 || X > W - 6) continue;
                    if (h32(ix * 73856093 + jy * 19349663) < Math.pow(1 - d, 0.8)) { c.beginPath(); c.arc(X, Y, 1.2 * k, 0, 6.3); c.fill(); } } }
              }
            } else if (surf) {
              // B4 ACCUMULATED SURFACE: nothing is thinned out. Every 50 ms leaves its round mark, so marks that fall close together merge:
              //    slow passages close into a band, a pause into a solid core. Each earlier time this place was occupied adds one more
              //    mark beside this one (up to four), so ground that is gone over again and again builds into a wider, blacker form.
              //    While position holds, a dot is also added every 50 ms on a fixed spiral around the trace, refilling the same small
              //    area for as long as the pause lasts: the longer the stillness, the denser the mass. Its edge stays stippled.
              const len = (dir ? 9 : 7) * k, hx = dir * 0.5 * len / 2, hy = (dir ? 0.866 : 1) * len / 2; c.lineCap = "round"; c.lineWidth = 2.8 * k;
              for (let r = 0; r <= Math.max(ret, 0); r++) { const ox = (r % 2 ? 1 : -1) * Math.ceil(r / 2) * 3.4 * k; c.beginPath(); c.moveTo(x + ox - hx, y - hy); c.lineTo(x + ox + hx, y + hy); c.stroke(); }
              if (still > 2) { const q = still % 72, r = 2.6 * Math.sqrt(q) * k, th = still * 2.39996; c.beginPath(); c.arc(x + r * Math.cos(th), y + 0.3 * r * Math.sin(th), 1.4 * k, 0, 6.3); c.fill(); }
            } else if (Math.hypot(x - lastMx, y - lastMy) >= 5.5 * k) {
              const len = (dir ? 8 : 6.5) * k, hx = dir * 0.5 * len / 2, hy = (dir ? 0.866 : 1) * len / 2;
              c.lineCap = "round"; c.lineWidth = (2.4 + Math.min(Math.max(ret, 0), 3) * 0.7) * k; c.beginPath(); c.moveTo(x - hx, y - hy); c.lineTo(x + hx, y + hy); c.stroke(); lastMx = x; lastMy = y;
            }
            if (dotsOn && !(surf && v2)) {
              // B3 + DOT ACCUMULATION: while position holds, one dot is added every 100 ms. With nowhere new to go, the dots wind outward
              //    around the trace (a fixed spiral, restarting every 4 s), so stillness gathers into a stippled column as long as it lasted.
              if (!surf && still > 2 && still % 2 === 0) { const q = (still / 2) % 40, r = 3.2 * Math.sqrt(q) * k, th = q * 2.39996; c.beginPath(); c.arc(x + r * Math.cos(th), y + 0.3 * r * Math.sin(th), 1.3 * k, 0, 6.3); c.fill(); }
              //    and the height field, in round dots on a staggered raster
              if (n % 4 === 0) { const xs = clamp(x + (yn - 0.5) * Wd * 0.6, 4, W - 6), a = Math.min(x, xs) + 5 * k, b = Math.max(x, xs) - (xs > x ? 0 : 5 * k), g = 7, o = (n / 4) % 2 ? 3.5 : 0;
                for (let gx = Math.ceil((a - o) / g) * g + o; gx <= b; gx += g) { c.beginPath(); c.arc(gx, y, 1.2 * k, 0, 6.3); c.fill(); } }
            }
          }
          if (S[i1][4] && n % 3 === 0) { const hw = S[i1][4] * Wd / 2; c.fillRect(Math.round(x - hw), Math.round(y), 2, 2); c.fillRect(Math.round(x + hw), Math.round(y), 2, 2); }
        }
      };
      drawAcc(S, A.inPause, sp.i0, sp.i1, sp.t0, sp.t1, false);
      // SEVERAL REGIONS (V2, camera: body). While more than one separate region was seen, each was followed on its own track.
      // Every track is written with the same marks into the same record. A track is a region followed from frame to frame by
      // position: it is not a person, and nothing here knows who anyone is. Its first point is an entry, like any other.
      if (v2 && G.multi && hasTracks) for (const T of rec.tracks) {
        const TS = T.samples, m = TS.length; if (m < 6 || TS[m - 1][2] - TS[0][2] < 250) continue;
        const TA = analyzePaper({ samples: TS }, Infinity);
        if (!sp.el.some(e => TS[0][2] > e.a && (TS[0][2] < e.b || !closed(e.p)))) { c.beginPath(); c.arc(px(TS[0][0]), row(sp, TS[0][2]), Math.max(3, 6 * k), 0, 6.3); c.fill(); }
        drawAcc(TS, TA.inPause, 0, m - 1, TS[0][2], TS[m - 1][2], true);
      }
    }
  }
  for (const p of A.pauses) {              // only a pause longer than the limit is marked: the vertical scale is broken there, and says so
    if (p.t1 - p.t0 <= MAXP || !closed(p)) continue;
    const x = px(p.x), b = row(p.sp, p.t0) + MAXP / 1000 * rps, hw = Math.round(9 * k);
    c.fillRect(x - hw, b + 8, hw * 2, 2); c.fillRect(x - hw, b + 18, hw * 2, 2);
    c.textBaseline = "alphabetic"; text(tinyDur(p.t1 - p.t0), x < W / 2 ? x + hw + 8 : x - hw - 8, b + 18, TINY, false, x < W / 2 ? "left" : "right");
  }
  if (V && opts.final && !V.split && S.length) { const lx = px(S[S.length - 1][0]); text(tinyDur(rec.durationMs), lx < W / 2 ? W - M : M, y + 16, TINY, false, lx < W / 2 ? "right" : "left"); }
  if (opts.final && !opts.bare && !V) text(tinyDur(rec.durationMs), M, y + 18, TINY, false);
  // 1 bit: the printer has no grey. What is thresholded here is exactly what is previewed and sent.
  const img = c.getImageData(0, 0, W, Hh), d = img.data;
  for (let i = 0; i < d.length; i += 4) { const b = d[i] < 150 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = b; d[i + 3] = 255; }
  c.putImageData(img, 0, 0);
  // rows that can no longer change
  let stable = Hh;
  if (!opts.final) {
    let tau = (opts.now || 0) - (V ? Math.max(holdBack(), P.leaveMs + 250) : holdBack());
    if ((opts.style || P.style) !== "line") tau -= (v2 ? Math.ceil(13 * Math.max(1, k)) : 12) / rps * 1000;                    // textured marks reach above their own moment; rows wait until none can
    const lp = A.pauses[A.pauses.length - 1]; if (lp && !closed(lp)) tau = Math.min(tau, lp.t1 - Math.max(400, 16 / rps * 1000));      // an open pause may still receive its label
    stable = top; for (const sp of A.spans) if (sp.t0 <= tau) stable = Math.floor(Math.min(sp.y0 + sp.rows, rowOf(sp, Math.min(tau, sp.t1)))); }
  return { cv, img, W, H: opts.final || opts.bare ? Hh : Math.ceil(y), stable: Math.min(stable, Math.ceil(y)), still: S.length > 0 && A.inPause[S.length - 1] === 1,
    counts: { entries: A.spans.length, pauses: A.pauses.length } };
}
function glyph(c, ch, x, y, size, bold) {      // one character, centred on a point
  c.font = FONT(bold ? 700 : 400, size); const m = c.measureText(ch);
  c.fillText(ch, x + (m.actualBoundingBoxLeft - m.actualBoundingBoxRight) / 2, y + (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2);
}
function packRows(img, a, b) {             // rows a..b → 1 bit per dot, most significant bit first, 1 = black
  const W = img.width, bpr = W >> 3, out = new Uint8Array(bpr * (b - a)), d = img.data;
  for (let y = a; y < b; y++) for (let x = 0; x < W; x++) if (d[(y * W + x) * 4] === 0) out[(y - a) * bpr + (x >> 3)] |= 0x80 >> (x & 7);
  return out;
}
function b64(u8) { let s = ""; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); }

/* ---- print queue: one pipeline for the virtual printer and the physical one ----
   Strips are generated once, queued in order, and delivered one at a time.
   Target "virtual": the strip is "printed" at the virtual print speed, then appears on the paper preview.
   Target "bridge":  the strip is sent to the local bridge, and appears on the preview only when the bridge has accepted it.
   The preview therefore shows what has left the queue, never what is merely planned. */
const sleep = ms => new Promise(r => setTimeout(r, ms));
const fnvU8 = (h, u) => { for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 0x01000193); } return h >>> 0; };
const pq = { url: "", connected: false, info: null, armed: false, halted: false, items: [], busy: false, session: "", seq: 0, err: "", sentRows: 0,
  count: { printed: 0, virtual: 0 }, genRows: 0, delRows: 0, hGen: 0x811c9dc5, hDel: 0x811c9dc5, rowsUsed: 0 };
try { pq.rowsUsed = +localStorage.getItem("after-use-roll-used") || 0; } catch (_) {}
const roll = { strips: [], rows: 0, truncated: false };          // every strip generated since Reset, for the full export
const physical = () => pq.connected && pq.armed;
const paperLeftM = () => P.rollM - pq.rowsUsed / DPMM / 1000;
function newPrintSession(kind) { pq.session = `${kind}-${Date.now().toString(36)}`; pq.seq = 0; pq.sentRows = 0; }
function enqueueStrip(img, a, b, force) {
  const bits = packRows(img, a, b), h = b - a;
  pq.items.push({ type: "strip", session: pq.session, seq: pq.seq++, width: img.width, height: h, bits, target: pq.connected && (pq.armed || force) ? "bridge" : "virtual" });
  pq.genRows += h; pq.hGen = fnvU8(pq.hGen, bits);
  if (roll.rows < 800000) { roll.strips.push({ w: img.width, h, bits }); roll.rows += h; } else roll.truncated = true;
}
function enqueueEnd(force) { pq.items.push({ type: "end", session: pq.session, seq: pq.seq++, target: pq.connected && (pq.armed || force) ? "bridge" : "virtual" }); }
const stripRows = () => clamp(Math.round(P.mmps * DPMM / 2), 6, 24);
function emit(out, upto) { const st = stripRows(); for (let a = pq.sentRows; a < upto; a += st) enqueueStrip(out.img, a, Math.min(a + st, upto)); if (upto > pq.sentRows) pq.sentRows = upto; }
const wholeStrips = stable => stable <= pq.sentRows ? pq.sentRows : stable - ((stable - pq.sentRows) % stripRows());
function haltPrint(msg) { pq.halted = true; say(msg); printerUI(); }
async function pump() {
  if (pq.busy) return; pq.busy = true;
  try {
    while (!pq.halted) {
      const it = pq.items[0]; if (!it) break;
      try {
        if (it.target === "bridge") {
          if (it.type === "strip" && paperLeftM() < 0.3) { haltPrint("Printing halted: by the page's count the roll is nearly empty. Load paper, press New roll loaded, then Resume. The queue is intact."); break; }
          const res = await fetch(pq.url + (it.type === "end" ? "/end" : "/print"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ session: it.session, seq: it.seq, width: it.width, height: it.height, data: it.bits ? b64(it.bits) : undefined }) });
          const j = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(j.error || `bridge answered ${res.status}`);
          pq.err = "";
        } else if (it.type === "strip") await sleep(it.height / DPMM / Math.max(1, P.vmmps) * 1000);       // the virtual print head takes time too
        if (pq.items[0] !== it) continue;                             // the queue was reset meanwhile
        if (pq.halted && it.target === "virtual") break;              // emergency stop during a virtual strip: it stays queued
        pq.items.shift(); if (it.type === "strip") deliver(it);
      } catch (e) { pq.err = String(e.message || e); printerUI(); await sleep(1200); }
      printerUI();
    }
  } finally { pq.busy = false; printerUI(); }
}
function deliver(it) {
  rollView.append(it.bits, it.width, it.height); pq.delRows += it.height; pq.hDel = fnvU8(pq.hDel, it.bits);
  if (it.target === "bridge") { pq.count.printed++; pq.rowsUsed += it.height; if (pq.count.printed % 10 === 0) try { localStorage.setItem("after-use-roll-used", pq.rowsUsed); } catch (_) {} }
  else pq.count.virtual++;
}
function unpackTo(c, bits, w, h, y, from = 0) {                     // 1-bit rows → pixels
  const img = c.createImageData(w, h), d = img.data, bpr = w >> 3;
  for (let yy = 0; yy < h; yy++) for (let x = 0; x < w; x++) { const v = bits[(from + yy) * bpr + (x >> 3)] & (0x80 >> (x & 7)) ? 0 : 255, i = (yy * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
  c.putImageData(img, 0, y);
}
const CHUNK = 1200;                                                 // the preview is a stack of canvases, so it can grow for a long time
const rollView = { cur: null, c: null, wrap: null, y: 0, rows: 0, n: 0,
  clear() { $("roll").textContent = ""; this.cur = null; this.rows = 0; this.n = 0; $("paperLen").textContent = "0.0 cm"; },
  append(bits, w, h) {
    for (let off = 0; off < h;) {
      if (!this.cur || this.cur.width !== w || this.y >= CHUNK) {
        this.wrap = document.createElement("div"); this.cur = document.createElement("canvas"); this.cur.width = w; this.cur.height = CHUNK; this.c = this.cur.getContext("2d"); this.wrap.appendChild(this.cur); $("roll").appendChild(this.wrap); this.y = 0;
        if (++this.n > 40) { $("roll").firstChild.remove(); this.n--; }     // older paper leaves the preview, not the record
      }
      const take = Math.min(h - off, CHUNK - this.y); unpackTo(this.c, bits, w, take, this.y, off); this.y += take; off += take; this.wrap.style.aspectRatio = `${w} / ${this.y}`;
    }
    this.rows += h; const cm = this.rows / DPMM / 10; $("paperLen").textContent = cm < 100 ? `${cm.toFixed(1)} cm` : `${(cm / 100).toFixed(2)} m`;
    const sc = $("paperScroll"); sc.scrollTop = sc.scrollHeight;    // keep the print head in view
  } };
// short demo: called a few times per second while it runs, and once more when it ends
function paperTick(rec, el, final) { const out = renderPaper(rec, { final, now: el }); emit(out, final ? out.H : wholeStrips(out.stable)); if (final) enqueueEnd(); pump(); }
function printWhole(out, kind) { newPrintSession(kind); for (let a = 0; a < out.H; a += 96) enqueueStrip(out.img, a, Math.min(a + 96, out.H), true); enqueueEnd(true); pump(); printerUI(); }
function textBlock(lines, tail = 0) {                              // head and foot of the roll: type only
  const W = P.dots, k = W / 576, M = Math.round(26 * k); let H = 12; for (const l of lines) H += l.rule ? 16 : Math.round((l.size || 13) * k) + (l.gap || 7); H += tail;
  const cv = document.createElement("canvas"); cv.width = W; cv.height = H; const c = cv.getContext("2d", { willReadFrequently: true });
  c.fillStyle = "#fff"; c.fillRect(0, 0, W, H); c.fillStyle = "#000"; c.textBaseline = "alphabetic"; let y = 12;
  for (const l of lines) { if (l.rule) { c.fillRect(M, y + 5, W - 2 * M, 2); y += 16; continue; } const s = Math.round((l.size || 13) * k); y += s; c.font = FONT(l.bold ? 700 : 400, s); setLS(c, 0); c.fillText(l.t, M, y); y += l.gap || 7; }
  const img = c.getImageData(0, 0, W, H), d = img.data; for (let i = 0; i < d.length; i += 4) { const b = d[i] < 150 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = b; d[i + 3] = 255; }
  c.putImageData(img, 0, 0); return { cv, img, W, H };
}

/* ---- continuous recording: the system stays available; visits are recorded as they happen ---- */
const sessions = [];                       // every finished session since Reset: all that is needed to draw the roll again
const headBlock = (startMs, loc) => textBlock([{ t: `${clock(startMs)}${loc || ""}`, size: TINY }], 4);
const footBlock = (startMs, end) => textBlock([{ t: `${clock(end)}  ${tinyDur(end - startMs)}`, size: TINY }], 100);
function rebuildRoll() {
  if (sys.on || !sessions.length) return false;
  pq.items = pq.items.filter(i => i.target === "bridge"); roll.strips = []; roll.rows = 0; roll.truncated = false; rollView.clear(); pq.genRows = pq.delRows = 0; pq.hGen = pq.hDel = 0x811c9dc5;
  const put = out => { const bits = packRows(out.img, 0, out.H); roll.strips.push({ w: out.W, h: out.H, bits }); roll.rows += out.H; pq.genRows += out.H; pq.delRows += out.H; rollView.append(bits, out.W, out.H); };
  for (const ss of sessions) { put(headBlock(ss.startMs, ss.loc)); for (const v of ss.visits) if (v.samples) { const br = blankRows(v); if (br > 12) put(blankBlock(br)); const a = roll.rows; put(renderPaper(v, { visit: true, final: true })); v.paperRows = [a, roll.rows]; } put(footBlock(ss.startMs, ss.end)); }
  $("paperScroll").scrollTop = 0; printerUI(); return true;
}
const sys = { on: false, startMs: 0, cur: null, lastSeen: 0, lastExit: 0, n: 0, presentMs: 0, visits: [], lastTick: 0, still: false, cont: false, wake: null, samples: 0, uiT: 0, stoppedAt: null };
function sysLine(wall) {
  return `${sys.n} ${sys.n === 1 ? "ENTRY" : "ENTRIES"} · ` + (sys.cur ? `PRESENT ${fmtDur(wall - sys.cur.startMs)}${sys.still ? " · STILL" : ""}` : `EMPTY ${fmtDur(wall - (sys.lastExit || sys.startMs))}${sys.lastEnd && sys.lastEnd !== "left" && sys.lastEnd !== "none" ? " · LAST: " + sys.lastEnd.toUpperCase() : ""}`) + ` · PAPER ${(pq.genRows / DPMM / 1000).toFixed(2)} M`;
}
function sysStart() {
  if (sys.on || state.phase === "live" || state.phase === "developing") return;
  if (state.input !== "mouse" && !state.camOn) startCamera();
  state.viewing = null; state.rec = null; state.phase = "before"; clearTrail();
  Object.assign(sys, { lastEnd: "", on: true, startMs: Date.now(), cur: null, lastSeen: 0, lastExit: 0, n: 0, presentMs: 0, visits: [], still: false, cont: false, samples: 0, stoppedAt: null, bins: new Uint16Array(48), binLast: new Float64Array(48).fill(-1e12), loc: locText() });
  newPrintSession("roll");
  const out = headBlock(sys.startMs, sys.loc);
  emit(out, out.H); pump();
  try { if (navigator.wakeLock) navigator.wakeLock.request("screen").then(w => { sys.wake = w; }, () => {}); } catch (_) {}
  $("sysState").textContent = "ON"; syncUI(); say("On. The left shows the moment and lets it go; the right keeps what remains.");
}
function sysStep(wall) {
  const p = state.ptr;
  if (p.present) {
    if (!sys.cur) { sys.n++; sys.cur = { n: sys.n, startMs: wall, startedAt: new Date(wall).toISOString(), input: inputName(), samples: [], durationMs: 0, lastT: -1e9,
        visit: { emptyMs: wall - (sys.lastExit || sys.startMs), continued: sys.cont, split: false, bins0: Array.from(sys.bins), last0: Array.from(sys.binLast, t => t - wall) }, paperRows: [roll.rows, roll.rows] }; sys.cont = false; const br = blankRows(sys.cur); if (br > 12) { const o = blankBlock(br); pq.sentRows = 0; emit(o, o.H); pump(); sys.cur.paperRows = [roll.rows, roll.rows]; } pq.sentRows = 0; state.lastPt = null; }
    const v = sys.cur, t = wall - v.startMs;
    const R = (state.input === "body" || state.input === "pose") && p.regions && p.regions.length > 1 ? p.regions : null;
    if (t - v.lastT >= 33) { const sm = [r4(p.x), r4(p.y), t, p.pinch ? 1 : 0]; if (p.w || R) sm.push(r4(p.w || 0)); if (R) { sm.push(R.length); trackStep(v, R, t); } v.samples.push(sm); v.lastT = t; }      // about 30 samples a second is enough for paper
    if (R && v.act) { const keep = state.lastPt; for (const a of v.act) if (a.seen === t || t - a.seen < 40) { state.lastPt = a.lp || null; drawTrail(a.x, a.y, wall, false); a.lp = state.lastPt; } state.lastPt = keep; }
    else drawTrail(p.x, p.y, wall, p.pinch);
    sys.lastSeen = wall;
  } else if (sys.cur && wall - sys.lastSeen > P.leaveMs) sysClose(false);
  const v = sys.cur;
  if (v && wall - sys.lastTick >= 250 && wall - v.startMs >= 250) {
    sys.lastTick = wall; const out = renderPaper(v, { visit: true, now: wall - v.startMs }); sys.still = out.still;
    emit(out, wholeStrips(out.stable)); pump();
    if (out.H > 6000) sysClose(true);                              // a very long visit is cut into blocks so nothing grows without bound
  }
}
// Several regions at once: each is followed from one frame to the next by nearest position and written to its own track.
// A track ends when its region is not seen for 0.3 s. This follows regions, not people.
function trackStep(v, regs, t) {
  v.tracks = v.tracks || []; v.act = (v.act || []).filter(a => t - a.seen <= 300);
  const free = v.act.slice();
  for (const r of regs.slice().sort((a, b) => a.x - b.x)) {
    let best = -1, bd = 0.18; for (let i = 0; i < free.length; i++) { const d = Math.abs(free[i].x - r.x); if (d < bd) { bd = d; best = i; } }
    let a; if (best >= 0) { a = free.splice(best, 1)[0]; a.x = lerp(a.x, r.x, 0.5); a.y = lerp(a.y, r.y, 0.5); a.w = lerp(a.w, r.w, 0.3); }
    else { a = { x: r.x, y: r.y, w: r.w, T: { samples: [] } }; v.tracks.push(a.T); v.act.push(a); }
    a.seen = t; a.T.samples.push([r4(a.x), r4(a.y), t, 0, r4(a.w)]);
  }
}
// V2, optional: time with nobody there also takes paper (at most EMPTY_CAP_S per absence; the true length is still written beside the entry)
const blankRows = v => P.gram === "v2" && G2.emptyTime && v.visit && !v.visit.continued ? Math.round(Math.min(v.visit.emptyMs, EMPTY_CAP_S * 1000) / 1000 * P.mmps * DPMM) : 0;
const blankBlock = rows => textBlock([], Math.max(0, rows - 12));
function sysClose(split) {
  const v = sys.cur; if (!v) return; sys.cur = null; sys.still = false;
  v.durationMs = v.samples.length ? v.samples[v.samples.length - 1][2] : 0;
  if (v.durationMs < 250 && pq.sentRows === 0 && !v.visit.continued) { sys.n--; return; }       // a flicker of the tracker is not a visit
  v.visit.split = split;
  const out = renderPaper(v, { visit: true, final: true }); emit(out, out.H); pump(); v.paperRows[1] = roll.rows;
  for (const q of v.samples) { const b = clamp(Math.floor(q[0] * 48), 0, 47), tt = v.startMs + q[2]; if (tt - sys.binLast[b] > RETURN_GAP) sys.bins[b]++; sys.binLast[b] = tt; }
  sys.presentMs += v.durationMs; sys.lastExit = v.startMs + v.durationMs; sys.cont = split;
  delete v.lastT; delete v.act; if (v.tracks) v.tracks = v.tracks.filter(T => T.samples.length >= 6);
  // how the visit ended is recorded, not drawn: at an edge of the frame someone left; anywhere else the tracker lost what it was following
  const ls = v.samples[v.samples.length - 1]; v.end = split ? "continues" : !ls ? "none" : state.input === "mouse" ? "left" : ls[0] < 0.07 || ls[0] > 0.93 || ls[1] < 0.05 || ls[1] > 0.95 ? "left at the edge" : "lost inside the frame";
  sys.lastEnd = v.end; sys.visits.push(v); sys.samples += v.samples.length;
  for (let i = 0; sys.samples > 400000 && i < sys.visits.length; i++) if (sys.visits[i].samples) { sys.samples -= sys.visits[i].samples.length; sys.visits[i].samples = null; sys.visits[i].tracks = null; sys.visits[i].samplesDropped = true; }
}
function flushVirtual() {                  // nothing may keep moving after STOP: what is still queued for the virtual printer is set down at once
  while (pq.items.length && pq.items[0].target === "virtual") { const it = pq.items.shift(); if (it.type === "strip") deliver(it); }
  printerUI();
}
function sysStop() {
  if (!sys.on) return; sysClose(false); const end = Date.now(); sys.on = false; sys.stoppedAt = end;
  sessions.push({ startMs: sys.startMs, end, loc: sys.loc, visits: sys.visits });
  const out = footBlock(sys.startMs, end);
  pq.sentRows = 0; emit(out, out.H); enqueueEnd(); flushVirtual(); pump();
  try { if (sys.wake) sys.wake.release(); } catch (_) {} sys.wake = null;
  if (state.camOn || cam.starting) stopCamera(true);
  state.ptr.present = false; state.lastPt = null; $("sysState").textContent = "OFF"; renderCompare(); syncUI();
  const left = pq.items.length;
  say(`Stopped. ${sys.n} ${sys.n === 1 ? "entry" : "entries"} in ${tinyDur(end - sys.startMs)}, ${(roll.rows / DPMM / 1000).toFixed(2)} m of record.${left ? ` ${left} strips are still on their way to the printer.` : " Nothing is running."}`);
}

function calibration() {                   // width, clipping, dot pitch, line weights, type sizes
  const W = P.dots, H = 360, cv = document.createElement("canvas"); cv.width = W; cv.height = H; const c = cv.getContext("2d", { willReadFrequently: true });
  c.fillStyle = "#fff"; c.fillRect(0, 0, W, H); c.fillStyle = "#000";
  c.fillRect(0, 0, W, 2); c.fillRect(0, 0, 2, 200); c.fillRect(W - 2, 0, 2, 200);
  for (let x = 0; x < W; x += DPMM) c.fillRect(x, 8, 1, x % (DPMM * 10) === 0 ? 26 : x % (DPMM * 5) === 0 ? 18 : 10);
  c.font = FONT(700, 15); c.fillText(`AFTER USE · CALIBRATION · ${W} DOTS = ${(W / DPMM).toFixed(0)} MM`, 10, 62);
  c.font = FONT(400, 13); c.fillText("BOTH EDGE LINES VISIBLE? 1 TICK = 1 MM. THIS BLOCK = 45 MM TALL.", 10, 82);
  [1, 2, 4, 8, 14].forEach((w, i) => { c.fillRect(20 + i * 60, 100, w, 80); c.fillText(String(w), 16 + i * 60, 196); });
  for (let y = 0; y < 80; y += 8) for (let x = 0; x < 160; x += 8) if (((x + y) / 8) % 2 === 0) c.fillRect(W - 180 + x, 100 + y, 8, 8);
  c.fillRect(0, 200, W, 1); [11, 13, 15, 20, 28].reduce((yy, s) => { c.font = FONT(700, s); c.fillText(`${s} PX  2026-11-11 01:35:50 12.4 s`, 10, yy + s); return yy + s + 6; }, 208);
  const img = c.getImageData(0, 0, W, H), d = img.data; for (let i = 0; i < d.length; i += 4) { const b = d[i] < 150 ? 0 : 255; d[i] = d[i + 1] = d[i + 2] = b; }
  c.putImageData(img, 0, 0); return { cv, img, W, H };
}
function printerUI() {
  const strips = pq.items.filter(i => i.type === "strip"), rows = strips.reduce((a, i) => a + i.height, 0), phys = physical();
  const drv = pq.info ? `${pq.info.driver}${pq.info.target ? " → " + pq.info.target : ""}` : "";
  $("paperMode").textContent = !phys ? "Virtual printer" : pq.info.driver === "file" ? "Bridge · file driver (no hardware)" : "Printer · live";
  $("prStatus").textContent = pq.halted ? "HALTED by emergency stop. Nothing leaves the queue until Resume."
    : !pq.connected ? "Virtual printer. No hardware is connected; nothing is physically printed."
    : pq.err || pq.berr ? `Error: ${pq.err || pq.berr}. Retrying; nothing is lost.`
    : pq.info.driver === "file" ? `Bridge connected, FILE driver (no hardware).${pq.armed ? " Armed: strips are saved as images." : " Not armed: virtual printer in use."}`
    : `Bridge connected: ${drv}.${pq.info.dry ? " DRY RUN, nothing is printed." : ""}${pq.armed ? " Armed: strips go to the printer." : " Not armed: virtual printer in use."}${pq.info.waiting ? ` ${pq.info.waiting} batch waiting at the printer.` : ""}`;
  $("prQueue").textContent = `${strips.length} strips waiting (${(rows / DPMM / 10).toFixed(1)} cm) · ${pq.count.virtual} printed virtually · ${pq.count.printed} sent to printer`;
  $("prPaper").textContent = phys ? `about ${Math.max(0, paperLeftM()).toFixed(1)} m left (counted from a ${P.rollM} m roll)` : `${(roll.rows / DPMM / 1000).toFixed(2)} m generated since reset${roll.truncated ? " (export limit reached)" : ""}`;
  const busy = state.phase === "live" || state.phase === "developing", f = fixedRec();
  $("prTest").textContent = phys ? "Test print" : "Test virtual print"; $("prTest").disabled = busy || sys.on;
  $("prArm").disabled = !pq.connected || busy; $("prArm").setAttribute("aria-pressed", pq.armed);
  $("prStop").textContent = pq.halted ? "Resume printing" : "Emergency stop"; $("prStop").setAttribute("aria-pressed", pq.halted);
  $("prReprint").disabled = !f || busy || sys.on; $("longPng").disabled = !f;
}

async function connectPrinter() {
  const typed = $("prUrl").value.trim().replace(/\/$/, ""), tries = [typed, location.protocol === "http:" ? location.origin : null, "http://localhost:8787"].filter(Boolean);
  pq.connected = false; pq.info = null; $("prStatus").textContent = "Looking for the bridge…";
  for (const u of [...new Set(tries)]) {
    try { const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 2500); const r = await fetch(u + "/status", { signal: ctl.signal }); clearTimeout(tm);
      const j = await r.json(); if (j && j.afterUseBridge) { pq.url = u; pq.connected = true; pq.info = j; $("prUrl").value = u; break; } } catch (_) {}
  }
  if (!pq.connected) { pq.armed = false; say("No print bridge answered, so the virtual printer stays in use. For hardware: run  node bridge.js  and open http://localhost:8787."); }
  else if (pq.info.maxWidth && P.dots > pq.info.maxWidth) say(`Bridge found, but the page's printable width (${P.dots} dots) is wider than the printer's (${pq.info.maxWidth}). Set "Paper: printable width" to ${pq.info.maxWidth} or less before printing.`);
  else say(pq.info.driver === "file" ? "Bridge found. It is running the FILE driver, so nothing reaches hardware yet; strips are saved to the output folder." : `Bridge found: ${pq.info.target}. Nothing prints until you press Test print. Do that before arming live print.`);
  pq.berr = "";
  printerUI();
}

/* ============ 7. MAIN LOOP ============ */
function resize() {
  const r = plate.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), w = Math.max(320, Math.round(r.width * dpr));
  if (plate.width !== w) { plate.width = w; plate.height = Math.round(w / ASPECT); trail.width = plate.width; trail.height = plate.height; clearTrail(); }
}
const FADE = 3200; let lastFrame = 0;
function frame(now) {
  requestAnimationFrame(frame); resize();
  const sc = plate.width / RW, p = state.ptr, wall = Date.now(), dt = Math.min(100, now - lastFrame || 16); lastFrame = now;
  const running = sys.on || state.phase === "live";
  if (sys.on) sysStep(wall);
  else if (state.phase === "live") {
    const el = Math.min(DUR, (now - state.t0) * state.rate);
    if (state.sim) { for (let t = state.simT + 16; t <= el; t += 16) { const s = state.sim(t); if (s.present) addSample(s.x, s.y, t, s.pinch, now); state.simT = t; } }
    else if (p.present) addSample(p.x, p.y, el, p.pinch, now);
    if (el < DUR && el - state.paperT >= 250) { state.paperT = el; paperTick(state.rec, el, false); }
    if (el >= DUR) finish(now);
  }
  // what was drawn fades, always: the left side keeps nothing
  tctx.save(); tctx.setTransform(1, 0, 0, 1, 0, 0); tctx.globalCompositeOperation = "destination-out"; tctx.fillStyle = `rgba(0,0,0,${1 - Math.pow(0.02, dt / FADE)})`; tctx.fillRect(0, 0, trail.width, trail.height); tctx.restore();
  ctx.setTransform(sc, 0, 0, sc, 0, 0); ctx.fillStyle = BLACK; ctx.fillRect(0, 0, RW, RH);
  const shown = !sys.on && (state.viewing || (state.phase === "end" ? state.rec : null));
  if (shown) { drawRecord(ctx, shown); return; }
  ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(trail, 0, 0); ctx.setTransform(sc, 0, 0, sc, 0, 0);
  const cur = !sys.on && state.sim ? state.sim(Math.max(0, state.simT)) : p;
  if (running && cur.present) { ctx.fillStyle = "#fff"; ctx.beginPath(); ctx.arc(cur.x * RW, cur.y * RH, 6, 0, 6.3); ctx.fill(); }      // now
  if (sys.on && wall - sys.uiT > 400) { sys.uiT = wall; $("sysState").textContent = "ON · " + sysLine(wall).toLowerCase(); }
}

/* ============ 8. CONTROLS, ARCHIVE, EXPORT ============ */
const fixedRec = () => state.viewing || (state.phase === "end" ? state.rec : null);
function syncUI() {
  const busy = state.phase === "live" || state.phase === "developing", f = fixedRec();
  $("begin").disabled = state.phase !== "before" || !!state.viewing || sys.on;
  $("sysStart").disabled = sys.on || busy; $("sysStop").disabled = !sys.on; $("sysStart").setAttribute("aria-pressed", sys.on);
  $("fresh").disabled = busy || sys.on || (state.phase === "before" && !state.viewing);
  $("savePng").disabled = !f; $("exportJson").disabled = !f;
  for (const b of document.querySelectorAll("[data-demo],[data-test]")) b.disabled = busy || sys.on;
  for (const [id] of ENC.concat(PENC)) $(id).disabled = (busy || sys.on) && id !== "ppVmm" && id !== "ppRoll";
  $("modeA").disabled = $("modeB").disabled = busy || sys.on; $("modeA").setAttribute("aria-pressed", P.style === "line"); $("modeB").setAttribute("aria-pressed", P.style !== "line");
  for (const b of document.querySelectorAll("[data-acc]")) { b.disabled = busy || sys.on; b.setAttribute("aria-pressed", P.style !== "line" && P.style === b.dataset.acc); }                 // the rules must not change while strips are being printed
  for (const b of document.querySelectorAll("[data-test]")) b.setAttribute("aria-pressed", b.dataset.test === state.nextTest);
  printerUI();
  for (const b of document.querySelectorAll(".rec")) b.setAttribute("aria-pressed", !!f && +b.dataset.n === f.n);
}
function buildArchive() {
  const host = $("plates"); host.textContent = "";
  $("empty").hidden = state.archive.length > 0;
  for (const rec of state.archive) {
    const ents = analyzePaper(rec, 150).spans.length, b = document.createElement("button"); b.className = "rec"; b.dataset.n = rec.n;
    const cv = document.createElement("canvas"); renderRecordTo(cv, rec, 800);
    const t = document.createElement("b"); t.textContent = `Record ${p2(rec.n)}${rec.simulation ? " · simulation: " + rec.simulation : " · " + clock(rec.startMs)}`;
    const s = document.createElement("span"); if (rec.test) t.textContent += ` · test ${rec.test.toLowerCase()}`;
    s.textContent = `${tinyDur(rec.durationMs)} · ${ents} ${ents === 1 ? "entry" : "entries"} · ${rec.input}`;
    b.append(cv, t, s);
    b.onclick = () => { if (state.phase === "live" || state.phase === "developing" || sys.on) return; state.viewing = rec; syncUI(); say(`Looking at record ${p2(rec.n)}. It is fixed. Press New moment to return to the empty plate.`); };
    host.appendChild(b);
  }
  syncUI();
}
async function saveFile(filename, data) {
  try { if (window.claude && typeof window.claude.use === "function") { const dl = await window.claude.use("downloads"); if (dl) { await dl.save({ filename, data }); return true; } } }
  catch (err) { say(err && err.code === "declined" ? "Save was declined." : "This viewer could not save the file."); return false; }
  const blob = data instanceof Blob ? data : new Blob([data], { type: "application/json" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  return true;
}
$("savePng").onclick = () => { const rec = fixedRec(); if (!rec) return; const cv = document.createElement("canvas"); renderRecordTo(cv, rec, 3200);
  cv.toBlob(async b => { if (b && await saveFile(`after-use_record-${p2(rec.n)}.png`, b)) say("PNG saved at 3200 × 1800."); }, "image/png"); };
$("exportJson").onclick = async () => { const rec = fixedRec(); if (!rec) return;
  const doc = { project: "AFTER USE", note: "samples are [x, y, milliseconds, pressed(, width)]; x runs 0..1 across the area. Every image is rebuilt from samples + rules alone.",
    rules: { across: "horizontal position", down: "time", entry: "first recorded point", move: "trace of position over time; slope is speed", pause: "vertical segment", pauseFromMs: rules.pauseFrom, paper: P, version: P.gram, v2: P.gram === "v2" ? Object.assign({ speedIs: "displacement of the tracked point, frame heights per second", referenceSpeed: S_REF }, G2) : undefined }, record: rec };
  if (await saveFile(`after-use_record-${p2(rec.n)}.json`, JSON.stringify(doc))) say("JSON exported: the raw samples and the rules that draw them."); };
$("begin").onclick = () => begin(); $("fresh").onclick = fresh;
$("inMouse").onclick = () => setInput("mouse"); $("inBody").onclick = () => setInput("body"); $("inPose").onclick = () => setInput("pose"); $("inHand").onclick = () => setInput("hand");
$("relearn").onclick = () => { bodyRelearn(); say("Step out of view: the empty space is learned again in 4 seconds."); };
$("bodyThr").oninput = () => { const n = +$("bodyThr").value; if (n >= 5 && n <= 120) body.thr = n; };
try { $("loc").value = localStorage.getItem("after-use-loc") || ""; } catch (_) {}
function setStyle(st) {
  P.style = st; try { localStorage.setItem("after-use-03-paper", JSON.stringify(P)); } catch (_) {} buildGrammar(); syncUI();
  const redrawn = rebuildRoll();
  if (st !== "line") P.acc = st;
  say((st === "line" ? "Mode A, line notation." : `Mode B, accumulated notation: ${st === "textured" ? "sharp hatching" : st === "round" ? "rounded micro-strokes" : st === "surface" ? "accumulated surface" : "rounded micro-strokes with dot accumulation"}.`) + (redrawn ? " The record was drawn again from the same recorded data; nothing was recorded anew." : " Same samples, same mapping."));
}
/* ---- grammar experiments ---- */
function saveG2() { try { localStorage.setItem("after-use-04-g2", JSON.stringify(G2)); localStorage.setItem("after-use-03-paper", JSON.stringify(P)); } catch (_) {} }
function g2UI() {
  $("gramV1").setAttribute("aria-pressed", P.gram !== "v2"); $("gramV2").setAttribute("aria-pressed", P.gram === "v2");
  for (const b of document.querySelectorAll("[data-g2speed]")) b.setAttribute("aria-pressed", b.dataset.g2speed === G2.speed);
  for (const b of document.querySelectorAll("[data-g2pause]")) b.setAttribute("aria-pressed", b.dataset.g2pause === G2.pause);
  for (const k of ["dir", "multi", "fullTime", "emptyTime", "reach"]) $("g2" + k).checked = !!G2[k];
}
function g2Changed(msg) { saveG2(); g2UI(); buildGrammar(); const redrawn = rebuildRoll(); renderCompare(); if (lastGTest) renderGTest(lastGTest); say(msg + (redrawn ? " The record was drawn again from the same data." : sys.on ? " It applies from the next visit; what is already printed stays." : "")); }
$("gramV1").onclick = () => { P.gram = "v1"; g2Changed("Original grammar."); };
$("gramV2").onclick = () => { P.gram = "v2"; g2Changed("Grammar V2."); };
for (const b of document.querySelectorAll("[data-g2speed]")) b.onclick = () => { G2.speed = b.dataset.g2speed; g2Changed(`V2: speed sets ${G2.speed === "off" ? "nothing" : G2.speed}.`); };
for (const b of document.querySelectorAll("[data-g2pause]")) b.onclick = () => { G2.pause = b.dataset.g2pause; g2Changed("V2: what a pause leaves was changed."); };
for (const k of ["dir", "multi", "fullTime", "emptyTime", "reach"]) $("g2" + k).onchange = () => { G2[k] = $("g2" + k).checked; g2Changed("V2 rule changed."); };
// generated test movements: the same data is drawn twice, once by each grammar
function testRec(kind) {
  const smp = [], tracks = [], seg = []; let t = 0;
  const run = (dur, f) => { for (let u = 0; u <= dur; u += 33) { const q = f(u / dur, u); smp.push([r4(q[0]), r4(q[1]), Math.round(t + u), 0]); } t += dur; };
  const hold = (dur, x, y) => run(dur, () => [x, y]), go = (dur, x0, y0, x1, y1) => run(dur, q => [lerp(x0, x1, ease(q)), lerp(y0, y1, ease(q))]);
  if (kind === "speed") { go(9000, 0.08, 0.5, 0.92, 0.5); go(900, 0.92, 0.5, 0.1, 0.5); go(3200, 0.1, 0.5, 0.75, 0.5); go(600, 0.75, 0.5, 0.25, 0.5); go(6000, 0.25, 0.5, 0.6, 0.5); }
  else if (kind === "pause") { go(1800, 0.06, 0.5, 0.22, 0.5); hold(900, 0.22, 0.5); go(1500, 0.22, 0.5, 0.48, 0.5); hold(4000, 0.48, 0.5); go(1500, 0.48, 0.5, 0.76, 0.5); hold(13000, 0.76, 0.5); go(1200, 0.76, 0.5, 0.95, 0.5); }
  else if (kind === "dir") { go(2600, 0.1, 0.3, 0.6, 0.3); go(2600, 0.6, 0.3, 0.9, 0.82); go(2600, 0.9, 0.82, 0.9, 0.18); go(2600, 0.9, 0.18, 0.45, 0.7); go(2600, 0.45, 0.7, 0.1, 0.7); go(1300, 0.1, 0.7, 0.4, 0.7); go(1300, 0.4, 0.7, 0.15, 0.7); go(1300, 0.15, 0.7, 0.45, 0.7); }
  else {
    // one region; then two crossing in opposite directions (their average barely moves); then one moving while the other is still; then both still
    go(3000, 0.08, 0.5, 0.3, 0.5);
    const A = { samples: [] }, B = { samples: [] }; tracks.push(A, B); const t0 = t;
    const two = (dur, fa, fb) => { for (let u = 0; u <= dur; u += 33) { const q = u / dur, a = fa(q), b = fb(q), tt = Math.round(t + u); A.samples.push([r4(a), 0.5, tt, 0, 0.12]); B.samples.push([r4(b), 0.55, tt, 0, 0.12]); smp.push([r4((a + b) / 2), 0.52, tt, 0, 0.2, 2]); } t += dur; };
    two(4500, q => lerp(0.3, 0.85, ease(q)), q => lerp(0.9, 0.15, ease(q)));
    two(3500, q => lerp(0.85, 0.5, ease(q)), () => 0.15);
    two(3500, () => 0.5, q => lerp(0.15, 0.4, ease(q)));
    two(5000, () => 0.5, () => 0.4);
    two(2500, q => lerp(0.5, 0.95, ease(q)), q => lerp(0.4, 0.05, ease(q)));
  }
  return { n: 1, startMs: Date.UTC(2026, 0, 1, 12, 0, 0), startedAt: "2026-01-01T12:00:00.000Z", input: "generated", samples: smp, tracks: tracks.length ? tracks : undefined, durationMs: t, visit: { emptyMs: 0, continued: false, split: false, bins0: new Array(48).fill(0), last0: new Array(48).fill(-1e12) } };
}
let lastGTest = "";
function renderGTest(kind) {
  // three columns from the same generated data: the original rules; one V2 rule on its own; all V2 rules as set above.
  // For the pause test the second and third columns are the two ways of recording stillness.
  lastGTest = kind; const rec = testRec(kind); $("gtWrap").hidden = false;
  const off = { speed: "off", pause: "v1", dir: false, multi: false, fullTime: true, emptyTime: false };
  const cols = kind === "pause" ? [["gtA", "v1", null, "Original"], ["gtB", "v2", Object.assign({}, off, { pause: "residual" }), "V2 · only the pause rule: residual dots"], ["gtC", "v2", Object.assign({}, off, { pause: "space" }), "V2 · only the pause rule: nothing"]]
    : [["gtA", "v1", null, "Original"], ["gtB", "v2", Object.assign({}, off, kind === "speed" ? { speed: G2.speed === "off" ? "balance" : G2.speed } : kind === "dir" ? { dir: true } : { multi: true }), `V2 · only the ${kind === "speed" ? "speed" : kind === "dir" ? "direction" : "regions"} rule`], ["gtC", "v2", G2, "V2 · all rules as set"]];
  for (const [id, gram, g2, cap] of cols) { const o = renderPaper(rec, { visit: true, final: true, style: "surface", gram, g2: g2 || undefined }); const cv = $(id); cv.width = o.W; cv.height = o.H; cv.getContext("2d").drawImage(o.cv, 0, 0); $(id.replace("gt", "gtCap")).textContent = `${cap} · generated: ${kind}`; }
}
for (const b of document.querySelectorAll("[data-gtest]")) b.onclick = () => renderGTest(b.dataset.gtest);
g2UI();
$("modeA").onclick = () => setStyle("line"); $("modeB").onclick = () => setStyle(P.acc || "surface");
for (const b of document.querySelectorAll("[data-acc]")) b.onclick = () => setStyle(b.dataset.acc);
// one session, three views: where it happened, and the record in both notations
function renderCompare() {
  const vs = sys.visits.filter(v => v.samples && v.samples.length > 1); $("cmpWrap").hidden = !vs.length; if (!vs.length) return;
  const sv = $("cmpS"), g = sv.getContext("2d"); sv.width = 576; sv.height = 324; g.fillStyle = "#000"; g.fillRect(0, 0, 576, 324); g.strokeStyle = g.fillStyle = "#fff"; g.lineWidth = 2; g.lineCap = g.lineJoin = "round";
  for (const v of vs) { g.beginPath(); v.samples.forEach((q, i) => { if (i && q[2] - v.samples[i - 1][2] <= 250) g.lineTo(q[0] * 576, q[1] * 324); else g.moveTo(q[0] * 576, q[1] * 324); }); g.stroke(); g.beginPath(); g.arc(v.samples[0][0] * 576, v.samples[0][1] * 324, 4, 0, 6.3); g.fill(); }
  g.lineWidth = 1; for (const v of vs) for (const T of v.tracks || []) { g.beginPath(); T.samples.forEach((q, i) => { if (i && q[2] - T.samples[i - 1][2] <= 250) g.lineTo(q[0] * 576, q[1] * 324); else g.moveTo(q[0] * 576, q[1] * 324); }); g.stroke(); }
  for (const [id, style, gram] of [["cmpA", "line"], ["cmpB", "textured"], ["cmpC", "round"], ["cmpD", "rounddots"], ["cmpE", "surface", "v1"], ["cmpF", "surface", "v2"]]) {
    const outs = []; let H = 0; for (const v of vs) { const o = renderPaper(v, { visit: true, final: true, style, gram: gram || "v1" }); if (H + o.H > 30000) break; outs.push(o); H += o.H; }
    const cv = $(id); cv.width = P.dots; cv.height = H; const c = cv.getContext("2d"); c.fillStyle = "#fff"; c.fillRect(0, 0, cv.width, H); let y = 0; for (const o of outs) { c.drawImage(o.cv, 0, y); y += o.H; }
  }
}
for (const [btn, id, nm] of [["cmpSaveS", "cmpS", "spatial"], ["cmpSaveA", "cmpA", "line-notation"], ["cmpSaveB", "cmpB", "sharp-hatching"], ["cmpSaveC", "cmpC", "rounded-strokes"], ["cmpSaveD", "cmpD", "rounded-strokes-dots"], ["cmpSaveE", "cmpE", "accumulated-surface-original"], ["cmpSaveF", "cmpF", "accumulated-surface-v2"]]) $(btn).onclick = () => $(id).toBlob(async b => { if (b && await saveFile(`after-use_${nm}_${P.mmps}mm-per-s.png`, b)) say(`Saved the ${nm} rendering at ${P.mmps} mm per second.`); }, "image/png");
$("loc").oninput = () => { try { localStorage.setItem("after-use-loc", $("loc").value); } catch (_) {} };
$("camStart").onclick = startCamera; $("camStop").onclick = () => stopCamera();
for (const b of document.querySelectorAll("[data-demo]")) b.onclick = () => begin(DEMOS[b.dataset.demo]);

// encoding editor
const ENC = [["thPause", "pauseFrom"]];
const PENC = [["ppLine", "wLine"], ["ppSpeed", "mmps"], ["ppDots", "dots"], ["ppLeave", "leaveMs"], ["ppMaxP", "pauseMaxS"], ["ppVmm", "vmmps"], ["ppRoll", "rollM"]];
function fillEnc() { for (const [id, k] of ENC) $(id).value = rules[k]; for (const [id, k] of PENC) $(id).value = P[k]; }
let encTimer = 0;
function encChanged() {
  for (const [id, k] of ENC) { const el = $(id); if (el.type === "number") { const n = parseFloat(el.value); if (Number.isFinite(n) && n > 0) rules[k] = n; } else if (el.value.trim()) rules[k] = el.value.trim()[0]; }
  for (const [id, k] of PENC) { const n = parseFloat($(id).value); if (Number.isFinite(n) && n > 0) P[k] = k === "dots" ? clamp(Math.round(n / 8) * 8, 200, 832) : n; }
  rulesVersion++; try { localStorage.setItem("after-use-03-rules", JSON.stringify(rules)); localStorage.setItem("after-use-03-paper", JSON.stringify(P)); } catch (_) {}
  buildGrammar(); if (!sys.on) { renderCompare(); rebuildRoll(); }
  clearTimeout(encTimer); encTimer = setTimeout(buildArchive, 250);
  say("Encoding changed. Every stored moment has been translated again; the moments themselves are unchanged.");
}
for (const [id] of ENC.concat(PENC)) $(id).addEventListener("input", encChanged);
$("encReset").onclick = () => { rules = Object.assign({}, DEFAULT_RULES); P = Object.assign({}, DEFAULT_PAPER); fillEnc(); encChanged(); };

// tests: a label for the next real recording
const TEST_HELP = { "01 PASSING": "Test 01: come in from one side, cross once without stopping, leave the frame.", "02 PAUSING": "Test 02: move, hold still for a few seconds, then move on.", "03 RETURNING": "Test 03: move one way, turn around, come back." };
for (const b of document.querySelectorAll("[data-test]")) b.onclick = () => { state.nextTest = state.nextTest === b.dataset.test ? null : b.dataset.test; $("testNote").textContent = state.nextTest ? TEST_HELP[state.nextTest] + " Then press Begin." : "Pick a test, press Begin and perform it. The record and its print carry the test name."; syncUI(); };

// printer controls. Nothing prints unless Arm, Test or Reprint was pressed.
$("prConnect").onclick = connectPrinter;
$("prArm").onclick = () => { pq.armed = !pq.armed && pq.connected; say(pq.armed ? "Armed. From now on strips go to the bridge instead of the virtual printer." : "Disarmed. Strips go to the virtual printer; nothing reaches hardware."); printerUI(); };
$("prStop").onclick = () => {
  pq.halted = !pq.halted;
  if (pq.halted && pq.connected) fetch(pq.url + "/cancel", { method: "POST" }).catch(() => {});       // also clear what is already waiting at the printer
  say(pq.halted ? "Emergency stop: nothing more is sent, and what was waiting at the printer has been cancelled. Recording continues; the page keeps every unsent strip in order." : "Resumed. The queue is being printed in order.");
  printerUI(); if (!pq.halted) pump();
};
// while a bridge is connected, ask it now and then how the printer is doing
setInterval(async () => {
  if (!pq.connected) return;
  try { const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 2000), r = await fetch(pq.url + "/status", { signal: ctl.signal }); clearTimeout(tm); const j = await r.json();
    pq.info = j; pq.berr = j.lastError ? `printer: ${j.lastError}` : j.queue === "paused" ? "the macOS printer queue is paused" : ""; }
  catch (_) { pq.berr = "the bridge is not answering (is node bridge.js still running?)"; }
  printerUI();
}, 2500);
$("prTest").onclick = () => { printWhole(calibration(), "test"); say(physical() ? "Calibration pattern sent to the printer. Check: both edge lines visible, 10 ticks = 1 cm, block about 45 mm tall." : "Calibration pattern sent to the VIRTUAL printer. It appears strip by strip at the virtual print speed."); };
$("prReprint").onclick = () => { const rec = fixedRec(); if (!rec) return; printWhole(renderPaper(rec, { final: true }), "reprint-" + p2(rec.n)); say(`Record ${p2(rec.n)} queued again, complete, for the ${physical() ? "printer" : "virtual printer"}.`); };
$("newRoll").onclick = () => { pq.rowsUsed = 0; try { localStorage.setItem("after-use-roll-used", 0); } catch (_) {} say(`Paper count reset: a full ${P.rollM} m roll is assumed.`); printerUI(); };
$("sysStart").onclick = sysStart; $("sysStop").onclick = sysStop;
$("resetAll").onclick = () => {
  if (sys.on) { sys.on = false; sys.cur = null; try { if (sys.wake) sys.wake.release(); } catch (_) {} sys.wake = null; }
  if (state.camOn || cam.starting) stopCamera(true);
  Object.assign(sys, { visits: [], n: 0, presentMs: 0, samples: 0, stoppedAt: null, startMs: 0 }); sessions.length = 0;
  pq.items = []; pq.halted = false; pq.err = ""; pq.count = { printed: 0, virtual: 0 }; pq.genRows = pq.delRows = 0; pq.hGen = pq.hDel = 0x811c9dc5;
  roll.strips = []; roll.rows = 0; roll.truncated = false; rollView.clear();
  state.archive = []; persist(); state.phase = "before"; state.rec = null; state.viewing = null; state.sim = null; state.ptr.present = false; clearTrail(); buildArchive(); printerUI();
  $("sysState").textContent = "OFF"; renderCompare(); syncUI(); say("Reset. Nothing is running; the record is empty.");
};
$("rollPng").onclick = async () => {
  if (!roll.rows) { say("The paper is still empty."); return; }
  const pages = []; let cur = [], rows = 0; for (const s of roll.strips) { if (rows + s.h > 30000) { pages.push(cur); cur = []; rows = 0; } cur.push(s); rows += s.h; } pages.push(cur);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  for (let i = 0; i < pages.length; i++) {
    const W = Math.max(...pages[i].map(s => s.w)), H = pages[i].reduce((a, s) => a + s.h, 0), cv = document.createElement("canvas"); cv.width = W; cv.height = H; const c = cv.getContext("2d");
    c.fillStyle = "#fff"; c.fillRect(0, 0, W, H); let y = 0; for (const s of pages[i]) { unpackTo(c, s.bits, s.w, s.h, y); y += s.h; }
    const blob = await new Promise(r => cv.toBlob(r, "image/png")); if (!blob || !await saveFile(`after-use_paper_${stamp}${pages.length > 1 ? "_part" + p2(i + 1) : ""}.png`, blob)) return;
  }
  say(`Paper saved: ${(roll.rows / DPMM / 1000).toFixed(2)} m in ${pages.length} PNG file${pages.length > 1 ? "s" : ""}, the same dots the printer receives.`);
};
$("rollJson").onclick = async () => {
  const visits = sys.visits.concat(sys.cur ? [Object.assign({}, sys.cur, { open: true })] : []);
  const doc = { project: "AFTER USE", question: "What remains of a moment, and what is lost when that moment is translated into a visual record?", exportedAt: new Date().toISOString(),
    note: "Tracking data only; no camera image is ever stored. samples are [x, y, ms since entry, pressed, width, regions], x and y 0..1 inside the designated area; width and regions only with camera body tracking. regionTracks: while several separate regions were seen, each region followed on its own (regions, not identified people).",
    grammar: { across: "horizontal position", down: "time", entry: "a point: the first recorded point", move: "a continuous trace; it leans \\ when moving right and / when moving left", pause: "a vertical segment: position holds while time continues", pauseFromMs: rules.pauseFrom, paper: P, version: P.gram, v2: P.gram === "v2" ? Object.assign({ speedIs: "displacement of the tracked point, frame heights per second", referenceSpeed: S_REF }, G2) : undefined },
    recording: { startedAt: sys.startMs ? new Date(sys.startMs).toISOString() : null, stoppedAt: sys.stoppedAt ? new Date(sys.stoppedAt).toISOString() : null, running: sys.on, entries: sys.n, presentMs: sys.presentMs },
    visits: visits.map(v => ({ n: v.n, startedAt: v.startedAt, emptyBeforeMs: v.visit.emptyMs, continued: v.visit.continued, durationMs: v.durationMs, input: v.input, paperRows: v.paperRows, open: v.open || undefined, samplesDropped: v.samplesDropped || undefined, ended: v.end || undefined, samples: v.samples, regionTracks: v.tracks && v.tracks.length ? v.tracks.map(T => T.samples) : undefined })),
    demoRecords: state.archive, paper: { rows: roll.rows, metres: roll.rows / DPMM / 1000, truncated: roll.truncated, output: physical() ? "printer" : "virtual printer" } };
  if (await saveFile(`after-use_full-record_${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`, JSON.stringify(doc))) say(`Full record exported: ${visits.length} visits, ${state.archive.length} demo records.`);
};

$("longPng").onclick = () => { const rec = fixedRec(); if (!rec) return; const out = renderPaper(rec, { final: true });
  out.cv.toBlob(async b => { if (b && await saveFile(`after-use_paper-${p2(rec.n)}.png`, b)) say(`Long PNG saved: ${out.W} × ${out.H} dots, the same bitmap the printer receives.`); }, "image/png"); };

// notation reference: specimens are drawn by the real paper renderer from tiny synthetic inputs
function buildGrammar() {
  const mk = (fn, dur, gaps) => { const S = []; for (let t = 0; t <= dur; t += 20) { if (gaps && t > gaps[0] && t < gaps[1]) continue; S.push([fn(t), 0.5, t, 0]); } return { n: 0, samples: S, durationMs: dur, startMs: 0, startedAt: "", input: "" }; };
  const G = [
    ["Entry", "The first recorded point after no one was there.", "A point, because nothing has happened yet but a position at a time.", mk(t => 0.35 + t / 9000, 700)],
    ["Move", "Position changing over time.", "A trace. Its slope is the speed: nearly vertical is slow, nearly flat is fast. A change of direction is a bend; it needs no mark of its own.", mk(t => t < 900 ? 0.2 + t / 6000 : t < 1150 ? 0.35 + (t - 900) / 500 : 0.85 - (t - 1150) / 2500, 2000)],
    ["Pause", "Present, position stable.", "The trace runs straight down, because time continues while position does not. Its length is the duration.", mk(t => t < 400 ? 0.25 + t / 1600 : t < 1700 ? 0.5 : 0.5 + (t - 1700) / 1600, 2100)],
    ["Compressed pause", `A pause longer than ${P.pauseMaxS} s.`, "The only place where the time scale is broken, to save paper. The trace stops, two bars mark the cut, and the full duration is written beside it.", mk(t => t < 400 ? 0.25 + t / 1600 : t < 2900 ? 0.5 : 0.5 + (t - 2900) / 1600, 3300), { maxPauseS: 1 }],
    ["Absence", "No one detected. Not a pause.", "Nothing is drawn and no paper moves: there is no position to record. The next entry carries its clock time, so the gap can be read.", mk(t => t < 600 ? 0.3 + t / 4000 : 0.6 + (t - 2600) / 4000, 3200, [600, 2600])],
  ];
  const host = $("gram"); host.textContent = "";
  for (const [name, trig, why, rec, extra] of G) {
    const out = renderPaper(rec, Object.assign({ bare: true, dots: 288 }, extra || {})), f = document.createElement("figure"), cap = document.createElement("figcaption");
    const b = document.createElement("b"), i = document.createElement("i"); b.textContent = name; i.textContent = trig; cap.append(b, i, document.createTextNode(why)); f.append(out.cv, cap); host.appendChild(f);
  }
}
let armed = 0;
$("clear").onclick = () => { if (Date.now() - armed > 3000) { armed = Date.now(); $("clear").textContent = "Confirm: delete all records"; setTimeout(() => { $("clear").textContent = "Reset: delete all records"; }, 3000); return; }
  armed = 0; $("clear").textContent = "Reset: delete all records"; if (state.phase === "live" || state.phase === "developing") return;
  state.archive = []; persist(); state.phase = "before"; state.rec = null; state.viewing = null; clearTrail(); buildArchive(); say("All records deleted. The plate is empty."); };

fillEnc(); buildArchive(); buildGrammar(); syncUI(); printerUI();
if (document.fonts) { const re = () => { rulesVersion++; buildArchive(); buildGrammar(); }; Promise.all([document.fonts.load(FONT(400, 13), "0"), document.fonts.load(FONT(700, 13), "0")]).then(re, re); }
window.addEventListener("pagehide", () => stopCamera(true));
requestAnimationFrame(frame);
window.AFTER_USE = { onPoses, pose, testRec, G2, renderGTest, state, onHand, begin, rules: () => rules, DEMOS, renderPaper, packRows, pq, paper: () => P, sys, roll };