import { invoke } from "@tauri-apps/api/core";
import type { Language } from "./messages";
import { diagnosticCopy, type PrinterIssue } from "./diagnostic-messages";

type PrinterDiagnostics = { id: string; name: string; model?: string | null; issues?: PrinterIssue[] };

const panel = document.querySelector<HTMLElement>("#manage-diagnostics")!;
const title = document.querySelector<HTMLElement>("#diagnostics-title")!;
const modelLabel = document.querySelector<HTMLLabelElement>("#diagnostics-model-label")!;
const modelInput = document.querySelector<HTMLInputElement>("#diagnostics-model")!;
const issueList = document.querySelector<HTMLUListElement>("#diagnostic-issues")!;
const copyButton = document.querySelector<HTMLButtonElement>("#copy-diagnostics")!;
const status = document.querySelector<HTMLElement>("#diagnostic-status")!;

let revision = 0;

export function searchPrinterHelp(language: Language, issue: PrinterIssue, model: string) {
  return invoke("search_printer_help", { language, model, issue });
}

function modelKey(id: string) {
  return `nnprintertool.search-model.${id}`;
}

function knownModel(printer: PrinterDiagnostics) {
  return localStorage.getItem(modelKey(printer.id))?.trim() || printer.model?.trim();
}

export function printerSearchModel(printer: PrinterDiagnostics) {
  return knownModel(printer) || printer.name;
}

export function retainSearchModel(oldId: string, newId: string) {
  if (oldId === newId) return;
  const model = localStorage.getItem(modelKey(oldId));
  if (model) {
    localStorage.setItem(modelKey(newId), model);
    localStorage.removeItem(modelKey(oldId));
  }
}

export function renderDiagnostics(printer: PrinterDiagnostics, language: Language) {
  const active = ++revision;
  const copy = diagnosticCopy[language];
  const issues = printer.issues ?? [];
  panel.hidden = issues.length === 0;
  status.hidden = true;
  status.textContent = "";
  title.textContent = copy.title;
  modelLabel.textContent = copy.searchModel;
  modelInput.value = knownModel(printer) ?? "";
  modelInput.placeholder = copy.searchModelHint;
  modelInput.onchange = () => {
    const model = modelInput.value.trim();
    if (model) localStorage.setItem(modelKey(printer.id), model);
    else localStorage.removeItem(modelKey(printer.id));
  };
  copyButton.textContent = copy.copy;
  issueList.replaceChildren(...issues.map((issue) => {
    const [label, advice] = copy.issues[issue];
    const item = document.createElement("li");
    const name = document.createElement("strong");
    const instructions = document.createElement("p");
    const search = document.createElement("button");
    name.textContent = label;
    instructions.textContent = advice;
    search.type = "button";
    search.textContent = copy.search;
    search.setAttribute("aria-label", `${copy.search}: ${label}`);
    search.addEventListener("click", async () => {
      if (search.getAttribute("aria-disabled") === "true") return;
      search.setAttribute("aria-disabled", "true");
      status.hidden = true;
      try {
        await searchPrinterHelp(language, issue, modelInput.value.trim() || printerSearchModel(printer));
      } catch {
        showStatus(active, copy.searchError, true);
      } finally {
        search.removeAttribute("aria-disabled");
      }
    });
    item.append(name, instructions, search);
    return item;
  }));
  copyButton.onclick = async () => {
    const model = modelInput.value.trim();
    const lines = [printer.name, model && `${copy.model}: ${model}`, ...issues.map((issue) => copy.issues[issue].join("\n"))];
    try {
      await invoke("copy_text", { text: lines.filter(Boolean).join("\n\n") });
      showStatus(active, copy.copied, false);
    } catch {
      showStatus(active, copy.copyError, true);
    }
  };
}

function showStatus(active: number, message: string, error: boolean) {
  if (active !== revision) return;
  status.classList.toggle("error", error);
  status.hidden = false;
  status.textContent = message;
}
