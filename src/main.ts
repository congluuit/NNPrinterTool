import { invoke, isTauri } from "@tauri-apps/api/core";
import { messages, type Language } from "./messages";
import { renderUpdate } from "./app-updates";
import { diagnosticCopy } from "./diagnostic-messages";
import { managementCopy } from "./management-messages";
import { renderPrinterAlerts } from "./printer-alerts";
import { renderNetworkPrinters } from "./network-printers";
import { showPrinterManagement, type InstalledPrinter, type ManagementAction } from "./printer-management";
import { showPrinterSetup, usbHardwareId, type PrinterPlatform, type UsbPrinter } from "./printer-setup";
import { setupCopy } from "./setup-messages";
import { quickPrintCopy } from "./quick-print-messages";
import { renderQuickPrint, updateQuickPrinters } from "./quick-print";
import { printerColor, printerColorChanged, printerTypeBadge, retainPrinterColor } from "./printer-type";
import { printerConnection, printerConnectionBadge } from "./printer-connection";
import { renderHomePrinterHelp } from "./home-printer-help";
import { retainSearchModel } from "./printer-diagnostics";
import { retainPrintPresets } from "./print-presets";
import { renderHomeJobs, updateHomePrinters } from "./home-print-jobs";
import { movePinnedPrinter, orderPrinters, pinnedPrinterIds, printerOrderChanged, retainPrinterPreferences,
  setShowSystemPrinters, showSystemPrinters, togglePrinterPin } from "./printer-order";
import "./styles.css";

type ScanResult<T> = { status: "ready"; value: T[] } | { status: "error"; value: string };
type Snapshot = { platform?: PrinterPlatform; installed: ScanResult<InstalledPrinter>; usb: ScanResult<UsbPrinter> };

const preferenceKey = "nnprintertool.language";
const refreshInterval = 5_000;
const languageControl = document.querySelector<HTMLSelectElement>("#language")!;
const refreshButton = document.querySelector<HTMLButtonElement>("#refresh")!;
const installedPanel = document.querySelector<HTMLElement>("#installed")!;
const managementResult = document.querySelector<HTMLElement>("#management-result")!;
const usbPanel = document.querySelector<HTMLElement>("#usb")!;
const printerFilter = document.querySelector<HTMLFieldSetElement>("#printer-type")!;
const printerTypes = ["all", "color", "mono", "unknownShort"] as const;
const virtualControl = document.querySelector<HTMLInputElement>("#settings-show-system")!;

let language: Language = localStorage.getItem(preferenceKey) === "en" ? "en" : "vi";
let snapshot: Snapshot | undefined;
let refreshPromise: Promise<void> | undefined;
let manualRefresh = false;
const inDesktopApp = isTauri();
let draggingPin = "";

function pinHandles() {
  return Array.from(installedPanel.querySelectorAll<HTMLButtonElement>("[data-drag-pin]"));
}

function addDragHandle(row: HTMLLIElement, printer: InstalledPrinter) {
  const copy = messages[language];
  const handle = document.createElement("button");
  const id = printer.id;
  handle.type = "button";
  handle.className = "pin-handle";
  handle.dataset.dragPin = id;
  handle.draggable = true;
  handle.textContent = "⠿";
  handle.title = copy.reorderPinHint;
  handle.setAttribute("aria-label", `${copy.reorderPin} · ${printer.name}`);
  handle.setAttribute("aria-description", copy.reorderPinHint);
  handle.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    const after = event.key === "ArrowDown";
    const handles = pinHandles();
    const target = handles[handles.indexOf(handle) + (after ? 1 : -1)]?.dataset.dragPin;
    event.preventDefault();
    if (!target) return;
    movePinnedPrinter(id, target, after);
    pinHandles().find((button) => button.dataset.dragPin === id)?.focus();
  });
  handle.addEventListener("dragstart", (event) => {
    if (!event.dataTransfer) return;
    draggingPin = id;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", id);
  });
  handle.addEventListener("dragend", () => {
    draggingPin = "";
    for (const target of installedPanel.querySelectorAll<HTMLElement>("[data-pin-drop]")) {
      delete target.dataset.pinDrop;
    }
  });
  const afterMiddle = (event: DragEvent) => {
    const bounds = row.getBoundingClientRect();
    return event.clientY >= bounds.top + bounds.height / 2;
  };
  row.addEventListener("dragover", (event) => {
    if (!draggingPin || id === draggingPin || !event.dataTransfer) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    row.dataset.pinDrop = afterMiddle(event) ? "after" : "before";
  });
  row.addEventListener("dragleave", (event) => {
    if (!(event.relatedTarget instanceof Node) || !row.contains(event.relatedTarget)) delete row.dataset.pinDrop;
  });
  row.addEventListener("drop", (event) => {
    const source = draggingPin;
    delete row.dataset.pinDrop;
    if (!source || source === id) return;
    event.preventDefault();
    draggingPin = "";
    movePinnedPrinter(source, id, afterMiddle(event));
  });
  row.prepend(handle);
}

function renderLabels() {
  const copy = messages[language];
  document.documentElement.lang = language;
  languageControl.value = language;
  document.querySelector("#language-label")!.textContent = copy.language;
  document.querySelector("#settings-system-printers-label")!.textContent = copy.systemPrinters;
  document.querySelector("#settings-system-printers-hint")!.textContent = copy.systemPrintersHint;
  virtualControl.checked = showSystemPrinters();
  document.querySelector("#page-title")!.textContent = copy.title;
  document.querySelector("#installed-title")!.textContent = copy.installed;
  document.querySelector("#usb-title")!.textContent = copy.usb;
  const quick = quickPrintCopy[language];
  document.querySelector("#printer-type-label")!.textContent = quick.filter;
  for (const kind of printerTypes) {
    printerFilter.querySelector(`[data-type-label="${kind}"]`)!.textContent = quick[kind];
  }
  renderQuickPrint(language);
  renderHomeJobs(language);
  renderRefreshButton();
  renderUpdate(language);
  renderPrinterAlerts(language);
  renderNetworkPrinters(language, recheckInstalledPrinters);
}

function renderRefreshButton() {
  const copy = messages[language];
  refreshButton.textContent = manualRefresh ? copy.scanning : copy.refresh;
  refreshButton.setAttribute("aria-disabled", String(manualRefresh));
}

function recheckInstalledPrinters() {
  document.querySelector<HTMLElement>("#installed-title")?.focus();
  void refresh(true, true);
}

function renderPanel<T>(
  panel: HTMLElement,
  result: ScanResult<T> | undefined,
  empty: string,
  error: string,
  row: (printer: T) => HTMLLIElement,
) {
  const copy = messages[language];
  if (result?.status === "ready" && result.value.length > 0) {
    const list = document.createElement("ul");
    list.className = "printers";
    list.append(...result.value.map(row));
    panel.replaceChildren(list);
    return;
  }

  const message = document.createElement("p");
  message.className = "panel-message";
  if (result?.status === "error") {
    message.classList.add("error");
    message.textContent = error;
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.textContent = copy.errorDetails;
    const explanation = document.createElement("p");
    explanation.textContent = result.value;
    details.append(summary, explanation);
    panel.replaceChildren(message, details);
    return;
  }

  message.textContent = result ? empty : inDesktopApp ? copy.scanning : copy.desktopOnly;
  panel.replaceChildren(message);
}

function printerRow(name: string, detail?: string, kind?: "default" | "usb-id") {
  const item = document.createElement("li");
  const label = document.createElement("span");
  label.className = "printer-name";
  label.textContent = name;
  item.append(label);

  if (detail && kind) {
    const value = document.createElement("span");
    value.className = kind;
    value.textContent = detail;
    item.append(value);
  }
  return item;
}

function renderInstalled() {
  const copy = messages[language];
  const quick = quickPrintCopy[language];
  const action = managementCopy[language].manage;
  const filter = printerFilter.querySelector<HTMLInputElement>("input:checked")?.value ?? "all";
  const installed = snapshot?.installed;
  const ordered = orderPrinters(installed?.status === "ready" ? installed.value : [], language);
  const orderedOnHome = orderPrinters(ordered, language, true);
  const result = installed?.status === "ready"
    ? { status: "ready" as const, value: orderedOnHome.filter((printer) => {
      const color = printerColor(printer);
      return filter === "all" || (filter === "color" ? color === true : filter === "mono" ? color === false : color == null);
    }) }
    : installed;
  const onlyHidden = installed?.status === "ready" && installed.value.length > 0 && ordered.length === 0;
  const empty = onlyHidden ? copy.systemPrintersHidden : ordered.length > 0 ? quick.noMatch : copy.noInstalled;
  updateQuickPrinters(ordered, snapshot?.platform, onlyHidden);
  const pinned = new Set(pinnedPrinterIds());
  renderPanel(installedPanel, result, empty, copy.installedError, (printer) => {
    const row = printer.isDefault ? printerRow(printer.name, copy.defaultPrinter, "default") : printerRow(printer.name);
    row.append(printerTypeBadge(printerColor(printer), language));
    if (!printer.systemVirtual) {
      row.append(connectionBadge(printer));
      const isPinned = pinned.has(printer.id);
      if (isPinned) addDragHandle(row, printer);
      const pinButton = document.createElement("button");
      pinButton.type = "button";
      pinButton.dataset.pinId = printer.id;
      pinButton.textContent = isPinned ? copy.unpinPrinter : copy.pinPrinter;
      pinButton.setAttribute("aria-label", `${pinButton.textContent} · ${printer.name}`);
      pinButton.addEventListener("click", () => {
        togglePrinterPin(printer);
        Array.from(installedPanel.querySelectorAll<HTMLButtonElement>("[data-pin-id]"))
          .find((candidate) => candidate.dataset.pinId === printer.id)?.focus();
      });
      row.append(pinButton);
    }
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action;
    button.dataset.printerId = printer.id;
    button.setAttribute("aria-label", `${action}: ${printer.name}`);
    button.addEventListener("click", () => {
      managementResult.hidden = true;
      showPrinterManagement(printer, language, button, (change, id) => void printerUpdated(change, id, printer.id));
    });
    row.append(button);
    const otherIssues = printer.issues?.filter((issue) => issue !== "offline");
    if (otherIssues?.length) {
      const notice = document.createElement("span");
      notice.className = "printer-issues";
      notice.textContent = otherIssues.map((issue) => diagnosticCopy[language].issues[issue][0]).join(" · ");
      row.append(notice);
    }
    return row;
  });
}

function connectionBadge(printer: InstalledPrinter) {
  const detail = document.createElement("span");
  detail.className = "printer-connection";
  detail.append(printerConnectionBadge(printerConnection(printer), language));
  if (printer.network) {
    const source = document.createElement("span");
    source.textContent = messages[language].printerNetwork;
    detail.append(source);
  }
  return detail;
}

async function printerUpdated(change: ManagementAction, id: string, oldId: string) {
  if (change === "rename") {
    retainPrinterPreferences(oldId, id);
    retainPrinterColor(oldId, id);
    retainSearchModel(oldId, id);
    retainPrintPresets(oldId, id);
  }
  await refresh(true, true);
  const copy = managementCopy[language];
  managementResult.textContent = change === "rename" ? copy.renamed : copy.defaultChanged;
  managementResult.hidden = false;
  const button = Array.from(installedPanel.querySelectorAll("button"))
    .find((candidate) => candidate.dataset.printerId === id);
  (button ?? document.querySelector<HTMLElement>("#installed-title"))?.focus();
}

function renderUsb() {
  const copy = messages[language];
  const platform = snapshot?.platform;
  renderPanel(usbPanel, snapshot?.usb, copy.noUsb, copy.usbError, (printer) => {
    const name = printer.name ?? copy.unnamedUsb;
    const row = printerRow(name, usbHardwareId(printer), "usb-id");
    if (platform) {
      const action = setupCopy[language].action;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = action;
      button.setAttribute("aria-label", `${action}: ${name} (${usbHardwareId(printer)})`);
      button.addEventListener("click", () => {
        showPrinterSetup(printer, name, platform, language, button, recheckInstalledPrinters);
      });
      row.append(button);
    }
    return row;
  });
}

async function refresh(manual = false, checkAgain = false) {
  if (!inDesktopApp) return;
  if (refreshPromise) {
    await refreshPromise;
    if (checkAgain) await refresh(manual);
    return;
  }
  refreshPromise = scan(manual).finally(() => { refreshPromise = undefined; });
  await refreshPromise;
}

async function scan(manual: boolean) {
  manualRefresh = manual;
  if (manual) renderRefreshButton();

  let next: Snapshot;
  try {
    next = await invoke<Snapshot>("scan_printers");
  } catch (error) {
    const failure = { status: "error", value: String(error) } as const;
    next = { installed: failure, usb: failure };
  } finally {
    manualRefresh = false;
    if (manual) renderRefreshButton();
  }

  const previous = snapshot;
  snapshot = next;
  const installedChanged = JSON.stringify(previous?.installed) !== JSON.stringify(next.installed);
  if (installedChanged) {
    if (next.installed.status === "ready") updateHomePrinters(next.installed.value);
    renderHomePrinterHelp(next.installed.status === "ready" ? next.installed.value : [], language);
  }
  document.querySelector<HTMLElement>("#settings-system-printers")!.hidden = next.platform !== "windows";
  if (installedChanged || previous?.platform !== next.platform) {
    renderInstalled();
  }
  if (previous?.platform !== next.platform || JSON.stringify(previous?.usb) !== JSON.stringify(next.usb)) renderUsb();
}

languageControl.addEventListener("change", () => {
  language = languageControl.value === "en" ? "en" : "vi";
  localStorage.setItem(preferenceKey, language);
  managementResult.hidden = true;
  renderLabels();
  const installed = snapshot?.installed;
  if (installed?.status === "ready") renderHomePrinterHelp(installed.value, language);
  renderInstalled();
  renderUsb();
});

refreshButton.disabled = !inDesktopApp;
refreshButton.addEventListener("click", () => void refresh(true));
printerFilter.addEventListener("change", renderInstalled);
virtualControl.addEventListener("change", () => setShowSystemPrinters(virtualControl.checked));
window.addEventListener(printerOrderChanged, renderInstalled);
window.addEventListener(printerColorChanged, renderInstalled);
renderLabels();
renderInstalled();
renderUsb();

if (inDesktopApp) {
  void refresh();
  window.addEventListener("focus", () => void refresh());
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void refresh();
  });
  window.setInterval(() => {
    if (!document.hidden) void refresh();
  }, refreshInterval);
}
