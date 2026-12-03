import { invoke, isTauri } from "@tauri-apps/api/core";
import type { Language } from "./messages";
import type { InstalledPrinter } from "./printer-management";
import type { PrinterPlatform } from "./printer-setup";
import { quickPrintCopy } from "./quick-print-messages";
import { showSubmittedJob } from "./home-print-jobs";
import { printerColor, printerTypeBadge, printerTypeLabel } from "./printer-type";
import { printerConnection, printerConnectionBadge, printerConnectionText, type PrinterConnection } from "./printer-connection";
import { printPresets } from "./print-presets";
import { messages } from "./messages";
import { pinnedPrinterIds, rememberPrinter } from "./printer-order";
import {
  drawPrintSide, maxPrintBytes, officeExtension, openPrintDocument, paperDimensions, paperRank, parsePages, printMargins,
  type Paper, type PrintDocument, type PrintLayout,
} from "./print-document";

type Choice = { id: string; label: string };
type Duplex = "longEdge" | "shortEdge";
type Capabilities = {
  color: boolean | null; duplex: Duplex[]; papers: Paper[]; defaultPaper: string | null;
  maxCopies: number; trays: Choice[]; qualities: Choice[]; mediaTypes?: Choice[];
};
type BatchFile = { id: number; file: File; status: "pending" | "sent" | "error"; error?: string; selection: string; range: string };

const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id)! as T;
const quick = <T extends HTMLElement = HTMLElement>(id: string) => el<T>("quick-" + id);
const dialog = quick<HTMLDialogElement>("print");
const input = quick<HTMLInputElement>("file");
const pick = quick<HTMLButtonElement>("pick");
const form = quick<HTMLFormElement>("form");
const printer = quick<HTMLSelectElement>("printer");
const richPicker = CSS.supports("appearance", "base-select") && CSS.supports("selector(::picker(select))");
const paper = quick<HTMLSelectElement>("paper");
const orient = quick<HTMLSelectElement>("orientation");
const mode = quick<HTMLSelectElement>("color");
const purpose = quick<HTMLSelectElement>("purpose");
const photoLayout = quick<HTMLSelectElement>("photo-layout");
const photoDate = quick<HTMLInputElement>("photo-date");
const mediaType = quick<HTMLSelectElement>("media-type");
const duplex = quick<HTMLSelectElement>("duplex");
const copies = quick<HTMLInputElement>("copies");
const range = quick<HTMLInputElement>("range");
const pageSelection = quick<HTMLSelectElement>("page-selection");
const collate = quick<HTMLInputElement>("collate");
const reverse = quick<HTMLInputElement>("reverse");
const scaling = quick<HTMLSelectElement>("scaling");
const margin = quick<HTMLInputElement>("margin");
const perSheet = quick<HTMLSelectElement>("pages");
const tray = quick<HTMLSelectElement>("tray");
const quality = quick<HTMLSelectElement>("quality");
const previous = quick<HTMLButtonElement>("prev");
const next = quick<HTMLButtonElement>("next");
const submit = quick<HTMLButtonElement>("submit");
const retry = quick<HTMLButtonElement>("retry");
const close = quick<HTMLButtonElement>("close");
const change = quick<HTMLButtonElement>("change");
const preview = quick("canvas");
const viewport = quick("paper-viewport");
const progress = quick("preview-progress");
const zoomIn = quick<HTMLButtonElement>("zoom-in");
const zoomOut = quick<HTMLButtonElement>("zoom-out");
const zoomFit = quick<HTMLButtonElement>("zoom-fit");
const homeStatus = quick("home-status");
const jobStatus = quick("job-status");
const previewStatus = quick("preview-status");
const officeActions = quick("office-actions");
const officeRetry = quick<HTMLButtonElement>("office-retry");
const batchPanel = quick("batch");
const batchList = quick("batch-list");
const settingControls = [paper, orient, mode, purpose, duplex, copies, range, pageSelection, collate, reverse,
  scaling, margin, perSheet, tray, quality, photoLayout, photoDate, mediaType];

let language: Language = "vi";
let platform: PrinterPlatform | undefined;
let printers: InstalledPrinter[] = [];
let printerOptionsKey = "";
let onlyHiddenPrinters = false;
let caps: Capabilities | undefined;
let capPending = false;
let documentSource: PrintDocument | undefined;
const preparedDocuments = new Map<BatchFile, PrintDocument>();
let filename = "";
let files: BatchFile[] = [];
let filesAfterClose: BatchFile[] = [];
let nextFileId = 0;
let selectedFile: BatchFile | undefined;
let draggingFile: BatchFile | undefined;
let busy = false;
let loading = false;
let sheetIndex = 0;
let zoom = 100;
let submittedJob: { id: string; printer: string; title: string } | undefined;
let docRequest = 0;
let capsRequest = 0;
let previewRequest = 0;
let previewRender: AbortController | undefined;
const previewCache = new Map<string, HTMLCanvasElement>();
let debounce: number | undefined;
type Copy = (typeof quickPrintCopy)[Language];
type TextKey = { [K in keyof Copy]: Copy[K] extends string ? K : never }[keyof Copy];

const presets = printPresets([
  { input: paper, fingerprint: (id) => {
    const entry = caps?.papers.find((paper) => paper.id === id);
    return entry && JSON.stringify([entry.label, entry.widthMm, entry.heightMm]);
  } },
  { input: mode },
  { input: duplex },
  { input: tray, fingerprint: (id) => caps?.trays.find((tray) => tray.id === id)?.label },
  { input: perSheet },
], () => {
  renderBatch();
  schedulePreview();
});

function selectOptions(select: HTMLSelectElement, options: Choice[], selected = select.value) {
  select.replaceChildren(...options.map(({ label, id }) => new Option(label, id)));
  if (options.some(({ id }) => id === selected)) select.value = selected;
}

function choices(keys: TextKey[]): Choice[] {
  return keys.map((id) => ({ id, label: quickPrintCopy[language][id] }));
}

function setStatus(element: HTMLElement, value: string, error = false) {
  element.hidden = !value;
  element.textContent = value;
  element.classList.toggle("error", error);
}

function colorCapability() {
  const device = printers.find(({ id }) => id === printer.value);
  return caps?.color ?? (device && printerColor(device));
}

function supportsPhoto() {
  return colorCapability() === true && files.length > 0 && files.every(({ file }) => /\.(png|jpe?g|webp|bmp)$/i.test(file.name));
}

function photoMode() {
  return supportsPhoto() && purpose.value === "photo";
}

function configureControls(reset = false) {
  const copy = quickPrintCopy[language];
  selectOptions(purpose, choices(supportsPhoto() ? ["document", "photo"] : ["document"]));
  selectOptions(photoLayout, choices(["photoBorder", "photoFill"]));
  const photo = photoMode();
  const paperList = caps?.papers ?? [];
  const sorted = [...paperList].sort((a, b) => paperRank(a) - paperRank(b) || a.label.localeCompare(b.label, language));
  const driverDefault = sorted.find(({ id }) => id === caps?.defaultPaper);
  const a4 = sorted.filter((entry) => paperRank(entry) === 0);
  const defaultPaper = a4.find(({ id }) => id === driverDefault?.id)?.id
    ?? a4.find((entry) => !/borderless|full bleed/i.test(entry.label))?.id
    ?? a4[0]?.id ?? driverDefault?.id ?? sorted[0]?.id;
  selectOptions(orient, choices(["portrait", "landscape"]));
  selectOptions(pageSelection, choices(["allPages", "customPages", "oddPages", "evenPages"]));
  selectOptions(scaling, choices(["fit", "actual", "fill"]));
  selectOptions(perSheet, [1, 2, 4, 6].map((n) => ({ id: String(n), label: String(n) })),
    reset ? "1" : perSheet.value);
  selectOptions(paper, sorted.length ? sorted.map(({ id, label, widthMm, heightMm }) => ({
    id, label: `${label} · ${Math.round(widthMm)} × ${Math.round(heightMm)} mm`,
  })) : [{ id: "", label: copy.defaultPaper }],
    reset || !sorted.some(({ id }) => id === paper.value) ? defaultPaper : paper.value);
  const color = colorCapability();
  selectOptions(mode, choices(color === false ? ["mono"] : color ? ["mono", "color"] : ["mono", "auto"]),
    reset ? photo ? "color" : "mono" : mode.value);
  selectOptions(duplex, choices(["simplex", ...(caps?.duplex ?? [])]),
    reset ? caps?.duplex[0] ?? "simplex" : duplex.value);
  selectOptions(tray, [{ id: "", label: copy.auto }, ...(caps?.trays ?? [])], reset ? "" : tray.value);
  selectOptions(quality, [{ id: "", label: copy.auto }, ...(caps?.qualities ?? [])], reset ? "" : quality.value);
  selectOptions(mediaType, [{ id: "", label: copy.auto }, ...(caps?.mediaTypes ?? [])], reset ? "" : mediaType.value);
  copies.max = String(caps?.maxCopies ?? 1);
  if (reset && Number(copies.value) > Number(copies.max)) copies.value = copies.max;
  if (reset) presets.sync(printer.value, language, Boolean(caps), true);
  updateEnabled();
}

function updateEnabled() {
  const available = Boolean(caps);
  for (const control of settingControls) control.disabled = busy || !available;
  mode.disabled ||= mode.options.length === 1;
  duplex.disabled ||= duplex.options.length === 1;
  tray.disabled ||= tray.options.length === 1;
  quality.disabled ||= quality.options.length === 1;
  mediaType.disabled ||= mediaType.options.length === 1;
  collate.disabled ||= Number(copies.value) <= 1;
  printer.disabled = busy || printers.length === 0;
  close.disabled = busy;
  change.disabled = busy;
  retry.hidden = !printer.value || capPending || available || !isTauri();
  retry.disabled = busy;
  quick("purpose-field").hidden = !supportsPhoto();
  quick("color-field").hidden = colorCapability() === false;
  quick("photo-fields").hidden = !photoMode();
  quick("media-type-field").hidden = mediaType.options.length <= 1;
  quick("range-field").hidden = photoMode();
  quick("custom-field").hidden = quick("range-hint").hidden = pageSelection.value !== "customPages";
  for (const field of dialog.querySelectorAll<HTMLElement>(".document-setting")) field.hidden = photoMode();
  presets.sync(printer.value, language, Boolean(caps) && !busy);
}

export function renderQuickPrint(locale: Language) {
  language = locale;
  const copy = quickPrintCopy[language];
  const labels = {
    heading: "title", title: "title", pick: "pick", change: "addFiles", close: "close", drop: "drop", formats: "formats",
    "batch-title": "files", "batch-hint": "batchHint",
    "preview-title": "preview", "settings-title": "settings", "printer-label": "printer", "paper-label": "paper",
    "orientation-label": "orientation", "color-label": "colorMode", "duplex-label": "duplex", "copies-label": "copies",
    "range-label": "range", "range-hint": "rangeHint", "collate-label": "collate", "reverse-label": "reverse",
    "custom-label": "pageNumbers", "zoom-fit": "zoomFit",
    "scaling-label": "scale", "margin-label": "margin", "pages-label": "perSheet", "tray-label": "tray",
    "quality-label": "quality", advanced: "advanced", submit: "print", retry: "retry",
    "office-retry": "retry", "purpose-label": "purpose", "photo-layout-label": "photoLayout",
    "photo-date-label": "photoDate", "media-type-label": "mediaType",
  } satisfies Record<string, TextKey>;
  for (const [id, key] of Object.entries(labels)) quick(id).textContent = copy[key];
  previous.setAttribute("aria-label", copy.prev);
  next.setAttribute("aria-label", copy.next);
  zoomIn.setAttribute("aria-label", copy.zoomIn);
  zoomOut.setAttribute("aria-label", copy.zoomOut);
  progress.setAttribute("aria-label", copy.rendering);
  configureControls();
  renderBatch();
  if (dialog.open) schedulePreview();
}

export function updateQuickPrinters(installed: InstalledPrinter[], system?: PrinterPlatform, onlyHidden = false) {
  platform = system;
  printers = installed;
  onlyHiddenPrinters = onlyHidden;
  if (!dialog.open || busy) return;
  refreshPrinters();
}

function refreshPrinters() {
  const before = printer.value;
  const preferred = printers.find((entry) => entry.id === before) ?? printers[0];
  const pinned = new Set(pinnedPrinterIds());
  const options = printers.map<{ name: string; id: string; color: ReturnType<typeof printerColor>; connection: PrinterConnection | null }>((entry) => ({
    name: !entry.systemVirtual && pinned.has(entry.id) ? `${entry.name} · ${messages[language].pinned}` : entry.name,
    id: entry.id, color: printerColor(entry), connection: entry.systemVirtual ? null : printerConnection(entry),
  }));
  const key = JSON.stringify([language, options]);
  if (printerOptionsKey !== key) {
    const choices = options.map(({ name, id, color, connection }) => {
      if (!richPicker) {
        const symbol = color == null ? "?" : color ? "🎨" : "◐";
        const status = connection ? ` · ${printerConnectionText(connection, language)}` : "";
        return new Option(`${name} · ${symbol} ${printerTypeLabel(color, language)}${status}`, id);
      }
      const option = new Option("", id);
      const label = document.createElement("span");
      label.className = "printer-option-name";
      label.textContent = name;
      const badges = document.createElement("span");
      badges.className = "printer-option-badges";
      badges.append(printerTypeBadge(color, language));
      if (connection) badges.append(" ", printerConnectionBadge(connection, language));
      option.append(label, " ", badges);
      return option;
    });
    if (richPicker) {
      const trigger = document.createElement("button");
      trigger.type = "button";
      trigger.append(document.createElement("selectedcontent"));
      printer.replaceChildren(trigger, ...choices);
    } else {
      printer.replaceChildren(...choices);
    }
    if (preferred) printer.value = preferred.id;
    printerOptionsKey = key;
  }
  if (before !== printer.value || (!caps && !capPending && !before)) void loadCapabilities();
  else updateEnabled();
}

async function loadCapabilities() {
  const id = printer.value;
  const request = ++capsRequest;
  caps = undefined;
  capPending = Boolean(id);
  configureControls();
  schedulePreview();
  if (!id) return;
  try {
    const result = await invoke<Capabilities>("quick_print_capabilities", { id });
    if (request !== capsRequest) return;
    result.papers = result.papers.filter(({ widthMm, heightMm }) =>
      widthMm > 0 && heightMm > 0 && widthMm <= 2_000 && heightMm <= 2_000);
    caps = result;
  } catch {
    if (request !== capsRequest) return;
  }
  capPending = false;
  sheetIndex = 0;
  configureControls(true);
  renderBatch();
  schedulePreview();
}

function renderBatch() {
  const copy = quickPrintCopy[language];
  const active = (document.activeElement as HTMLElement | null)?.dataset.batchControl;
  batchPanel.hidden = files.length < 2 && !files.some(({ status }) => status === "error");
  batchList.replaceChildren(...files.map((item, index) => {
    const row = document.createElement("li");
    row.className = "batch-item";
    row.dataset.state = item.status;
    const fileButton = document.createElement("button");
    fileButton.type = "button";
    fileButton.className = "batch-file-name";
    fileButton.textContent = item.file.name;
    fileButton.setAttribute("aria-current", String(item === selectedFile));
    fileButton.disabled = busy || loading;
    fileButton.onclick = () => void loadFile(item);
    const state = document.createElement("span");
    state.className = "batch-state";
    state.textContent = item.status === "sent" ? copy.fileSent : item.status === "error" ? copy.fileError : copy.fileWaiting;
    const actions = document.createElement("div");
    actions.className = "batch-actions";
    const control = (label: string, shown: string, disabled: boolean, action: () => void) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = shown;
      button.title = label;
      button.setAttribute("aria-label", `${label} · ${item.file.name}`);
      button.dataset.batchControl = `${item.id}-${shown}`;
      button.disabled = busy || loading || disabled;
      button.onclick = action;
      return button;
    };
    if (item.status !== "sent") {
      actions.append(
        control(copy.moveUp, "↑", index === 0 || files[index - 1].status === "sent", () => moveFile(item, index - 1)),
        control(copy.moveDown, "↓", index === files.length - 1 || files[index + 1].status === "sent", () => moveFile(item, index + 1)),
        control(copy.removeFile, "×", false, () => removeFile(item)),
      );
      if (item.status === "error") {
        actions.append(control(copy.retry, copy.retry, !canPrint(), () => void sendPrint(item)));
      }
    }
    row.draggable = !busy && !loading && item.status !== "sent";
    row.ondragstart = (event) => {
      if (!row.draggable || !event.dataTransfer) return;
      draggingFile = item;
      event.dataTransfer.setData("text/plain", item.file.name);
      event.dataTransfer.effectAllowed = "move";
    };
    row.ondragend = () => { draggingFile = undefined; };
    row.ondragover = (event) => {
      if (draggingFile && item.status !== "sent") event.preventDefault();
    };
    row.ondrop = (event) => {
      if (!draggingFile || item.status === "sent") return;
      event.preventDefault();
      moveFile(draggingFile, index);
      draggingFile = undefined;
    };
    row.append(fileButton, state, actions);
    if (item.error) {
      const detail = document.createElement("p");
      detail.className = "batch-error";
      detail.textContent = item.error;
      row.append(detail);
    }
    return row;
  }));
  if (active) Array.from(batchList.querySelectorAll<HTMLButtonElement>("[data-batch-control]"))
    .find((control) => control.dataset.batchControl === active)?.focus({ preventScroll: true });
}

function moveFile(item: BatchFile, position: number) {
  const index = files.indexOf(item);
  if (busy || loading || index < 0 || index === position || !files[position] || files[position].status === "sent") return;
  files.splice(index, 1);
  files.splice(position, 0, item);
  renderBatch();
}

function removeFile(item: BatchFile) {
  if (busy || loading || item.status === "sent") return;
  if (selectedFile === item) {
    previewRender?.abort();
    documentSource = undefined;
  }
  preparedDocuments.get(item)?.close();
  preparedDocuments.delete(item);
  files = files.filter((entry) => entry !== item);
  if (!files.length) {
    dialog.close();
    return;
  }
  if (selectedFile === item) void loadFile(files.find(({ status }) => status !== "sent") ?? files[0]);
  else {
    configureControls();
    renderBatch();
    schedulePreview();
  }
}

async function loadFile(item: BatchFile) {
  if (busy || (selectedFile === item && documentSource)) return;
  const { file } = item;
  const request = ++docRequest;
  loading = true;
  sheetIndex = 0;
  zoom = 100;
  viewport.scrollTo(0, 0);
  filename = file.name;
  selectedFile = item;
  if (!dialog.open) {
    purpose.value = "document";
    mode.value = "mono";
    photoDate.checked = false;
  }
  pageSelection.value = item.selection;
  range.value = item.range;
  configureControls();
  renderBatch();
  quick("filename").textContent = file.name;
  setStatus(homeStatus, "");
  setStatus(jobStatus, "");
  officeActions.hidden = true;
  previewRender?.abort();
  previewCache.clear();
  documentSource = undefined;
  if (!dialog.open) {
    dialog.showModal();
    refreshPrinters();
    if (printer.disabled) close.focus();
    else printer.focus();
  }
  schedulePreview();
  try {
    const cached = preparedDocuments.get(item);
    const opened = cached ?? await openPrintDocument(file);
    if (request !== docRequest) {
      if (!cached) opened.close();
      return;
    }
    rememberDocument(item, opened);
    documentSource = opened;
    loading = false;
    renderBatch();
    schedulePreview(0);
  } catch (error) {
    if (request !== docRequest) return;
    loading = false;
    renderBatch();
    schedulePreview();
    const copy = quickPrintCopy[language];
    const code = typeof error === "object" && error !== null && "code" in error ? error.code : undefined;
    if (code === "officeMissing" || code === "officeTimeout" || code === "officeBusy" || code === "officeConvert" || code === "officeRuntime") {
      officeActions.hidden = false;
      setStatus(jobStatus, copy[code], true);
      return;
    }
    setStatus(jobStatus, error instanceof Error && error.message === "format" ? copy.unsupported
      : code === "printTooLarge" || (error instanceof Error && error.message === "size") ? copy.size
      : officeExtension(file.name) ? copy.officeConvert : copy.openFailed, true);
  }
}

function rememberDocument(item: BatchFile, source: PrintDocument) {
  const replaced = preparedDocuments.get(item);
  if (replaced && replaced !== source) replaced.close();
  preparedDocuments.delete(item);
  preparedDocuments.set(item, source);
  if (preparedDocuments.size > 2) {
    const [oldItem, oldDocument] = preparedDocuments.entries().next().value!;
    oldDocument.close();
    preparedDocuments.delete(oldItem);
  }
}

function settings(source = documentSource, item = selectedFile) {
  const stock = caps?.papers.find(({ id }) => id === paper.value) ??
    { id: "", label: "", widthMm: 210, heightMm: 297 };
  const photo = photoMode();
  const fill = photoLayout.value === "photoFill";
  const dateStamp = photo && photoDate.checked && item
    ? new Intl.DateTimeFormat(language === "vi" ? "vi-VN" : "en", { dateStyle: "short" })
      .format(new Date(item.file.lastModified)) : undefined;
  const layout: PrintLayout = {
    paper: stock,
    landscape: orient.value === "landscape",
    margin: photo ? fill ? 0 : 4 : margin.valueAsNumber,
    perSheet: photo ? 1 : Number(perSheet.value),
    scaling: photo ? fill ? "fill" : "fit" : scaling.value as PrintLayout["scaling"],
    mono: mode.value === "mono",
    dateStamp,
  };
  const total = source?.pageCount ?? 0;
  const selection = photo ? "allPages" : item?.selection ?? "allPages";
  const custom = item?.range ?? "";
  let pages = selection === "customPages" && !custom.trim()
    ? [] : parsePages(selection === "customPages" ? custom : "", total);
  if (selection === "oddPages" || selection === "evenPages") {
    pages = pages.filter((page) => page % 2 === Number(selection === "oddPages"));
  }
  if (reverse.checked) pages.reverse();
  const sheets = [];
  for (let i = 0; i < pages.length; i += layout.perSheet) sheets.push(pages.slice(i, i + layout.perSheet));
  return { sheets, layout, selected: pages.length };
}

function applyZoom() {
  const canvas = preview.querySelector("canvas");
  quick("zoom-value").textContent = `${zoom}%`;
  zoomOut.disabled = !canvas || zoom <= 50;
  zoomIn.disabled = !canvas || zoom >= 250;
  zoomFit.disabled = !canvas || zoom === 100;
  if (!canvas) return;
  const fit = Math.min(
    Math.max(1, viewport.clientWidth - 24) / canvas.width,
    Math.max(1, viewport.offsetHeight - 24) / canvas.height,
  ) * zoom / 100;
  canvas.style.width = `${Math.floor(canvas.width * fit)}px`;
  canvas.style.height = `${Math.floor(canvas.height * fit)}px`;
}

function changeZoom(value: number) {
  zoom = Math.min(250, Math.max(50, value));
  applyZoom();
  if (zoom === 100) viewport.scrollTo(0, 0);
}

function schedulePreview(delay = 70) {
  submit.disabled = true;
  clearTimeout(debounce);
  previewRender?.abort();
  const request = ++previewRequest;
  if (!dialog.open) return;
  progress.hidden = !(loading || capPending || documentSource);
  debounce = window.setTimeout(() => void renderPreview(request), delay);
}

function canPrint() {
  const count = copies.valueAsNumber;
  const validMargin = photoMode() || (margin.valueAsNumber >= 0 && margin.valueAsNumber <= 40);
  return !busy && !loading && isTauri() && Boolean(caps && printer.value && platform)
    && !presets.blocked() && Number.isInteger(count) && count >= 1 && count <= Number(copies.max) && validMargin;
}

function batchCanSubmit() {
  return files.length > 1 && canPrint() && files.some(({ status }) => status === "pending");
}

async function renderPreview(request: number) {
  const copy = quickPrintCopy[language];
  const source = documentSource;
  const { sheets, layout, selected } = settings();
  const count = sheets.length;
  const copyCount = copies.valueAsNumber;
  const validCopies = Number.isInteger(copyCount) && copyCount >= 1 && copyCount <= Number(copies.max);
  const validMargin = Number.isFinite(layout.margin) && layout.margin >= 0 && layout.margin <= 40;
  sheetIndex = Math.min(sheetIndex, Math.max(count - 1, 0));
  previous.disabled = busy || sheetIndex === 0;
  next.disabled = busy || loading || sheetIndex >= count - 1;
  const double = duplex.value !== "simplex";
  const sideLabel = count ? copy.side(sheetIndex + 1, count) : "";
  quick("side").textContent = sideLabel;
  quick("range-count").textContent = source ? copy.pageCount(source.pageCount, selected) : "";
  range.setAttribute("aria-invalid", String(Boolean(source && !count && pageSelection.value === "customPages")));
  const size = paperDimensions(layout).map(Math.round).join(" × ");
  quick("stock").textContent = count ? `${layout.paper.label || copy.defaultPaper} · ${size} mm` : "";
  const physical = double ? Math.floor(sheetIndex / 2) + 1 : sheetIndex + 1;
  const face = double ? ` · ${sheetIndex % 2 ? copy.back : copy.front}` : "";
  quick("page-map").textContent = count
    ? `${copy.sheet} ${physical}${face} · ${copy.pageList} ${sheets[sheetIndex].join(", ")}` : "";
  const chosenDriverOptions = [tray, ...(photoMode() ? [mediaType] : []), quality]
    .filter((control) => control.value).map((control) => control.selectedOptions[0]?.text ?? "").filter(Boolean);
  quick("output-meta").textContent = count
    ? [...(printMargins(layout).some((mm) => mm > 0) ? [copy.previewGuide] : []),
      ...(chosenDriverOptions.length ? [chosenDriverOptions.join(" · "), copy.driverOptions] : [])].join(" · ") : "";
  quick("summary").textContent = count && validCopies ? copy.queued(count, copyCount, double) : "";
  updateEnabled();
  if (!source || !count || !validMargin) {
    preview.replaceChildren();
    applyZoom();
    progress.hidden = !(loading || (capPending && !source));
    setStatus(previewStatus, loading ? (officeExtension(filename) ? copy.convertingOffice : copy.loading)
      : !source ? "" : !count ? pageSelection.value === "customPages" ? copy.invalidRange : copy.noMatchingPages
      : copy.invalidMargin, Boolean(source));
    submit.disabled = !batchCanSubmit();
    return;
  }
  const pages = sheets[sheetIndex];
  const key = JSON.stringify([pages, layout]);
  let canvas = previewCache.get(key);
  try {
    if (!canvas) {
      setStatus(previewStatus, copy.rendering);
      previewRender = new AbortController();
      canvas = await drawPrintSide(source, pages, layout, 850 / Math.max(...paperDimensions(layout)), true, previewRender.signal);
    }
    if (request !== previewRequest || busy) return;
    previewCache.delete(key);
    previewCache.set(key, canvas);
    if (previewCache.size > 5) previewCache.delete(previewCache.keys().next().value!);
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", sideLabel);
    if (preview.firstChild !== canvas) preview.replaceChildren(canvas);
    applyZoom();
    progress.hidden = !capPending && !loading;
    const error = !validCopies ? copy.invalidCopies
      : !isTauri() ? copy.notDesktop
      : capPending ? copy.caps
      : !printer.value ? (onlyHiddenPrinters ? messages[language].systemPrintersHidden : copy.noPrinter)
      : !caps ? copy.capsFailed : "";
    setStatus(previewStatus, error, Boolean(error && !capPending && !loading));
    submit.disabled = files.length > 1 ? !batchCanSubmit() : Boolean(error || !canPrint());
  } catch (error) {
    if (request !== previewRequest) return;
    preview.replaceChildren();
    applyZoom();
    progress.hidden = true;
    if (!busy) setStatus(previewStatus, error instanceof Error && error.message === "margins" ? copy.invalidMargin : copy.openFailed, true);
    submit.disabled = !batchCanSubmit();
  }
}

function frame(job: object, payloads: Uint8Array[]) {
  const header = new TextEncoder().encode(JSON.stringify({
    ...job, payloads: payloads.map((page) => page.byteLength),
  }));
  const result = new Uint8Array(4 + header.byteLength + payloads.reduce((sum, page) => sum + page.byteLength, 0));
  new DataView(result.buffer).setUint32(0, header.length, true);
  result.set(header, 4);
  let position = 4 + header.length;
  for (const page of payloads) {
    result.set(page, position);
    position += page.byteLength;
  }
  return result;
}

async function pushFile(item: BatchFile, source: PrintDocument) {
  const { sheets, layout } = settings(source, item);
  if (!sheets.length) throw new Error("range");
  const color = mode.value === "auto" ? "default" : mode.value;
  const job = {
    id: printer.value, title: item.file.name, paper: layout.paper.id, landscape: layout.landscape,
    copies: copies.valueAsNumber, collate: collate.checked, color, sides: duplex.value,
    tray: tray.value, quality: quality.value,
    mediaType: photoMode() ? mediaType.value : "",
  };
  const payloads: Uint8Array[] = [];
  const pdf = platform === "macos" ? await import("pdf-lib").then(({ PDFDocument }) => PDFDocument.create()) : undefined;
  const [width, height] = paperDimensions(layout).map((mm) => mm * 72 / 25.4);
  let size = 0;
  for (const side of sheets) {
    const canvas = await drawPrintSide(source, side, layout, 8);
    const encoded = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("encode")), "image/jpeg", 0.92);
    });
    canvas.width = canvas.height = 0;
    size += encoded.size;
    if (size > maxPrintBytes - 65_536) throw new Error("size");
    const bytes = new Uint8Array(await encoded.arrayBuffer());
    if (pdf) {
      pdf.addPage([width, height]).drawImage(await pdf.embedJpg(bytes), { x: 0, y: 0, width, height });
    } else {
      payloads.push(bytes);
    }
  }
  if (pdf) payloads.push(await pdf.save());
  await invoke("submit_quick_print", frame(job, payloads));
}

async function sendPrint(retry?: BatchFile) {
  if (!canPrint() || (!retry && submit.disabled)) return;
  const pending = retry ? (retry.status === "error" ? [retry] : [])
    : files.filter(({ status }) => status === "pending" || (files.length === 1 && status === "error"));
  if (!pending.length) return;
  const id = printer.value;
  const printerName = printers.find((entry) => id === entry.id)?.name ?? id;
  const copy = quickPrintCopy[language];
  busy = true;
  ++previewRequest;
  clearTimeout(debounce);
  previewRender?.abort();
  updateEnabled();
  renderBatch();
  submit.disabled = previous.disabled = next.disabled = true;
  try {
    for (const item of pending) {
      setStatus(jobStatus, `${copy.sending} ${item.file.name}`);
      const previewSource = preparedDocuments.get(item);
      let source = previewSource;
      try {
        source ??= await openPrintDocument(item.file);
        await pushFile(item, source);
        item.status = "sent";
        item.error = undefined;
      } catch (error) {
        const detail = typeof error === "object" && error !== null && "detail" in error ? error.detail : undefined;
        item.status = "error";
        item.error = error instanceof Error && error.message === "size" ? copy.size
          : error instanceof Error && error.message === "range" ? copy.invalidRange
          : !source ? copy.unreadable : typeof detail === "string" && detail ? detail : copy.failed;
      } finally {
        if (source && source !== previewSource) source.close();
      }
      renderBatch();
    }
    if (pending.some(({ status }) => status === "sent")) rememberPrinter(id);
    if (files.every(({ status }) => status === "sent")) {
      submittedJob = { id, printer: printerName, title: files.length > 1 ? copy.batchReceipt(files.length) : files[0].file.name };
      dialog.close();
    } else {
      setStatus(jobStatus, files.length > 1 ? copy.batchFailed : pending[0].error ?? copy.failed, true);
    }
  } finally {
    busy = false;
    if (dialog.open) {
      refreshPrinters();
      renderBatch();
      schedulePreview();
    }
  }
}

function acceptFiles(files: FileList | null) {
  if (busy || !files?.length) return;
  const added = Array.from(files, (file): BatchFile => ({ id: ++nextFileId, file, status: "pending", selection: "allPages", range: "" }));
  if (!dialog.open && selectedFile) {
    filesAfterClose.push(...added);
    return;
  }
  addFiles(added);
}

function addFiles(added: BatchFile[]) {
  files.push(...added);
  if (!selectedFile || files.length === added.length) void loadFile(added[0]);
  else {
    configureControls();
    renderBatch();
    schedulePreview();
  }
}

pick.addEventListener("click", () => input.click());
change.addEventListener("click", () => input.click());
input.addEventListener("change", () => { acceptFiles(input.files); input.value = ""; });
close.addEventListener("click", () => { if (!busy) dialog.close(); });
dialog.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
dialog.addEventListener("close", () => {
  ++docRequest;
  ++capsRequest;
  ++previewRequest;
  previewRender?.abort();
  previewCache.clear();
  for (const document of preparedDocuments.values()) document.close();
  preparedDocuments.clear();
  documentSource = undefined;
  selectedFile = undefined;
  files = [];
  draggingFile = undefined;
  loading = false;
  caps = undefined;
  capPending = false;
  printer.replaceChildren();
  printerOptionsKey = "";
  preview.replaceChildren();
  progress.hidden = true;
  if (submittedJob) {
    const { id, printer: name, title } = submittedJob;
    submittedJob = undefined;
    showSubmittedJob({ id, name }, title);
  } else {
    pick.focus();
  }
  if (filesAfterClose.length) {
    const added = filesAfterClose;
    filesAfterClose = [];
    addFiles(added);
  }
});
printer.addEventListener("change", () => void loadCapabilities());
retry.addEventListener("click", () => void loadCapabilities());
officeRetry.addEventListener("click", () => { if (selectedFile) void loadFile(selectedFile); });
form.addEventListener("submit", (event) => { event.preventDefault(); void sendPrint(); });
for (const control of settingControls) {
  control.addEventListener("input", () => {
    if (control === purpose) {
      mode.value = photoMode() ? "color" : "mono";
      duplex.value = photoMode() ? "simplex" : caps?.duplex[0] ?? "simplex";
      dialog.querySelector<HTMLDetailsElement>(".quick-more")!.open = photoMode();
      sheetIndex = 0;
    }
    if (control === range || control === pageSelection || control === perSheet || control === reverse) sheetIndex = 0;
    if (selectedFile && (control === range || control === pageSelection)) {
      selectedFile.range = range.value;
      selectedFile.selection = pageSelection.value;
    }
    if (documentSource) setStatus(jobStatus, "");
    schedulePreview();
  });
}
previous.addEventListener("click", () => { sheetIndex--; schedulePreview(0); });
next.addEventListener("click", () => { sheetIndex++; schedulePreview(0); });
zoomOut.addEventListener("click", () => changeZoom(zoom - 25));
zoomIn.addEventListener("click", () => changeZoom(zoom + 25));
zoomFit.addEventListener("click", () => changeZoom(100));
new ResizeObserver(applyZoom).observe(viewport);

const dropZone = quick("start");
const dropAccepted = () => !document.querySelector("dialog[open]:not(#quick-print)");
window.addEventListener("dragover", (event) => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  const allowed = !busy && dropAccepted();
  event.dataTransfer.dropEffect = allowed ? "copy" : "none";
  dropZone.classList.toggle("dragging", allowed);
});
window.addEventListener("dragleave", (event) => { if (!event.relatedTarget) dropZone.classList.remove("dragging"); });
window.addEventListener("drop", (event) => {
  if (!event.dataTransfer?.files.length) return;
  event.preventDefault();
  dropZone.classList.remove("dragging");
  if (dropAccepted()) acceptFiles(event.dataTransfer.files);
});
