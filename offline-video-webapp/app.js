const DB_NAME = "offline-video-library";
const STORE = "videos";
let db;
let currentObjectURL = null;
let deferredInstallPrompt = null;

const picker = document.querySelector("#videoPicker");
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
