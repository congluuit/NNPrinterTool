import { messages, type Language } from "./messages";
import type { InstalledPrinter } from "./printer-management";

export type PrinterConnection = "connected" | "offline" | "printing" | "unknown";

export function printerConnection(printer: InstalledPrinter): PrinterConnection {
  return printer.issues?.includes("offline") ? "offline" : printer.activity ?? "unknown";
}

const symbols = {
  connected: ["✓", "🟢", "printerConnected"],
  offline: ["×", "🔴", "printerOffline"],
  printing: ["▶", "🟡", "printerPrinting"],
  unknown: ["?", "?", "printerConnectionUnknown"],
} as const;

export function printerConnectionText(state: PrinterConnection, language: Language) {
  const [, marker, label] = symbols[state];
  return `${marker} ${messages[language][label]}`;
}

export function printerConnectionBadge(state: PrinterConnection, language: Language) {
  const [symbol, , label] = symbols[state];
  const badge = document.createElement("span");
  badge.className = "printer-connection-badge";
  badge.dataset.status = state;
  const icon = document.createElement("span");
  icon.className = "printer-connection-icon";
  icon.setAttribute("aria-hidden", "true");
  icon.textContent = symbol;
  badge.append(icon, messages[language][label]);
  return badge;
}
