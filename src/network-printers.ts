import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Language } from "./messages";
import { networkCopy } from "./network-printer-messages";
import type { PrinterPlatform } from "./printer-setup";

type Printer = { name: string; model: string | null; host: string; ipAddress: string | null; port: number; resource: string | null; url: string | null };
type Discovery = { platform: PrinterPlatform; printers: Printer[] };
type Setup = { printer: Printer; trigger: HTMLButtonElement };

const panel = document.querySelector<HTMLElement>("#network-printers")!;
const header = document.querySelector<HTMLElement>("#network-title")!;
const scanButton = document.querySelector<HTMLButtonElement>("#network-discover")!;
const status = document.querySelector<HTMLElement>("#network-status")!;
const list = document.querySelector<HTMLUListElement>("#network-results")!;
const dialog = document.querySelector<HTMLDialogElement>("#network-setup")!;
const title = document.querySelector<HTMLElement>("#network-setup-title")!;
const close = document.querySelector<HTMLButtonElement>("#network-close")!;
const name = document.querySelector<HTMLElement>("#network-name")!;
const instructions = document.querySelector<HTMLElement>("#network-instructions")!;
const settings = document.querySelector<HTMLButtonElement>("#network-settings")!;
const address = document.querySelector<HTMLDListElement>("#network-address")!;
const copyAddress = document.querySelector<HTMLButtonElement>("#network-copy")!;
const recheck = document.querySelector<HTMLButtonElement>("#network-recheck")!;
const setupStatus = document.querySelector<HTMLElement>("#network-setup-status")!;

let language: Language = "vi";
let result: Discovery | undefined;
let searching = false;
let failed = false;
let active: Setup | undefined;
let checkInstalled: () => void;
let operating = false;

export function renderNetworkPrinters(currentLanguage: Language, check: () => void) {
  language = currentLanguage;
  checkInstalled = check;
  panel.hidden = !isTauri();
  render();
}

function render() {
  const copy = networkCopy[language];
  header.textContent = copy.title;
  scanButton.textContent = copy.scan;
  scanButton.setAttribute("aria-disabled", String(searching));
  const current = result;
  const printers = current?.printers ?? [];
  status.classList.toggle("error", failed);
  status.textContent = searching ? copy.searching : failed ? copy.scanError : current
    ? (printers.length ? `${copy.found}: ${printers.length}` : copy.empty)
    : copy.hint;
  list.replaceChildren(...printers.map((printer) => {
    const row = document.createElement("li");
    const summary = document.createElement("div");
    const label = document.createElement("strong");
    label.textContent = printer.name;
    summary.append(label);
    summary.className = "network-printer-name";
    const description = document.createElement("span");
    description.textContent = printer.model && printer.model !== printer.name ? printer.model : printer.host;
    summary.append(description);
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = copy.setup;
    button.setAttribute("aria-label", `${copy.setup}: ${printer.name}`);
    button.addEventListener("click", () => showSetup(printer, current!.platform, button));
    row.append(summary, button);
    return row;
  }));
}

function showSetup(printer: Printer, platform: PrinterPlatform, trigger: HTMLButtonElement) {
  active = { printer, trigger };
  setOperating(false);
  const copy = networkCopy[language];
  title.textContent = copy.setupTitle;
  close.textContent = copy.close;
  name.textContent = printer.name;
  instructions.textContent = copy[platform];
  settings.textContent = copy.settings;
  copyAddress.textContent = copy.copy;
  copyAddress.hidden = !printer.url;
  recheck.textContent = copy.recheck;
  showStatus("");

  address.replaceChildren();
  addField(copy.host, printer.port === 631 ? printer.host : `${printer.host}:${printer.port}`);
  if (printer.ipAddress) addField(copy.ip, printer.ipAddress);
  if (printer.resource) addField(copy.queue, printer.resource);
  if (printer.url) addField(copy.address, printer.url);
  dialog.showModal();
}

function addField(label: string, value: string) {
  const term = document.createElement("dt");
  const detail = document.createElement("dd");
  term.textContent = label;
  detail.textContent = value;
  address.append(term, detail);
}

function showStatus(message: string, error = false) {
  setupStatus.textContent = message;
  setupStatus.classList.toggle("error", error);
}

function setOperating(value: boolean) {
  operating = value;
  settings.setAttribute("aria-disabled", String(value));
  copyAddress.setAttribute("aria-disabled", String(value));
}

async function perform(action: () => Promise<void>, success: string, failure: string) {
  const current = active;
  if (!current || operating) return;
  setOperating(true);
  showStatus("");
  try {
    await action();
    if (active === current) showStatus(success);
  } catch {
    if (active === current) showStatus(failure, true);
  } finally {
    if (active === current) setOperating(false);
  }
}

scanButton.addEventListener("click", async () => {
  if (searching) return;
  searching = true;
  failed = false;
  result = undefined;
  render();
  try {
    result = await invoke<Discovery>("discover_network_printers");
  } catch {
    failed = true;
  } finally {
    searching = false;
    render();
  }
});

settings.addEventListener("click", () => {
  void perform(() => invoke("open_printer_settings"), "", networkCopy[language].settingsError);
});

copyAddress.addEventListener("click", () => {
  const url = active?.printer.url;
  if (!url) return;
  const copy = networkCopy[language];
  void perform(() => invoke("copy_text", { text: url }), copy.copied, copy.copyError);
});

recheck.addEventListener("click", () => finish(true));

function finish(focusInstalled: boolean) {
  const trigger = active?.trigger;
  active = undefined;
  dialog.close();
  if (focusInstalled) checkInstalled();
  else (trigger?.isConnected ? trigger : scanButton).focus();
}

close.form!.addEventListener("submit", (event) => {
  event.preventDefault();
  finish(false);
});

dialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  finish(false);
});
