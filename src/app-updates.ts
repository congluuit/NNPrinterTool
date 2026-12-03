import { getVersion } from "@tauri-apps/api/app";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Language } from "./messages";

const messages = {
  vi: {
    title: "Cài đặt", close: "Đóng", updates: "Cập nhật ứng dụng", current: "Phiên bản",
    auto: "Tự kiểm tra cập nhật", interval: "Khi mở ứng dụng và mỗi 4 giờ.",
    check: "Kiểm tra ngay", checking: "Đang kiểm tra…", currentVersion: "Bạn đang dùng phiên bản mới nhất.",
    unavailable: "Bản cài này chưa có kênh cập nhật.", checkFailed: "Không kiểm tra được bản cập nhật.",
    available: "Có bản cập nhật", install: "Cập nhật và khởi động lại",
    installing: "Đang cài bản cập nhật…", failed: "Không cài được bản cập nhật. Bạn có thể thử lại.",
  },
  en: {
    title: "Settings", close: "Close", updates: "App updates", current: "Version",
    auto: "Automatically check for updates", interval: "On launch and every 4 hours.",
    check: "Check now", checking: "Checking…", currentVersion: "You’re on the latest version.",
    unavailable: "This build has no update channel.", checkFailed: "Couldn’t check for updates.",
    available: "Update available", install: "Update and restart",
    installing: "Installing update…", failed: "Couldn’t install the update. You can try again.",
  },
};

const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const banner = get("update-banner");
const status = get("update-status");
const button = get<HTMLButtonElement>("update-install");
const dialog = get<HTMLDialogElement>("app-settings");
const openSettings = get<HTMLButtonElement>("settings-open");
const manual = get<HTMLButtonElement>("settings-update-check");
const settingsInstall = get<HTMLButtonElement>("settings-update-install");
const toggle = get<HTMLInputElement>("settings-auto");
const autoKey = "nnprintertool.auto-check-updates";
let language: Language = "vi";
let version: string | null = null;
let currentVersion = "";
let enabled = false;
let checking = false;
let installing = false;
let updateStatus: "currentVersion" | "failed" | "checkFailed" | "" = "";

export function renderUpdate(currentLanguage: Language) {
  language = currentLanguage;
  const copy = messages[language];
  openSettings.textContent = get("settings-title").textContent = copy.title;
  get("settings-close").textContent = copy.close;
  get("settings-update-title").textContent = copy.updates;
  get("settings-version").textContent = currentVersion ? `${copy.current} ${currentVersion}` : "";
  get("settings-auto-label").textContent = copy.auto;
  get("settings-auto-hint").textContent = copy.interval;
  toggle.checked = localStorage.getItem(autoKey) !== "false";
  toggle.disabled = !isTauri();
  banner.hidden = !version;
  const available = version ? `${copy.available} ${version}` : "";
  status.textContent = updateStatus === "failed" ? copy.failed : available;
  get("settings-update-status").textContent = installing ? copy.installing : checking ? copy.checking
    : updateStatus ? copy[updateStatus] : available || (enabled ? "" : copy.unavailable);
  manual.textContent = copy.check;
  manual.disabled = !enabled || checking || installing;
  settingsInstall.hidden = !version;
  for (const install of [button, settingsInstall]) {
    install.textContent = installing ? copy.installing : copy.install;
    install.disabled = installing || checking;
  }
}

async function check(userInitiated = false) {
  if (!enabled || checking || installing || (!userInitiated && !toggle.checked)) return;
  checking = true;
  updateStatus = "";
  renderUpdate(language);
  try {
    version = await invoke<string | null>("check_for_update");
    if (userInitiated && !version) updateStatus = "currentVersion";
  } catch {
    if (userInitiated) updateStatus = "checkFailed";
  } finally {
    checking = false;
    renderUpdate(language);
  }
}

async function installUpdate() {
  if (!version || installing || checking) return;
  installing = true;
  updateStatus = "";
  renderUpdate(language);
  try {
    await invoke("install_update");
  } catch {
    updateStatus = "failed";
  } finally {
    installing = false;
    renderUpdate(language);
  }
}

button.addEventListener("click", () => void installUpdate());
settingsInstall.addEventListener("click", () => void installUpdate());
manual.addEventListener("click", () => void check(true));
openSettings.addEventListener("click", () => dialog.showModal());
dialog.addEventListener("close", () => openSettings.focus());
toggle.addEventListener("change", () => {
  localStorage.setItem(autoKey, String(toggle.checked));
  if (toggle.checked) void check();
});

if (isTauri()) {
  void getVersion().then((value) => { currentVersion = value; renderUpdate(language); }).catch(() => {});
  void invoke<boolean>("updater_enabled").then((value) => {
    enabled = value;
    renderUpdate(language);
    return check();
  }).catch(() => {});
  window.setInterval(() => void check(), 4 * 60 * 60 * 1000);
}
