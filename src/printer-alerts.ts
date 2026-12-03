import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Language } from "./messages";

const copy = {
  vi: {
    label: "Thông báo lỗi máy in",
    hint: "Hoạt động khi ứng dụng đang chạy, kể cả lúc thu nhỏ.",
    failed: "Không cập nhật được cài đặt thông báo.",
  },
  en: {
    label: "Printer issue notifications",
    hint: "Works while the app is running, including when minimized.",
    failed: "Couldn’t update the notification setting.",
  },
};

const key = "nnprintertool.printer-alerts";
const panel = document.querySelector<HTMLElement>("#printer-alerts")!;
const toggle = document.querySelector<HTMLInputElement>("#printer-alerts-toggle")!;
const label = document.querySelector<HTMLElement>("#printer-alerts-label")!;
const hint = document.querySelector<HTMLElement>("#printer-alerts-hint")!;
const error = document.querySelector<HTMLElement>("#printer-alerts-error")!;
const desktop = isTauri();

let language: Language = "vi";
let enabled = localStorage.getItem(key) !== "false";
let applied = false;
let failed = false;
let revision = 0;
let pending = Promise.resolve();

export function renderPrinterAlerts(currentLanguage: Language) {
  language = currentLanguage;
  render();
  if (enabled) sync();
}

function render() {
  const text = copy[language];
  panel.hidden = !desktop;
  toggle.checked = enabled;
  label.textContent = text.label;
  hint.textContent = text.hint;
  error.textContent = failed ? text.failed : "";
}

function sync() {
  if (!desktop) return;
  const current = ++revision;
  const settings = { enabled, language };
  failed = false;
  render();
  pending = pending.then(async () => {
    try {
      await invoke("configure_printer_alerts", settings);
      applied = settings.enabled;
      localStorage.setItem(key, String(applied));
    } catch {
      if (revision !== current) return;
      enabled = applied;
      failed = true;
      render();
    }
  });
}

toggle.addEventListener("change", () => {
  enabled = toggle.checked;
  sync();
});
