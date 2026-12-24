const DB_NAME = "offline-video-library";
const STORE = "videos";
let db;
let currentObjectURL = null;
let deferredInstallPrompt = null;

const picker = document.querySelector("#videoPicker");
const linkForm = document.querySelector("#linkForm");
const videoUrlInput = document.querySelector("#videoUrl");
const addLinkBtn = document.querySelector("#addLinkBtn");
const grid = document.querySelector("#videoGrid");
const emptyState = document.querySelector("#emptyState");
const countLabel = document.querySelector("#countLabel");
const searchInput = document.querySelector("#searchInput");
const dialog = document.querySelector("#playerDialog");
const player = document.querySelector("#videoPlayer");
const toast = document.querySelector("#toast");

function notify(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(notify.timer);
  notify.timer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function openDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE)) {
        database.createObjectStore(STORE, { keyPath: "id" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function store(mode = "readonly") {
  return db.transaction(STORE, mode).objectStore(STORE);
}
function getAll() {
  return new Promise((resolve, reject) => {
    const req = store().getAll();
    req.onsuccess = () => resolve(req.result.sort((a,b) => b.addedAt-a.addedAt));
    req.onerror = () => reject(req.error);
  });
}
function put(item) {
  return new Promise((resolve, reject) => {
    const req = store("readwrite").put(item);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
function remove(id) {
  return new Promise((resolve, reject) => {
    const req = store("readwrite").delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}
function formatBytes(bytes) {
  if (!bytes) return "Video";
  const units = ["B","KB","MB","GB"];
  const i = Math.min(Math.floor(Math.log(bytes)/Math.log(1024)),3);
  return `${(bytes/1024**i).toFixed(i ? 1 : 0)} ${units[i]}`;
}
function safeText(value) {
  return String(value).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
}

async function render() {
  const all = await getAll();
  const term = searchInput.value.trim().toLowerCase();
  const shown = all.filter(v => v.name.toLowerCase().includes(term));
  countLabel.textContent = `${all.length} ${all.length === 1 ? "video" : "videos"} saved`;
  emptyState.hidden = all.length > 0;
  grid.innerHTML = shown.map(v => `
    <article class="card">
      <div class="thumb" role="button" tabindex="0" data-play="${v.id}" aria-label="Play ${safeText(v.name)}">▶</div>
      <div class="card-body">
        <p class="card-title">${safeText(v.name)}</p>
        <div class="card-meta">${formatBytes(v.size)} · Saved on this device</div>
        <div class="card-actions">
          <button data-play="${v.id}">▶ Play</button>
          <button class="delete" data-delete="${v.id}">Delete</button>
        </div>
      </div>
    </article>`).join("");
  grid.querySelectorAll("[data-play]").forEach(el => {
    el.addEventListener("click", () => playVideo(el.dataset.play));
    el.addEventListener("keydown", e => { if(e.key==="Enter" || e.key===" ") playVideo(el.dataset.play); });
  });
  grid.querySelectorAll("[data-delete]").forEach(el => el.addEventListener("click", () => deleteVideo(el.dataset.delete)));
}

async function playVideo(id) {
  const video = (await getAll()).find(v => v.id === id);
  if (!video) return;
  if (currentObjectURL) URL.revokeObjectURL(currentObjectURL);
  currentObjectURL = URL.createObjectURL(video.blob);
  player.src = currentObjectURL;
  document.querySelector("#playerTitle").textContent = video.name;
  dialog.showModal();
  player.play().catch(() => {});
}

async function deleteVideo(id) {
  if (!confirm("Delete this video from your library?")) return;
  await remove(id);
  await render();
  notify("Video deleted from this device.");
}

picker.addEventListener("change", async () => {
  const files = [...picker.files];
  if (!files.length) return;
  let added = 0;
  for (const file of files) {
    if (!file.type.startsWith("video/") && !/\.(mp4|mov|m4v|webm)$/i.test(file.name)) continue;
    try {
      await put({ id: crypto.randomUUID(), name: file.name.replace(/\.[^.]+$/, ""), size: file.size, type: file.type || "video/mp4", addedAt: Date.now(), blob: file });
      added++;
    } catch (error) {
      notify("Could not save this file. Check available device storage.");
      break;
    }
  }
  picker.value = "";
  await render();
  if (added) notify(`${added} video${added === 1 ? "" : "s"} added for offline playback.`);
});
searchInput.addEventListener("input", render);

function isYouTubeUrl(url) {
  return /(^|\.)((youtube\.com)|(youtu\.be))$/i.test(url.hostname);
}

linkForm.addEventListener("submit", async event => {
  event.preventDefault();
  const rawUrl = videoUrlInput.value.trim();
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    notify("Enter a valid video link.");
    return;
  }
  if (!["http:", "https:"].includes(url.protocol)) {
    notify("Only http and https video links are supported.");
    return;
  }
  if (isYouTubeUrl(url)) {
    notify("YouTube links can't be saved here. Use YouTube's official offline feature where available.");
    return;
  }

  addLinkBtn.disabled = true;
  addLinkBtn.textContent = "Adding…";
  try {
    const response = await fetch(url.href, { mode: "cors", credentials: "omit" });
    if (!response.ok) throw new Error("The video host did not provide the file.");
    const blob = await response.blob();
    const type = (response.headers.get("content-type") || blob.type || "").split(";")[0].toLowerCase();
    const looksLikeVideo = type.startsWith("video/") || /\.(mp4|mov|m4v|webm|ogv)$/i.test(url.pathname);
    if (!looksLikeVideo) throw new Error("That link doesn't appear to point to a video file.");
    if (!blob.size) throw new Error("The video file is empty.");

    const fallbackName = decodeURIComponent(url.pathname.split("/").filter(Boolean).pop() || "video")
      .replace(/\.(mp4|mov|m4v|webm|ogv)$/i, "");
    await put({
      id: crypto.randomUUID(),
      name: fallbackName || "Saved video",
      size: blob.size,
      type: type.startsWith("video/") ? type : "video/mp4",
      addedAt: Date.now(),
      blob
    });
    videoUrlInput.value = "";
    await render();
    notify("Video saved on this device for offline playback.");
  } catch (error) {
    notify(error.message || "Couldn't fetch that video. The host may block browser access (CORS).");
  } finally {
    addLinkBtn.disabled = false;
    addLinkBtn.textContent = "Add link";
  }
});

document.querySelector("#closePlayer").addEventListener("click", () => dialog.close());
dialog.addEventListener("close", () => {
  player.pause();
  player.removeAttribute("src");
  player.load();
  if (currentObjectURL) URL.revokeObjectURL(currentObjectURL);
  currentObjectURL = null;
});

window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  deferredInstallPrompt = event;
  document.querySelector("#installBtn").hidden = false;
});
document.querySelector("#installBtn").addEventListener("click", async () => {
  if (!deferredInstallPrompt) return;
  deferredInstallPrompt.prompt();
  await deferredInstallPrompt.userChoice;
  deferredInstallPrompt = null;
});

(async function start() {
  try {
    db = await openDB();
    await render();
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      navigator.serviceWorker.register("./sw.js").catch(() => {});
    }
  } catch (error) {
    notify("Your browser couldn't open local video storage.");
  }
})();
