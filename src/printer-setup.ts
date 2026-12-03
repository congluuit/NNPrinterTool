import { invoke } from "@tauri-apps/api/core";
import type { Language } from "./messages";
import { setupCopy } from "./setup-messages";

export type PrinterPlatform = "windows" | "macos";
export type UsbPrinter = {
  name: string | null;
  vendorId: number;
  productId: number;
  driverSupport: { page: string; brand: string; model: string | null } | null;
};

const dialog = document.querySelector<HTMLDialogElement>("#printer-setup")!;
const title = document.querySelector<HTMLElement>("#setup-title")!;
const closeButton = document.querySelector<HTMLButtonElement>("#setup-close")!;
const printerLabel = document.querySelector<HTMLElement>("#setup-printer")!;
const hardwareLabel = document.querySelector<HTMLElement>("#setup-hardware")!;
const instructions = document.querySelector<HTMLElement>("#setup-instructions")!;
const systemButton = document.querySelector<HTMLButtonElement>("#setup-system")!;
const systemStatus = document.querySelector<HTMLElement>("#setup-system-status")!;
const next = document.querySelector<HTMLElement>("#setup-next")!;
const recheckButton = document.querySelector<HTMLButtonElement>("#setup-recheck")!;
const fallbackButton = document.querySelector<HTMLButtonElement>("#setup-fallback")!;
const driver = document.querySelector<HTMLElement>("#setup-driver")!;
const driverTitle = document.querySelector<HTMLElement>("#setup-driver-title")!;
const driverInstructions = document.querySelector<HTMLElement>("#setup-driver-instructions")!;
const supportButton = document.querySelector<HTMLButtonElement>("#setup-support")!;
const supportStatus = document.querySelector<HTMLElement>("#setup-driver-status")!;

type Session = {
  printer: UsbPrinter;
  platform: PrinterPlatform;
  language: Language;
  trigger: HTMLButtonElement;
  recheck: () => void;
  checkedList: boolean;
  system: "idle" | "opening" | "opened" | "error";
  support: "idle" | "opening" | "error";
  showingDriver: boolean;
};

let session: Session | undefined;

export function usbHardwareId(printer: UsbPrinter) {
  return [printer.vendorId, printer.productId]
    .map((value) => value.toString(16).toUpperCase().padStart(4, "0"))
    .join(":");
}

export function showPrinterSetup(
  printer: UsbPrinter,
  name: string,
  platform: PrinterPlatform,
  language: Language,
  trigger: HTMLButtonElement,
  recheck: () => void,
) {
  if (dialog.open) return;
  session = {
    printer, platform, language, trigger, recheck,
    checkedList: false,
    system: "idle",
    support: "idle",
    showingDriver: false,
  };
  printerLabel.textContent = printer.driverSupport?.model ?? name;
  hardwareLabel.textContent = usbHardwareId(printer);
  render(session);
  dialog.showModal();
}

function render(current: Session) {
  const copy = setupCopy[current.language];
  const support = current.printer.driverSupport;
  title.textContent = copy.title;
  closeButton.textContent = copy.close;
  instructions.textContent = copy[current.platform];
  systemButton.textContent = current.system === "opening" ? copy.opening : copy.settings;
  systemButton.setAttribute("aria-disabled", String(current.system === "opening"));
  systemStatus.hidden = current.system !== "opened" && current.system !== "error";
  systemStatus.classList.toggle("error", current.system === "error");
  systemStatus.textContent = current.system === "error"
    ? (current.platform === "windows" ? copy.windowsError : copy.macosError)
    : current.system === "opened" ? copy.returnToApp : "";
  next.hidden = systemStatus.hidden && !current.showingDriver;
  recheckButton.textContent = copy.recheck;
  fallbackButton.textContent = copy.fallback;
  fallbackButton.setAttribute("aria-expanded", String(current.showingDriver));
  driver.hidden = !current.showingDriver;
  driverTitle.textContent = copy.driver;
  driverInstructions.textContent = support?.model ? copy.exactModel : support ? copy.knownBrand : copy.unknownBrand;
  supportButton.hidden = !support;
  supportButton.textContent = current.support === "opening" ? copy.opening : support ? `${copy.support} ${support.brand}` : "";
  supportButton.setAttribute("aria-disabled", String(current.support === "opening"));
  supportStatus.hidden = current.support !== "error";
  supportStatus.textContent = supportStatus.hidden ? "" : copy.supportError;
}

systemButton.addEventListener("click", async () => {
  const current = session;
  if (!current || current.system === "opening") return;
  current.system = "opening";
  render(current);
  try {
    await invoke("open_printer_settings");
    current.system = "opened";
  } catch {
    current.system = "error";
  }
  if (session === current && dialog.open) render(current);
});

fallbackButton.addEventListener("click", () => {
  if (!session) return;
  session.showingDriver = !session.showingDriver;
  render(session);
  if (session.showingDriver) driverTitle.focus();
});

supportButton.addEventListener("click", async () => {
  const current = session;
  const support = current?.printer.driverSupport;
  if (!current || !support || current.support === "opening") return;
  current.support = "opening";
  render(current);
  try {
    await invoke("open_driver_support", { page: support.page });
    current.support = "idle";
  } catch {
    current.support = "error";
  }
  if (session === current && dialog.open) render(current);
});

recheckButton.addEventListener("click", () => {
  if (!session) return;
  session.checkedList = true;
  dialog.close();
});

dialog.addEventListener("close", () => {
  const current = session;
  session = undefined;
  if (current?.checkedList) {
    current.recheck();
  } else if (current?.trigger.isConnected) {
    current.trigger.focus();
  } else {
    document.querySelector<HTMLButtonElement>("#refresh")?.focus();
  }
});
