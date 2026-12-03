import { invoke } from "@tauri-apps/api/core";
import type { Language } from "./messages";
import { jobCopy } from "./job-messages";

export type Job = { id: number; title: string; submitted: string; status: "waiting" | "printing" | "held" | "error" };
type Action = "resume" | "cancel";
type Queue = {
  id: string;
  language: Language;
  jobs: Job[];
  busy: boolean;
  confirmation?: Job;
};

const panel = document.querySelector<HTMLDetailsElement>("#manage-jobs")!;
const title = document.querySelector<HTMLElement>("#jobs-title")!;
const refreshButton = document.querySelector<HTMLButtonElement>("#jobs-refresh")!;
const status = document.querySelector<HTMLElement>("#jobs-status")!;
const list = document.querySelector<HTMLUListElement>("#jobs-list")!;
let queue: Queue | undefined;

export function prepareJobs(id: string, language: Language) {
  queue = { id, language, jobs: [], busy: false };
  panel.open = false;
  title.textContent = jobCopy[language].queue;
  refreshButton.textContent = jobCopy[language].refresh;
  status.textContent = "";
  status.classList.remove("error");
  render(queue);
}

export function closeJobs() {
  queue = undefined;
  panel.open = false;
}

export function refreshOpenJobs() {
  if (panel.open && queue && !queue.busy) void refresh(queue);
}

async function refresh(current: Queue, message?: string) {
  current.busy = true;
  current.confirmation = undefined;
  showStatus(jobCopy[current.language].loading);
  render(current);
  try {
    const jobs = await invoke<Job[]>("list_print_jobs", { id: current.id });
    if (queue !== current) return;
    current.jobs = jobs;
    const empty = jobs.length ? "" : jobCopy[current.language].empty;
    showStatus([message, empty].filter(Boolean).join(" "));
  } catch (error) {
    if (queue !== current) return;
    current.jobs = [];
    showError(current, error, jobCopy[current.language].readFailed);
  } finally {
    current.busy = false;
    if (queue === current) render(current);
  }
}

async function manage(current: Queue, job: Job, action: Action) {
  if (current.busy) return;
  current.busy = true;
  current.confirmation = undefined;
  showStatus("");
  render(current);
  try {
    await requestJobAction(current.id, job, action);
  } catch (error) {
    if (queue !== current) return;
    current.busy = false;
    showError(current, error, jobCopy[current.language].changeFailed);
    render(current);
    return;
  }
  if (queue !== current) return;
  const copy = jobCopy[current.language];
  await refresh(current, action === "cancel" ? copy.canceled : copy.resumed);
  if (queue === current && panel.open) refreshButton.focus();
}

export function requestJobAction(id: string, job: Job, action: Action) {
  return invoke("manage_print_job", { id, jobId: job.id, submitted: job.submitted, title: job.title, action });
}

function showStatus(message: string, error = false) {
  status.classList.toggle("error", error);
  status.textContent = message;
}

function showError(current: Queue, error: unknown, fallback: string) {
  showStatus(jobActionError(current.language, error, fallback), true);
}

export function jobActionError(language: Language, error: unknown, fallback: string) {
  const copy = jobCopy[language];
  const code = typeof error === "object" && error && "code" in error ? error.code : undefined;
  const detail = typeof error === "object" && error && "detail" in error && typeof error.detail === "string" ? error.detail : "";
  if (code === "permissionDenied") return copy.permission;
  if (code === "jobNotFound" || code === "jobNotHeld" || code === "notFound") return copy.stale;
  return [fallback, detail].filter(Boolean).join(" ");
}

function render(current: Queue) {
  const copy = jobCopy[current.language];
  refreshButton.setAttribute("aria-disabled", String(current.busy));
  list.replaceChildren(...current.jobs.map((job) => {
    const item = document.createElement("li");
    const name = document.createElement("strong");
    const state = document.createElement("p");
    const actions = document.createElement("div");
    const jobName = job.title || copy.unnamed;
    name.textContent = jobName;
    state.textContent = copy[job.status];
    actions.className = "job-actions";
    if (current.confirmation === job) {
      actions.append(
        button(current, copy.confirm, jobName, () => void manage(current, job, "cancel")),
        button(current, copy.back, jobName, () => {
          current.confirmation = undefined;
          render(current);
          list.querySelector<HTMLButtonElement>(`[data-cancel-job="${job.id}"]`)?.focus();
        }),
      );
    } else {
      if (job.status === "held") actions.append(button(current, copy.resume, jobName, () => void manage(current, job, "resume")));
      const cancel = button(current, copy.cancel, jobName, () => {
        current.confirmation = job;
        render(current);
        list.querySelector<HTMLButtonElement>(`[data-job="${job.id}"] button`)?.focus();
      });
      cancel.dataset.cancelJob = String(job.id);
      actions.append(cancel);
    }
    item.dataset.job = String(job.id);
    item.append(name, state, actions);
    return item;
  }));
}

function button(current: Queue, label: string, job: string, action: () => void) {
  const control = document.createElement("button");
  control.type = "button";
  control.textContent = label;
  control.setAttribute("aria-label", `${label}: ${job}`);
  control.setAttribute("aria-disabled", String(current.busy));
  control.addEventListener("click", () => {
    if (!current.busy) action();
  });
  return control;
}

panel.addEventListener("toggle", () => {
  if (panel.open) refreshOpenJobs();
});
refreshButton.addEventListener("click", refreshOpenJobs);
