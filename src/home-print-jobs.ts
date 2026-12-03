import { invoke, isTauri } from "@tauri-apps/api/core";
import { jobCopy } from "./job-messages";
import type { Language } from "./messages";
import { jobActionError, requestJobAction, type Job } from "./print-jobs";

type Printer = { id: string; name: string };
type Queue = {
  printer: Printer;
  jobs: Job[];
  ready: boolean;
  reading: boolean;
  readAgain: boolean;
  readError: boolean;
  result: string;
  failedAction: boolean;
  revision: number;
};

const panel = document.querySelector<HTMLElement>("#home-print-queue")!;
const heading = document.querySelector<HTMLElement>("#home-jobs-title")!;
const refreshButton = document.querySelector<HTMLButtonElement>("#home-jobs-refresh")!;
const notice = document.querySelector<HTMLElement>("#home-jobs-notice")!;
const counts = document.querySelector<HTMLElement>("#home-jobs-counts")!;
const list = document.querySelector<HTMLElement>("#home-jobs-list")!;
const desktop = isTauri();
const queues = new Map<string, Queue>();
const pending = new Set<string>();
let confirmation: string | undefined;
let receipt: { title: string; printer: string } | undefined;
let language: Language = "vi";
const stateIcons = { printing: "▶", waiting: "◷", held: "Ⅱ", error: "!" } as const;
let summaryKey = "";

function queueFor(printer: Printer) {
  let queue = queues.get(printer.id);
  if (!queue) {
    queue = { printer, jobs: [], ready: false, reading: false, readAgain: false, readError: false, result: "", failedAction: false, revision: 0 };
    queues.set(printer.id, queue);
  } else {
    queue.printer = printer;
  }
  return queue;
}

export function updateHomePrinters(printers: Printer[]) {
  const installed = new Set(printers.map(({ id }) => id));
  for (const id of queues.keys()) {
    if (!installed.has(id)) queues.delete(id);
  }
  for (const printer of printers) queueFor(printer);
  render();
  refreshAll();
}

export function renderHomeJobs(locale: Language) {
  language = locale;
  render();
}

export function showSubmittedJob(printer: Printer, title: string) {
  receipt = { printer: printer.name, title };
  const queue = queueFor(printer);
  render();
  heading.focus();
  void readQueue(queue, true);
}

function identity(queue: Queue, job: Job) {
  return JSON.stringify([queue.printer.id, job.id, job.submitted, job.title]);
}

async function readQueue(queue: Queue, immediate = false) {
  if (queues.get(queue.printer.id) !== queue) return;
  if (queue.reading) {
    queue.readAgain ||= immediate;
    return;
  }
  queue.reading = true;
  const revision = queue.revision;
  let changed = !queue.ready;
  try {
    const jobs = await invoke<Job[]>("list_print_jobs", { id: queue.printer.id });
    if (queues.get(queue.printer.id) !== queue || revision !== queue.revision) return;
    changed ||= queue.readError || JSON.stringify(jobs) !== JSON.stringify(queue.jobs);
    if (confirmation && queue.jobs.some((job) => identity(queue, job) === confirmation)
        && !jobs.some((job) => identity(queue, job) === confirmation)) confirmation = undefined;
    queue.jobs = jobs;
    queue.readError = false;
  } catch {
    if (queues.get(queue.printer.id) !== queue || revision !== queue.revision) return;
    changed ||= !queue.readError;
    queue.readError = true;
  } finally {
    queue.reading = false;
    queue.ready = true;
    if (queues.get(queue.printer.id) === queue) {
      if (changed) render();
      if (queue.readAgain) {
        queue.readAgain = false;
        void readQueue(queue);
      }
    }
  }
}

function refreshAll() {
  if (!desktop || document.hidden) return;
  for (const queue of queues.values()) void readQueue(queue);
}

async function cancel(queue: Queue, job: Job) {
  const key = identity(queue, job);
  if (pending.has(key)) return;
  pending.add(key);
  confirmation = undefined;
  queue.result = "";
  queue.failedAction = false;
  render();
  heading.focus({ preventScroll: true });
  try {
    await requestJobAction(queue.printer.id, job, "cancel");
    queue.result = jobCopy[language].canceled;
    queue.revision++;
    queue.jobs = queue.jobs.filter((current) => identity(queue, current) !== key);
  } catch (error) {
    queue.result = jobActionError(language, error, jobCopy[language].changeFailed);
    queue.failedAction = true;
  } finally {
    pending.delete(key);
    render();
    void readQueue(queue, true);
  }
}

function element(tag: "p" | "h3" | "strong" | "span", text: string) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function stateBadge(state: Job["status"], count?: number) {
  const badge = element("span", "");
  badge.className = "home-job-state";
  badge.dataset.status = state;
  const icon = element("span", stateIcons[state]);
  icon.className = "home-job-icon";
  icon.setAttribute("aria-hidden", "true");
  const label = jobCopy[language][state];
  badge.append(icon, count == null ? label : `${count} · ${label}`);
  return badge;
}

function renderCounts() {
  const total = { printing: 0, waiting: 0, held: 0, error: 0 };
  for (const queue of queues.values()) {
    if (queue.readError) continue;
    for (const job of queue.jobs) total[job.status]++;
  }
  const key = JSON.stringify([language, total]);
  if (key === summaryKey) return;
  summaryKey = key;
  counts.replaceChildren(stateBadge("printing", total.printing), stateBadge("waiting", total.waiting));
  for (const state of ["held", "error"] as const) {
    if (total[state]) counts.append(stateBadge(state, total[state]));
  }
}

function jobButton(key: string, label: string, name: string, suffix: string, action: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = label;
  button.dataset.queueControl = key + suffix;
  button.setAttribute("aria-label", `${label} · ${name}`);
  button.disabled = pending.has(key);
  button.addEventListener("click", action);
  return button;
}

function focusControl(key: string) {
  Array.from(list.querySelectorAll<HTMLButtonElement>("[data-queue-control]"))
    .find((button) => button.dataset.queueControl === key)?.focus({ preventScroll: true });
}

function renderJob(queue: Queue, job: Job) {
  const copy = jobCopy[language];
  const key = identity(queue, job);
  const name = job.title || copy.unnamed;
  const row = document.createElement("li");
  const information = document.createElement("div");
  information.append(element("strong", name), stateBadge(job.status));
  const actions = document.createElement("div");
  actions.className = "job-actions";
  if (confirmation === key) {
    const warning = element("p", copy.cancelWarning);
    warning.className = "home-job-warning";
    actions.append(warning,
      jobButton(key, copy.confirm, name, "confirm", () => void cancel(queue, job)),
      jobButton(key, copy.back, name, "back", () => {
        confirmation = undefined;
        render();
        focusControl(key + "cancel");
      }));
  } else {
    actions.append(jobButton(key, copy.cancel, name, "cancel", () => {
      confirmation = key;
      render();
      focusControl(key + "confirm");
    }));
  }
  row.append(information, actions);
  return row;
}

function render() {
  const copy = jobCopy[language];
  panel.hidden = !desktop || (!queues.size && !receipt);
  heading.textContent = copy.queue;
  refreshButton.textContent = copy.refresh;
  const message = receipt ? copy.submitted(receipt.title, receipt.printer) : "";
  if (notice.textContent !== message) notice.textContent = message;
  notice.hidden = !receipt;
  renderCounts();
  const focused = (document.activeElement as HTMLElement | null)?.dataset.queueControl;
  const groups = [...queues.values()].filter((queue) => queue.jobs.length || queue.readError || queue.result);
  list.replaceChildren();
  if (!groups.length) {
    const message = element("p", [...queues.values()].some((queue) => !queue.ready) ? copy.loading : copy.empty);
    message.className = "panel-message";
    list.append(message);
  }
  for (const queue of groups) {
    const group = document.createElement("div");
    group.className = "home-job-group";
    group.append(element("h3", queue.printer.name));
    if (queue.readError || queue.result) {
      const message = element("p", [queue.result, queue.readError ? copy.readFailed : ""].filter(Boolean).join(" "));
      message.classList.toggle("error", queue.readError || queue.failedAction);
      message.setAttribute("role", "status");
      group.append(message);
    }
    const jobs = document.createElement("ul");
    jobs.className = "home-job-list";
    jobs.append(...queue.jobs.map((job) => renderJob(queue, job)));
    group.append(jobs);
    list.append(group);
  }
  if (focused) focusControl(focused);
}

refreshButton.addEventListener("click", refreshAll);
if (desktop) {
  window.addEventListener("focus", refreshAll);
  document.addEventListener("visibilitychange", refreshAll);
  window.setInterval(refreshAll, 2_500);
}
