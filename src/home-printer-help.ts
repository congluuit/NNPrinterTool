import { diagnosticCopy, type PrinterIssue } from "./diagnostic-messages";
import type { Language } from "./messages";
import { printerSearchModel, searchPrinterHelp } from "./printer-diagnostics";
import type { InstalledPrinter } from "./printer-management";

const panel = document.querySelector<HTMLElement>("#home-printer-help")!;
const heading = document.querySelector<HTMLElement>("#home-help-title")!;
const list = document.querySelector<HTMLElement>("#home-help-list")!;
const status = document.querySelector<HTMLElement>("#home-help-error")!;
let previous = "";

function issueItem(printer: InstalledPrinter, issue: PrinterIssue, language: Language) {
  const copy = diagnosticCopy[language];
  const [label, advice] = copy.issues[issue];
  const row = document.createElement("li");
  const text = document.createElement("div");
  const title = document.createElement("strong");
  const details = document.createElement("p");
  const button = document.createElement("button");
  title.textContent = label;
  details.textContent = advice;
  text.append(title, details);
  button.type = "button";
  button.textContent = copy.search;
  button.setAttribute("aria-label", `${copy.search} · ${printer.name} · ${label}`);
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.hidden = true;
    try {
      await searchPrinterHelp(language, issue, printerSearchModel(printer));
    } catch {
      if (!button.isConnected) return;
      status.textContent = copy.searchError;
      status.hidden = false;
    } finally {
      button.disabled = false;
    }
  });
  row.append(text, button);
  return row;
}

export function renderHomePrinterHelp(printers: InstalledPrinter[], language: Language) {
  const affected = printers
    .map((printer) => ({ ...printer, issues: (printer.issues ?? []).filter((issue) =>
      issue !== "inkLow" && issue !== "paused" && issue !== "offline") }))
    .filter(({ issues }) => issues.length > 0);
  const key = JSON.stringify([language, affected.map(({ id, name, model, issues }) => [id, name, model, issues])]);
  if (key === previous) return;
  previous = key;
  panel.hidden = !affected.length;
  heading.textContent = diagnosticCopy[language].title;
  status.hidden = true;
  list.replaceChildren(...affected.map((printer) => {
    const group = document.createElement("div");
    const name = document.createElement("h3");
    const issues = document.createElement("ul");
    group.className = "home-job-group";
    name.textContent = printer.name;
    issues.className = "home-issue-list";
    issues.append(...printer.issues.map((issue) => issueItem(printer, issue, language)));
    group.append(name, issues);
    return group;
  }));
}
