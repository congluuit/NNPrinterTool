import type { Language } from "./messages";
import { quickPrintCopy } from "./quick-print-messages";

const preferenceKey = "nnprintertool.printer-color-overrides";
export const printerColorChanged = "nnprintertool:printer-color-changed";

function loadPreferences() {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(preferenceKey) ?? "[]");
    if (Array.isArray(data)) {
      return new Map<string, boolean>(data.filter((entry): entry is [string, boolean] =>
        Array.isArray(entry) && typeof entry[0] === "string" && typeof entry[1] === "boolean"));
    }
  } catch {}
  return new Map<string, boolean>();
}

const overrides = loadPreferences();

function savePreferences() {
  localStorage.setItem(preferenceKey, JSON.stringify([...overrides]));
  window.dispatchEvent(new Event(printerColorChanged));
}

export function printerColor(printer: { id: string; color?: boolean | null }) {
  return printer.color ?? overrides.get(printer.id);
}

export function setPrinterColor(id: string, value: boolean | undefined) {
  if (value === undefined) overrides.delete(id);
  else overrides.set(id, value);
  savePreferences();
}

export function retainPrinterColor(id: string, replacement: string) {
  if (id === replacement || !overrides.has(id)) return;
  const value = overrides.get(id)!;
  overrides.delete(id);
  overrides.set(replacement, value);
  savePreferences();
}

export function printerTypeLabel(color: boolean | null | undefined, language: Language) {
  const copy = quickPrintCopy[language];
  return color == null ? copy.unknown : color ? copy.color : copy.mono;
}

export function printerTypeBadge(color: boolean | null | undefined, language: Language) {
  const kind = color == null ? "unknownShort" : color ? "color" : "mono";
  const badge = document.createElement("span");
  badge.className = "printer-type";
  badge.dataset.kind = kind;
  const icon = document.createElement("span");
  icon.className = "type-icon";
  icon.dataset.kind = kind;
  icon.setAttribute("aria-hidden", "true");
  if (kind === "unknownShort") icon.textContent = "?";
  badge.append(icon, printerTypeLabel(color, language));
  return badge;
}
