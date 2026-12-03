import { invoke } from "@tauri-apps/api/core";
import { rememberPrinter } from "./printer-order";
import type { Language } from "./messages";
import { managementCopy } from "./management-messages";
import type { PrinterIssue } from "./diagnostic-messages";
import { renderDiagnostics } from "./printer-diagnostics";
import { closeJobs, prepareJobs, refreshOpenJobs } from "./print-jobs";
import { printerColor, printerTypeLabel, setPrinterColor } from "./printer-type";

export type InstalledPrinter = {
  id: string;
  name: string;
  isDefault: boolean;
  canRename: boolean;
  model?: string | null;
  color?: boolean | null;
  systemVirtual?: boolean;
  network?: boolean;
  activity?: "connected" | "printing" | null;
  issues?: PrinterIssue[];
};
export type ManagementAction = "rename" | "default";

type Session = {
  printer: InstalledPrinter;
  language: Language;
  trigger: HTMLButtonElement;
  updated: (action: ManagementAction, id: string) => void;
  pending?: ManagementAction | "settings" | "test";
};

const dialog = document.querySelector<HTMLDialogElement>("#printer-management")!;
const title = document.querySelector<HTMLElement>("#manage-title")!;
const closeButton = document.querySelector<HTMLButtonElement>("#manage-close")!;
const closeForm = closeButton.form!;
const printerLabel = document.querySelector<HTMLElement>("#manage-printer")!;
const renameForm = document.querySelector<HTMLFormElement>("#rename-form")!;
const renameLabel = document.querySelector<HTMLElement>("#rename-label")!;
const nameInput = document.querySelector<HTMLInputElement>("#rename-name")!;
const renameSubmit = document.querySelector<HTMLButtonElement>("#rename-submit")!;
const renameUnavailable = document.querySelector<HTMLElement>("#rename-unavailable")!;
const currentDefault = document.querySelector<HTMLElement>("#manage-current-default")!;
const defaultButton = document.querySelector<HTMLButtonElement>("#manage-set-default")!;
const testButton = document.querySelector<HTMLButtonElement>("#manage-test-page")!;
const testStatus = document.querySelector<HTMLElement>("#manage-test-status")!;
const errorText = document.querySelector<HTMLElement>("#manage-error")!;
const settingsButton = document.querySelector<HTMLButtonElement>("#manage-settings")!;
const colorPreference = document.querySelector<HTMLElement>("#manage-color-preference")!;
const colorSelect = document.querySelector<HTMLSelectElement>("#manage-color")!;

let session: Session | undefined;

export function showPrinterManagement(
  printer: InstalledPrinter,
  language: Language,
  trigger: HTMLButtonElement,
  updated: Session["updated"],
) {
  if (dialog.open) return;
  session = { printer, language, trigger, updated };
  const copy = managementCopy[language];
  title.textContent = copy.title;
  closeButton.textContent = copy.close;
  printerLabel.textContent = printer.name;
  colorPreference.hidden = printer.color != null;
  document.querySelector("#manage-color-label")!.textContent = copy.colorPreference;
  document.querySelector("#manage-color-hint")!.textContent = copy.colorPreferenceHint;
  colorSelect.replaceChildren(
    new Option(printerTypeLabel(undefined, language), ""),
    new Option(printerTypeLabel(true, language), "color"),
    new Option(printerTypeLabel(false, language), "mono"),
  );
  const currentColor = printerColor(printer);
  colorSelect.value = currentColor == null ? "" : currentColor ? "color" : "mono";
  renameLabel.textContent = copy.name;
  nameInput.value = printer.name;
  renameForm.hidden = !printer.canRename;
  renameUnavailable.textContent = copy.renameUnavailable;
  renameUnavailable.hidden = printer.canRename;
  currentDefault.textContent = copy.currentDefault;
  currentDefault.hidden = !printer.isDefault;
  defaultButton.hidden = printer.isDefault;
  testStatus.hidden = true;
  testStatus.textContent = "";
  settingsButton.textContent = copy.settings;
  clearError();
  renderDiagnostics(printer, language);
  prepareJobs(printer.id, language);
  renderControls(session);
  dialog.showModal();
  if (!printer.canRename) (printer.isDefault ? closeButton : defaultButton).focus();
}

function renderControls(current: Session) {
  const copy = managementCopy[current.language];
  const busy = current.pending !== undefined;
  colorSelect.disabled = busy;
  nameInput.readOnly = busy;
  renameSubmit.setAttribute("aria-disabled", String(busy || !nameInput.value.trim() || nameInput.value.trim() === current.printer.name));
  renameSubmit.textContent = current.pending === "rename" ? copy.saving : copy.rename;
  defaultButton.setAttribute("aria-disabled", String(busy));
  defaultButton.textContent = current.pending === "default" ? copy.saving : copy.setDefault;
  testButton.setAttribute("aria-disabled", String(busy));
  testButton.textContent = current.pending === "test" ? copy.sendingTest : copy.testPage;
  settingsButton.setAttribute("aria-disabled", String(busy));
  closeButton.setAttribute("aria-disabled", String(busy));
}

colorSelect.addEventListener("change", () => {
  if (!session || session.pending || session.printer.color != null) return;
  setPrinterColor(session.printer.id, colorSelect.value ? colorSelect.value === "color" : undefined);
});

function clearError() {
  errorText.hidden = true;
  errorText.textContent = "";
  settingsButton.hidden = true;
}

function showError(current: Session, error: unknown) {
  const copy = managementCopy[current.language];
  const code = typeof error === "object" && error && "code" in error ? error.code : undefined;
  const detail = typeof error === "object" && error && "detail" in error && typeof error.detail === "string" ? error.detail : "";
  const known = code === "permissionDenied" || code === "cancelled" || code === "notFound" ||
    code === "invalidName" || code === "duplicate" || code === "unsupported";
  errorText.hidden = false;
  const headline = current.pending === "test" ? copy.testError : copy.system;
  errorText.textContent = known ? copy[code] : [headline, detail].filter(Boolean).join(" ");
  settingsButton.hidden = known && code !== "permissionDenied" && code !== "unsupported";
}

async function apply(action: ManagementAction) {
  const current = session;
  if (!current || current.pending) return;
  const name = nameInput.value.trim();
  if (action === "rename" && (!current.printer.canRename || !name || name === current.printer.name)) return;
  if (action === "default" && current.printer.isDefault) return;

  const id = current.printer.id;
  current.pending = action;
  clearError();
  renderControls(current);
  try {
    let updatedId = id;
    if (action === "rename") {
      updatedId = await invoke<string>("rename_printer", { id, name });
    } else {
      await invoke("set_default_printer", { id });
    }
    finish(current, { action, id: updatedId });
  } catch (error) {
    showError(current, error);
  } finally {
    current.pending = undefined;
    if (current === session) renderControls(current);
  }
}

nameInput.addEventListener("input", () => {
  if (!session) return;
  clearError();
  renderControls(session);
});
renameForm.addEventListener("submit", (event) => {
  event.preventDefault();
  void apply("rename");
});
defaultButton.addEventListener("click", () => void apply("default"));
testButton.addEventListener("click", async () => {
  const current = session;
  if (!current || current.pending) return;
  current.pending = "test";
  testStatus.hidden = true;
  clearError();
  renderControls(current);
  try {
    await invoke("print_test_page", { id: current.printer.id });
    rememberPrinter(current.printer.id);
    testStatus.hidden = false;
    testStatus.textContent = managementCopy[current.language].testSubmitted;
    refreshOpenJobs();
  } catch (error) {
    showError(current, error);
  } finally {
    current.pending = undefined;
    renderControls(current);
  }
});
closeForm.addEventListener("submit", (event) => {
  event.preventDefault();
  if (session && !session.pending) finish(session);
});
dialog.addEventListener("cancel", (event) => {
  event.preventDefault();
  if (session && !session.pending) finish(session);
});
settingsButton.addEventListener("click", async () => {
  const current = session;
  if (!current || current.pending) return;
  current.pending = "settings";
  renderControls(current);
  try {
    await invoke("open_printer_settings");
  } catch {
    errorText.textContent = managementCopy[current.language].settingsError;
  } finally {
    current.pending = undefined;
    renderControls(current);
  }
});
function finish(current: Session, result?: { action: ManagementAction; id: string }) {
  session = undefined;
  closeJobs();
  dialog.close();
  if (result) {
    current.updated(result.action, result.id);
  } else if (current.trigger.isConnected) {
    current.trigger.focus();
  } else {
    const trigger = Array.from(document.querySelectorAll<HTMLButtonElement>("#installed button"))
      .find((button) => button.dataset.printerId === current.printer.id);
    (trigger ?? document.querySelector<HTMLElement>("#installed-title"))?.focus();
  }
}
