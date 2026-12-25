// ارسم بإصبعك — رسم بالكاميرا على أي سطح
// MediaPipe Tasks Vision (hand landmarker) + canvas compositing

import { FilesetResolver, HandLandmarker } from "./vendor/vision_bundle.mjs";

const stage = document.getElementById("stage");
const ctx = stage.getContext("2d", { willReadFrequently: false });
const statusEl = document.getElementById("status");
const startBtn = document.getElementById("startBtn");
const toolsRow = document.getElementById("tools");
const clearBtn = document.getElementById("clearBtn");
const saveBtn = document.getElementById("saveBtn");
const flipBtn = document.getElementById("flipBtn");
const hintEl = document.getElementById("hint");
const sheet = document.getElementById("sheet");
const helpBtn = document.getElementById("helpBtn");
const closeSheet = document.getElementById("closeSheet");
const picker = document.getElementById("picker");

const PARAMS = new URLSearchParams(location.search);
const DEMO = PARAMS.get("demo") === "1";
const CHECK = PARAMS.get("check") === "1";

const video = document.createElement("video");
video.playsInline = true;
video.muted = true;
video.autoplay = true;
video.setAttribute("playsinline", "");

let W = 0;
let H = 0;
let mask = document.createElement("canvas");
let maskCtx = mask.getContext("2d");
let tmp = document.createElement("canvas");
let tmpCtx = tmp.getContext("2d");

let sticker = null;
let stickerW = 0;
let stickerH = 0;
let anchor = null;
let lastPoint = null;

let landmarker = null;
let stream = null;
let facing = "environment";
let running = false;
let lastVideoTime = -1;
let lastDetect = 0;
let handSeenAt = 0;
let drawingNow = false;
let strokeDirty = false;
let completing = false;
let demoImg = null;
let statusKind = "";

// ---------- sizing ----------
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = Math.round(window.innerWidth * dpr);
  const h = Math.round(window.innerHeight * dpr);
  if (w === W && h === H) return;
  W = stage.width = w;
  H = stage.height = h;
  mask.width = W;
  mask.height = H;
  maskCtx = mask.getContext("2d");
  tmp.width = W;
  tmp.height = H;
  tmpCtx = tmp.getContext("2d");
  reset();
}

window.addEventListener("resize", resize);
window.addEventListener("orientationchange", () => setTimeout(resize, 250));

// ---------- status ----------
function setStatus(text, kind) {
  if (kind === statusKind && statusEl.textContent === text) return;
  statusKind = kind || "";
  statusEl.textContent = text;
}

// ---------- picture ----------
function loadSticker(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      sticker = img;
      stickerW = Math.round(W * 0.38);
      stickerH = Math.round(stickerW * (img.naturalHeight / img.naturalWidth));
      resolve(img);
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function reset() {
  maskCtx.clearRect(0, 0, W, H);
  anchor = null;
  lastPoint = null;
  drawingNow = false;
  strokeDirty = false;
  completing = false;
}

// ---------- drawing ----------
function brushRadius() {
  return Math.max(10, Math.round(Math.min(W, H) * 0.024));
}

function stamp(x, y) {
  if (!sticker) return;
  if (!anchor) {
    anchor = { x: Math.round(x - stickerW / 2), y: Math.round(y - stickerH / 2) };
  }
  const r = brushRadius();
  maskCtx.strokeStyle = "#fff";
  maskCtx.fillStyle = "#fff";
  maskCtx.lineWidth = r * 2;
  maskCtx.lineCap = "round";
  maskCtx.lineJoin = "round";
  if (lastPoint) {
    maskCtx.beginPath();
    maskCtx.moveTo(lastPoint.x, lastPoint.y);
    maskCtx.lineTo(x, y);
    maskCtx.stroke();
  }
  maskCtx.beginPath();
  maskCtx.arc(x, y, r, 0, Math.PI * 2);
  maskCtx.fill();
  lastPoint = { x, y };
  strokeDirty = true;
}

function endStroke() {
  lastPoint = null;
  if (strokeDirty && anchor && !completing) completeReveal();
}

// لما يسيب صباعه، الصورة تكمل لوحدها زي آخر لقطة في الفيديو
function completeReveal() {
  completing = true;
  const start = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - start) / 280);
    maskCtx.globalAlpha = p;
    maskCtx.fillStyle = "#fff";
    maskCtx.fillRect(0, 0, W, H);
    maskCtx.globalAlpha = 1;
    if (p < 1) {
      requestAnimationFrame(step);
    } else {
      completing = false;
      strokeDirty = false;
    }
  };
  requestAnimationFrame(step);
}

function paintPicture() {
  if (!sticker || !anchor) return;
  tmpCtx.clearRect(0, 0, W, H);
  tmpCtx.globalCompositeOperation = "source-over";
  tmpCtx.drawImage(sticker, anchor.x, anchor.y, stickerW, stickerH);
  tmpCtx.globalCompositeOperation = "destination-in";
  tmpCtx.drawImage(mask, 0, 0);
  tmpCtx.globalCompositeOperation = "source-over";
  ctx.drawImage(tmp, 0, 0);
}

// ---------- background ----------
function coverRect(sw, sh) {
  const scale = Math.max(W / sw, H / sh);
  const dw = sw * scale;
  const dh = sh * scale;
  return { x: (W - dw) / 2, y: (H - dh) / 2, w: dw, h: dh };
}

function drawBackground() {
  if (DEMO) {
    if (!demoImg) return false;
    const r = coverRect(demoImg.naturalWidth, demoImg.naturalHeight);
    ctx.drawImage(demoImg, r.x, r.y, r.w, r.h);
    return true;
  }
  if (video.readyState < 2 || !video.videoWidth) return false;
  const r = coverRect(video.videoWidth, video.videoHeight);
  if (facing === "user") {
    ctx.save();
    ctx.translate(W, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(video, r.x, r.y, r.w, r.h);
    ctx.restore();
  } else {
    ctx.drawImage(video, r.x, r.y, r.w, r.h);
  }
  return true;
}

function toCanvasPoint(nx, ny) {
  const sw = DEMO ? demoImg.naturalWidth : video.videoWidth;
  const sh = DEMO ? demoImg.naturalHeight : video.videoHeight;
  const r = coverRect(sw, sh);
  let x = r.x + nx * r.w;
  if (!DEMO && facing === "user") x = W - x;
  return { x, y: r.y + ny * r.h };
}

// ---------- hand tracking ----------
async function loadModel() {
  if (landmarker) return landmarker;
  setStatus("بحمّل موديل الإيد…", "loading");
  const fileset = await FilesetResolver.forVisionTasks("./vendor");
  const make = (delegate) =>
    HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: "./vendor/hand_landmarker.task", delegate },
      runningMode: "VIDEO",
      numHands: 1,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    });
  try {
    landmarker = await make("GPU");
  } catch (err) {
    landmarker = await make("CPU");
  }
  setStatus("بيدور على إيدك…", "search");
  return landmarker;
}

function handleHand(result, now) {
  const lm = result && result.landmarks && result.landmarks[0];
  if (!lm) {
    if (drawingNow) endStroke();
    drawingNow = false;
    if (now - handSeenAt > 700) setStatus("بيدور على إيدك…", "search");
    return;
  }
  handSeenAt = now;
  const tip = lm[8];
  const thumb = lm[4];
  const pinch = Math.hypot(tip.x - thumb.x, tip.y - thumb.y);
  const p = toCanvasPoint(tip.x, tip.y);
  const drawing = pinch < 0.07;

  if (drawing) {
    stamp(p.x, p.y);
    drawingNow = true;
    setStatus("بترسم ✍️", "draw");
  } else {
    if (drawingNow) endStroke();
    drawingNow = false;
    setStatus("الإيد باينة — اقرص ترسم", "hand");
  }
}

function drawCursor() {
  if (!drawingNow || !lastPoint) return;
  ctx.beginPath();
  ctx.arc(lastPoint.x, lastPoint.y, brushRadius() * 0.9, 0, Math.PI * 2);
  ctx.strokeStyle = "rgba(198,255,46,0.9)";
  ctx.lineWidth = Math.max(2, W * 0.004);
  ctx.stroke();
}

function loop() {
  if (!running) return;
  requestAnimationFrame(loop);
  const ok = drawBackground();
  if (!ok) return;

  const now = performance.now();
  if (!DEMO && landmarker && video.currentTime !== lastVideoTime && now - lastDetect > 45) {
    lastDetect = now;
    lastVideoTime = video.currentTime;
    try {
      handleHand(landmarker.detectForVideo(video, now), now);
    } catch (err) {
      // one bad frame should not kill the loop
    }
  }

  paintPicture();
  drawCursor();
}

// ---------- camera ----------
async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    setStatus("المتصفح مش بيسمح بالكاميرا هنا", "error");
    return;
  }
  if (stream) stream.getTracks().forEach((t) => t.stop());
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      facingMode: { ideal: facing },
      width: { ideal: 1280 },
      height: { ideal: 720 },
    },
  });
  video.srcObject = stream;
  await video.play().catch(() => {});
  running = true;
  setStatus("بيدور على إيدك…", "search");
  toolsRow.hidden = false;
  startBtn.hidden = true;
  hintEl.classList.add("show");
  setTimeout(() => hintEl.classList.remove("show"), 6000);
  loop();
  loadModel().catch(() => setStatus("التتبع مش شغال — اسحب بإصبعك على الشاشة", "error"));
}

// ---------- touch fallback ----------
function pointerPos(e) {
  const r = stage.getBoundingClientRect();
  return {
    x: (e.clientX - r.left) * (W / r.width),
    y: (e.clientY - r.top) * (H / r.height),
  };
}

let pointerActive = false;
stage.addEventListener("pointerdown", (e) => {
  if (!sticker) return;
  pointerActive = true;
  try { stage.setPointerCapture(e.pointerId); } catch (err) {}
  const p = pointerPos(e);
  stamp(p.x, p.y);
  e.preventDefault();
});
stage.addEventListener("pointermove", (e) => {
  if (!pointerActive) return;
  const p = pointerPos(e);
  stamp(p.x, p.y);
  e.preventDefault();
});
["pointerup", "pointercancel", "pointerleave"].forEach((ev) =>
  stage.addEventListener(ev, () => {
    pointerActive = false;
    endStroke();
  })
);

// ---------- ui ----------
picker.addEventListener("click", async (e) => {
  const btn = e.target.closest(".pic");
  if (!btn) return;
  [...picker.children].forEach((b) => b.classList.remove("selected"));
  btn.classList.add("selected");
  await loadSticker(btn.dataset.src);
  reset();
});

clearBtn.addEventListener("click", reset);

saveBtn.addEventListener("click", () => {
  stage.toBlob((blob) => {
    if (!blob) return;
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "ersem-" + Date.now() + ".png";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }, "image/png");
});

flipBtn.addEventListener("click", async () => {
  facing = facing === "environment" ? "user" : "environment";
  reset();
  try {
    await startCamera();
  } catch (err) {
    setStatus("مش لاقي الكاميرا التانية", "error");
  }
});

startBtn.addEventListener("click", () => {
  startCamera().catch((err) => {
    const name = err && err.name;
    if (name === "NotAllowedError") setStatus("لازم تسمح بالكاميرا من إعدادات المتصفح", "error");
    else if (name === "NotFoundError") setStatus("مفيش كاميرا متاحة", "error");
    else setStatus("الكاميرا مش راضية تفتح — جرّب تحدّث الصفحة", "error");
  });
});

helpBtn.addEventListener("click", () => (sheet.hidden = false));
closeSheet.addEventListener("click", () => (sheet.hidden = true));

// ---------- boot ----------
async function boot() {
  resize();
  await loadSticker("assets/truck.png");
  if (DEMO) {
    demoImg = await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = "assets/demo-bg.jpg";
    });
    running = true;
    toolsRow.hidden = false;
    startBtn.hidden = true;
    setStatus("وضع التجربة — اسحب بإصبعك", "demo");
    loop();
    if (CHECK) {
      loadModel()
        .then(() => setStatus("الموديل جاهز", "ok"))
        .catch((err) => setStatus("الموديل فشل: " + ((err && err.message) || err), "error"));
    }
  } else {
    setStatus("جاهز", "ready");
  }
}

boot();
