import type { InstalledPrinter } from "./printer-management";
import { printerConnection } from "./printer-connection";

const recentKey = "nnprintertool.recent-printers";
const pinnedKey = "nnprintertool.pinned-printers";
const virtualKey = "nnprintertool.show-system-printers";
export const printerOrderChanged = "nnprintertool:printer-order-changed";

function readIds(key: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(stored) ? [...new Set(stored.filter((id): id is string => typeof id === "string"))] : [];
  } catch {
    return [];
  }
}

function notifyOrderChanged() {
  window.dispatchEvent(new Event(printerOrderChanged));
}

export function rememberPrinter(id: string) {
  const recent = readIds(recentKey);
  if (recent[0] === id) return;
  localStorage.setItem(recentKey, JSON.stringify([id, ...recent.filter((entry) => entry !== id)].slice(0, 50)));
  notifyOrderChanged();
}

export function retainPrinterPreferences(oldId: string, newId: string) {
  if (oldId === newId) return;
  let changed = false;
  for (const key of [recentKey, pinnedKey]) {
    const ids = readIds(key);
    if (ids.includes(oldId)) {
      const updated = ids.filter((id) => id !== newId).map((id) => id === oldId ? newId : id);
      localStorage.setItem(key, JSON.stringify(updated));
      changed = true;
    }
  }
  if (changed) notifyOrderChanged();
}

export function pinnedPrinterIds() {
  return readIds(pinnedKey);
}

export function togglePrinterPin(printer: InstalledPrinter) {
  if (printer.systemVirtual) return;
  const ids = pinnedPrinterIds();
  const next = ids.includes(printer.id) ? ids.filter((id) => id !== printer.id) : [...ids, printer.id];
  localStorage.setItem(pinnedKey, JSON.stringify(next));
  notifyOrderChanged();
}

export function movePinnedPrinter(id: string, target: string, after: boolean) {
  const ids = pinnedPrinterIds();
  if (id === target || !ids.includes(id) || !ids.includes(target)) return;
  const moved = ids.filter((entry) => entry !== id);
  moved.splice(moved.indexOf(target) + Number(after), 0, id);
  if (moved.every((entry, index) => entry === ids[index])) return;
  localStorage.setItem(pinnedKey, JSON.stringify(moved));
  notifyOrderChanged();
}

export function showSystemPrinters() {
  return localStorage.getItem(virtualKey) === "true";
}

export function setShowSystemPrinters(value: boolean) {
  localStorage.setItem(virtualKey, String(value));
  notifyOrderChanged();
}

function connectionRank(printer: InstalledPrinter) {
  switch (printerConnection(printer)) {
    case "offline": return 3;
    case "unknown": return 2;
    default: return Number(Boolean(printer.network));
  }
}

export function orderPrinters(printers: InstalledPrinter[], language: string, prioritizeConnection = false) {
  const recent = new Map(readIds(recentKey).map((id, index) => [id, index]));
  const pinned = new Map(pinnedPrinterIds().map((id, index) => [id, index]));
  const collator = new Intl.Collator(language, { numeric: true, sensitivity: "base" });
  const showVirtual = showSystemPrinters();
  return printers.filter((printer) => showVirtual || !printer.systemVirtual).sort((a, b) =>
    Number(Boolean(a.systemVirtual)) - Number(Boolean(b.systemVirtual))
    || (pinned.get(a.id) ?? pinned.size) - (pinned.get(b.id) ?? pinned.size)
    || (prioritizeConnection ? connectionRank(a) - connectionRank(b) : 0)
    || (recent.get(a.id) ?? recent.size) - (recent.get(b.id) ?? recent.size)
    || Number(b.isDefault) - Number(a.isDefault)
    || collator.compare(a.name, b.name));
}
