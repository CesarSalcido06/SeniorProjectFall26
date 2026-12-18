// Capture app: take photos on the phone, send them through Firebase, watch the 3D model get made.
//
// How it talks to the backend (it never calls the backend directly):
//   1. Sign in anonymously, so the security rules know who uploaded what.
//   2. Upload the photos to Storage. Quick model: uploads/{jobId}/front.jpg (+ left.jpg, back.jpg, right.jpg).
//      Accurate scan: uploads/{jobId}/scan_0001.jpg, scan_0002.jpg ...
//   3. Create the Firestore document jobs/{jobId} with status "uploaded" (fields below, checked by firestore.rules).
//   4. The backend (backend/app/firebase_sync.py) notices it, runs the job, and keeps updating that
//      document (status, progress, files). We just listen to it with onSnapshot.
//   5. When it's done, the files are in Storage at jobs/{jobId}/model.glb etc.
// The document fields are listed at the top of backend/app/firebase_sync.py.

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.19.0/firebase-app.js";
import {
  connectAuthEmulator, getAuth, onAuthStateChanged, signInAnonymously,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-auth.js";
import {
  collection, connectFirestoreEmulator, deleteDoc, doc, getFirestore, onSnapshot, query, serverTimestamp, setDoc, where,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-firestore.js";
import {
  connectStorageEmulator, getDownloadURL, getStorage, ref, uploadBytes,
} from "https://www.gstatic.com/firebasejs/12.19.0/firebase-storage.js";
import { emulatorHost, emulatorPorts, firebaseConfig, useEmulators } from "./firebase-config.js";

window.appStarted = true; // the check at the bottom of index.html looks for this

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + " MB" : Math.ceil(n / 1024) + " KB");
const say = (box, text, cls = "") => { $(box).textContent = text; $(box).className = `msg ${cls}`; };

// Anything that breaks shows up on the page, so a classmate can tell us what went wrong
function problem(text) {
  $("problem").hidden = false;
  $("problem").textContent = text;
}
window.addEventListener("error", (e) => problem(`Something went wrong: ${e.message}`));
window.addEventListener("unhandledrejection", (e) => problem(`Something went wrong: ${e.reason?.code || e.reason?.message || e.reason}`));

// A phone can hold on to an old copy of the page next to this code (it happened on Dec 17, 2026). Say so plainly.
const missingParts = ["slot-front", "slot-left", "slot-back", "slot-right", "photo-front-camera", "scan-form", "jobs"].filter((id) => !$(id));
if (missingParts.length) problem("This page is out of date. Reload it (pull down, or tap ⟳).");

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const storage = getStorage(app);
if (useEmulators) {
  connectAuthEmulator(auth, `http://${emulatorHost}:${emulatorPorts.auth}`, { disableWarnings: true });
  connectFirestoreEmulator(db, emulatorHost, emulatorPorts.firestore);
  connectStorageEmulator(storage, emulatorHost, emulatorPorts.storage);
}
$("mode").textContent = useEmulators ? `Local emulators on ${emulatorHost} (nothing leaves this network)` : "Connecting…";

// --- Sign in ---------------------------------------------------------------------------------------
// Anonymous sign-in gives this browser a stable user id (kept across reloads), with no account to make.
// On the real project, Anonymous sign-in must be turned on in the console (see firebase/README.md).
let user = null;
onAuthStateChanged(auth, (u) => {
  user = u;
  if (!u) return;
  if (!useEmulators) $("mode").textContent = "Connected. Models are made on the team's PC, so it has to be on.";
  showQuick();
  showScan();
  watchMyJobs(u.uid);
});
signInAnonymously(auth).catch((err) => {
  problem(`Couldn't connect (${err.code}). ${useEmulators ? "Are the emulators running?" : "Check your connection and reload."}`);
});

// --- Photos ------------------------------------------------------------------------------------------
// Phone photos can be 50 to 200 megapixels. Shown or sent as they are, they run the phone out of memory,
// so each one is shrunk as soon as it's picked and the original is let go.
const QUICK_SIDE = 2048; // the backend shrinks quick-model photos to this anyway
const SCAN_SIDE = 3200; // backend SCAN_MAX_SIDE: scans measure from the pixels, so they keep more
const MAX_UPLOAD = 15 * 1024 * 1024; // same limit as storage.rules

async function photoSize(file) {
  // An <img> reports the size (already turned upright) without the page keeping the pixels
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await new Promise((done, fail) => { img.onload = done; img.onerror = fail; });
    return [img.naturalWidth, img.naturalHeight];
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function shrink(file, maxSide) {
  let bitmap = null;
  try {
    const [w, h] = await photoSize(file);
    if (Math.max(w, h) <= maxSide && file.type === "image/jpeg") return file; // already small enough
    // Decode straight to the size we want. Browsers that support it never hold the full-size picture.
    const ratio = Math.min(1, maxSide / Math.max(w, h));
    const width = Math.round(w * ratio), height = Math.round(h * ratio);
    bitmap = await createImageBitmap(file, { resizeWidth: width, resizeHeight: height, resizeQuality: "high" });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawImage(bitmap, 0, 0, width, height);
    const blob = await new Promise((done) => canvas.toBlob(done, "image/jpeg", 0.92));
    canvas.width = canvas.height = 0; // frees the canvas memory right away on phones
    if (blob) return blob;
  } catch (err) {
    console.warn("Couldn't shrink the photo here; sending it as it is", err);
  } finally {
    bitmap?.close();
  }
  if (file.size >= MAX_UPLOAD) {
    throw new Error("This photo is too big to send, and this browser couldn't shrink it. Try the camera's normal photo size, or another browser.");
  }
  return file;
}

async function uploadPhoto(path, blob) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await uploadBytes(ref(storage, path), blob, { contentType: "image/jpeg" });
      return;
    } catch (err) {
      if (attempt === 3) throw err;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

// --- Quick model -------------------------------------------------------------------------------------
const VIEWS = ["front", "left", "back", "right"];
const quick = {}; // view -> shrunk photo
let quickBusy = false;

const previews = {}; // view -> object URL of its small preview

function showQuick() {
  const picked = document.querySelector('input[name="category"]:checked');
  const missing = VIEWS.filter((v) => !quick[v]);
  $("submit").disabled = quickBusy || !user || missing.length > 0 || !picked;
  $("submit").textContent = missing.length ? `Make the 3D model (${4 - missing.length} of 4 photos)` : "Make the 3D model";
  for (const view of VIEWS) {
    if (previews[view] && !quick[view]) {
      URL.revokeObjectURL(previews[view]);
      delete previews[view];
    }
    if (quick[view] && !previews[view]) previews[view] = URL.createObjectURL(quick[view]);
    $(`slot-${view}`).classList.toggle("done", Boolean(quick[view]));
    $(`slot-${view}`).querySelector(".slot-photo").style.backgroundImage = previews[view] ? `url(${previews[view]})` : "";
  }
}

async function pickQuick(view, input) {
  const file = input.files[0];
  input.value = "";
  if (!file) return;
  say("msg", "Getting the photo ready…");
  try {
    quick[view] = await shrink(file, QUICK_SIDE);
    say("msg", "");
  } catch (err) {
    say("msg", err.message, "bad");
  }
  showQuick();
}
for (const view of VIEWS) {
  $(`photo-${view}`).addEventListener("change", (e) => pickQuick(view, e.target));
  $(`photo-${view}-camera`).addEventListener("change", (e) => pickQuick(view, e.target));
}
for (const radio of document.querySelectorAll('input[name="category"]')) radio.addEventListener("change", showQuick);

$("form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const category = document.querySelector('input[name="category"]:checked')?.value;
  const missing = VIEWS.filter((v) => !quick[v]);
  if (missing.length) return say("msg", `Still needed: ${missing.join(", ")}.`, "bad");
  if (!category) return say("msg", "Pick what it is first.", "bad");
  quickBusy = true;
  showQuick();
  try {
    const jobRef = doc(collection(db, "jobs")); // a fresh job id before anything is written
    const views = VIEWS.filter((v) => quick[v]);
    // Photos first: the backend starts as soon as the document exists, so they must already be there
    for (const [i, view] of views.entries()) {
      say("msg", `Uploading photo ${i + 1} of ${views.length}…`);
      await uploadPhoto(`uploads/${jobRef.id}/${view}.jpg`, quick[view]);
    }
    // Every field here is checked by firestore.rules; adding a field means adding it there too
    await setDoc(jobRef, {
      status: "uploaded",
      owner: user.uid,
      category,
      force: $("force").checked,
      views,
      originalName: "photo.jpg",
      createdAt: serverTimestamp(),
      source: "capture-app",
    });
    for (const view of VIEWS) delete quick[view];
    $("form").reset();
    say("msg", "Sent! Follow it under Your jobs.", "good");
  } catch (err) {
    console.error(err);
    say("msg", `Upload failed: ${err.code || err.message}. Your photos are still here, so you can try again.`, "bad");
  } finally {
    quickBusy = false;
    showQuick();
  }
});

// --- Accurate scan -----------------------------------------------------------------------------------
// Same idea with many photos, and one document with mode "scan" and the options. The limits match
// firestore.rules and the backend's SCAN_* settings.
const SCAN_MIN = 8, SCAN_MAX = 120, UPLOADS_AT_ONCE = 3;
let scanPhotos = []; // shrunk photos
let scanBusy = false;
let scanPreparing = 0;

function showScan() {
  const n = scanPhotos.length;
  const need = n < SCAN_MIN ? ` (at least ${SCAN_MIN}, 30 or more is best)` : n < 20 ? " (30 or more is best)" : "";
  const preparing = scanPreparing ? `, getting ${scanPreparing} more ready` : "";
  $("scan-count").textContent = `${n} photo${n === 1 ? "" : "s"}${preparing}${need}`;
  $("scan-clear").hidden = !n || scanBusy;
  $("scan-submit").disabled = scanBusy || scanPreparing > 0 || !user || n < SCAN_MIN || n > SCAN_MAX;
  if (n > SCAN_MAX) say("scan-msg", `A scan can use at most ${SCAN_MAX} photos.`, "bad");
}

async function addScanPhotos(input) {
  const files = [...input.files];
  input.value = "";
  scanPreparing += files.length;
  showScan();
  // One at a time, so only one full-size photo is ever being read
  for (const file of files) {
    try {
      scanPhotos.push(await shrink(file, SCAN_SIDE));
    } catch (err) {
      say("scan-msg", err.message, "bad");
    }
    scanPreparing -= 1;
    showScan();
  }
}
$("scan-library").addEventListener("change", (e) => addScanPhotos(e.target));
$("scan-camera").addEventListener("change", (e) => addScanPhotos(e.target));
$("scan-clear").addEventListener("click", () => { scanPhotos = []; say("scan-msg", ""); showScan(); });

$("scan-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const photos = [...scanPhotos];
  const longest = parseFloat($("scan-longest").value);
  scanBusy = true;
  showScan();
  try {
    const jobRef = doc(collection(db, "jobs"));
    let next = 0, sent = 0;
    const sendSome = async () => {
      while (next < photos.length) {
        const i = next++;
        await uploadPhoto(`uploads/${jobRef.id}/scan_${String(i + 1).padStart(4, "0")}.jpg`, photos[i]);
        sent += 1;
        say("scan-msg", `Uploading photos: ${sent} of ${photos.length}. Keep this page open.`);
      }
    };
    say("scan-msg", `Uploading ${photos.length} photos. Keep this page open.`);
    await Promise.all(Array.from({ length: UPLOADS_AT_ONCE }, sendSome));
    await setDoc(jobRef, {
      status: "uploaded",
      owner: user.uid,
      mode: "scan",
      photoCount: photos.length,
      scan: { longest_mm: longest > 0 ? longest : null, check_mm: null, ai_depth: true, ai_fill: true, rig: $("scan-rig").checked },
      originalName: "scan",
      createdAt: serverTimestamp(),
      source: "capture-app",
    });
    scanPhotos = [];
    $("scan-form").reset();
    say("scan-msg", "Sent! You can close this page. Your scan is under Your jobs.", "good");
  } catch (err) {
    console.error(err);
    say("scan-msg", `Upload failed: ${err.code || err.message}. Your photos are still here, so you can try again.`, "bad");
  } finally {
    scanBusy = false;
    showScan();
  }
});

// --- Job list ----------------------------------------------------------------------------------------
// Only this browser's jobs. (Sorting here instead of in the query means Firestore needs no extra index.)
let unsubscribe = null;
function watchMyJobs(uid) {
  if (unsubscribe) unsubscribe();
  const mine = query(collection(db, "jobs"), where("owner", "==", uid));
  unsubscribe = onSnapshot(mine, (snap) => {
    const jobs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    jobs.sort((a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now()));
    render(jobs.slice(0, 20));
  }, (err) => problem(`Can't load your jobs: ${err.code}`));
}

const WAITING = {
  uploaded: "Waiting for the team's PC to pick it up (it has to be on)",
  uploading: "Getting the photos",
  queued: "Waiting its turn", classifying: "Working out what it is", generating: "Making the 3D model",
  rigging: "Adding a skeleton", downloading: "Saving files",
};
const KIND = { prop: "object", character: "character", creature: "animal", auto: "object" };
const urlCache = new Map(); // Storage path -> download URL

async function fileUrl(path) {
  if (!urlCache.has(path)) urlCache.set(path, getDownloadURL(ref(storage, path)));
  return urlCache.get(path);
}

function render(jobs) {
  const box = $("jobs");
  if (!jobs.length) {
    box.innerHTML = '<div class="muted">No jobs yet.</div>';
    return;
  }
  if (box.firstElementChild?.classList.contains("muted")) box.innerHTML = "";
  const ids = new Set(jobs.map((j) => `job-${j.id}`));
  for (const el of [...box.children]) if (!ids.has(el.id)) el.remove();

  for (const j of [...jobs].reverse()) {
    // Re-render only changed jobs, so an open 3D view doesn't reload on every progress tick
    const key = `${j.status}|${j.progress}|${j.stage}|${j.rigStatus}|${j.error}`;
    let el = $(`job-${j.id}`);
    if (el && el.dataset.key === key) continue;
    const fresh = document.createElement("div");
    fresh.className = "job";
    fresh.id = `job-${j.id}`;
    fresh.dataset.key = key;
    fresh.innerHTML = jobHtml(j);
    if (el) el.replaceWith(fresh); else box.prepend(fresh);
    if (j.status === "done") fillFiles(fresh, j);
  }
}

function rigText(status) {
  if (!status || status === "skipped") return "";
  if (status === "rigged") return " · has a skeleton";
  return ` · skeleton failed (${esc(status.replace(/^failed: /, ""))})`;
}

function jobHtml(j) {
  const scan = j.mode === "scan";
  const what = scan ? "Accurate scan" : `Quick model, ${KIND[j.category || j.requestedCategory] || "object"}`;
  const count = scan ? ` · ${j.photoCount} photos` : (j.views || []).length > 1 ? ` · ${j.views.length} photos` : "";
  const waiting = scan && j.status === "generating" && j.stage ? esc(j.stage) : WAITING[j.status];
  const state = waiting ? `<div class="muted">${waiting}…</div>` : "";
  const err = j.error ? `<div class="bad">${esc(j.error)}</div>` : "";
  const finished = ["done", "failed", "rejected"].includes(j.status);
  return `
    <div><strong>${esc(what)}</strong>${count}${rigText(j.rigStatus)}</div>
    <div class="muted">${esc(j.status)}</div>
    ${finished ? "" : `<div class="bar"><div style="width:${j.progress || 0}%"></div></div>`}
    ${state}${err}${scan ? scanResult(j.scan?.report) : ""}
    <div class="files"></div>
    <div class="viewer"></div>
    ${finished ? `<button type="button" class="ghost small" data-delete="${j.id}">Remove</button>` : ""}`;
}

function scanResult(report) {
  if (!report) return "";
  const how = report.mode === "estimate"
    ? `<b>AI estimate, not measured.</b> ${esc(report.estimate_reason)}`
    : `Measured from the photos: ${Math.round(report.surface_pct?.measured ?? 0)}% of the surface.`;
  const size = report.size_mm ? ` Size: ${report.size_mm.map((n) => Number(n).toFixed(1)).join(" × ")} mm.` : "";
  const warnings = (report.warnings || []).map((w) => `<div class="muted">${esc(w)}</div>`).join("");
  return `<div>${how}${size}</div>${warnings}`;
}

async function fillFiles(el, j) {
  const files = (j.files || []).filter((f) => f.path && f.kind !== "photo");
  const links = await Promise.all(files.map(async (f) => `<a href="${await fileUrl(f.path)}" target="_blank" rel="noopener">${esc(f.name)} (${kb(f.size)})</a>`));
  el.querySelector(".files").innerHTML = links.join("");
  const glb = files.find((f) => f.name === "rigged.glb") || files.find((f) => f.name === "model.glb");
  if (glb) {
    el.querySelector(".viewer").innerHTML = `<button type="button" class="small" data-view="${esc(glb.path)}">View in 3D</button>`;
  }
}

// One 3D view at a time: each one holds the whole model in the phone's graphics memory
let viewerLoaded = null;
async function openViewer(button) {
  if (!viewerLoaded) {
    viewerLoaded = new Promise((done, fail) => {
      const script = document.createElement("script");
      script.type = "module";
      script.src = "https://unpkg.com/@google/model-viewer@3.5.0/dist/model-viewer.min.js";
      script.onload = done;
      script.onerror = () => { viewerLoaded = null; fail(new Error("Couldn't load the 3D viewer")); };
      document.head.append(script);
    });
  }
  for (const open of document.querySelectorAll("model-viewer")) {
    const holder = open.parentElement;
    holder.innerHTML = `<button type="button" class="small" data-view="${esc(open.dataset.path)}">View in 3D</button>`;
  }
  const holder = button.parentElement;
  holder.textContent = "Loading the 3D view…";
  try {
    await viewerLoaded;
    const path = button.dataset.view;
    holder.innerHTML = `<model-viewer src="${await fileUrl(path)}" data-path="${esc(path)}" camera-controls auto-rotate shadow-intensity="1" alt="Generated model"></model-viewer>`;
  } catch (err) {
    holder.innerHTML = `<span class="bad">${esc(err.message)}</span>`;
  }
}

$("jobs").addEventListener("click", async (e) => {
  const target = e.target.closest("button");
  if (!target) return;
  if (target.dataset.view) return openViewer(target);
  if (target.dataset.delete) {
    // Firestore rules let you remove your own finished jobs; the backend keeps its own copy
    await deleteDoc(doc(db, "jobs", target.dataset.delete)).catch((err) => problem(`Couldn't remove: ${err.code}`));
  }
});
