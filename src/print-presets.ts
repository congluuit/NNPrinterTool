import type { Language } from "./messages";

type Field = { input: HTMLSelectElement; fingerprint?: (value: string) => string | undefined };
type Value = { value: string; fingerprint?: string };
type Preset = { name: string; values: Record<string, Value> };

const labels = {
  vi: {
    title: "Mẫu cấu hình của máy in", choose: "Chọn mẫu", none: "Cài đặt hiện tại",
    name: "Tên mẫu", save: "Lưu mẫu", remove: "Xóa mẫu",
    makeDefault: "Đặt làm mặc định", clearDefault: "Bỏ mặc định", default: "Mặc định",
    stale: "Máy in không còn hỗ trợ mục đã lưu. Hãy chọn lại", accept: "Dùng cài đặt hiện tại",
  },
  en: {
    title: "Printer presets", choose: "Choose preset", none: "Current settings",
    name: "Preset name", save: "Save preset", remove: "Delete preset",
    makeDefault: "Set as default", clearDefault: "Clear default", default: "Default",
    stale: "The printer no longer supports a saved setting. Choose again", accept: "Use current settings",
  },
};

function key(id: string) {
  return `nnprintertool.print-presets.${id}`;
}

function defaultKey(id: string) {
  return `nnprintertool.default-print-preset.${id}`;
}

function read(id: string): Preset[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key(id)) ?? "[]");
    return Array.isArray(value) ? value.filter((record): record is Preset =>
      typeof record?.name === "string" && record.name.trim() && record.values && typeof record.values === "object") : [];
  } catch {
    return [];
  }
}

export function retainPrintPresets(oldId: string, newId: string) {
  if (oldId === newId) return;
  const old = read(oldId);
  if (!old.length) return;
  const names = new Set(old.map(({ name }) => name));
  localStorage.setItem(key(newId), JSON.stringify([...old, ...read(newId).filter(({ name }) => !names.has(name))]));
  const defaultName = localStorage.getItem(defaultKey(oldId));
  if (defaultName && names.has(defaultName)) localStorage.setItem(defaultKey(newId), defaultName);
  localStorage.removeItem(key(oldId));
  localStorage.removeItem(defaultKey(oldId));
}

export function printPresets(fields: Field[], changed: () => void) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`#quick-preset${id}`)!;
  const choose = get<HTMLSelectElement>("");
  const name = get<HTMLInputElement>("-name");
  const save = get<HTMLButtonElement>("-save");
  const remove = get<HTMLButtonElement>("-delete");
  const setDefault = get<HTMLButtonElement>("-default");
  const status = get("-status");
  const accept = get<HTMLButtonElement>("-accept");
  const invalid = new Set<Field>();
  let id = "";
  let enabled = false;
  let language: Language = "vi";

  function render() {
    const copy = labels[language];
    const selected = choose.value;
    const defaultName = localStorage.getItem(defaultKey(id));
    const options = [new Option(copy.none, ""), ...read(id).map(({ name }) =>
      new Option(name === defaultName ? `${name} · ${copy.default}` : name, name))];
    const currentLabels = Array.from(choose.options, (option) => option.text);
    if (JSON.stringify(currentLabels) !== JSON.stringify(options.map((option) => option.text))) {
      choose.replaceChildren(...options);
      if (options.some(({ value }) => value === selected)) choose.value = selected;
    }
    get("s-title").textContent = copy.title;
    get("-label").textContent = copy.choose;
    get("-name-label").textContent = copy.name;
    save.textContent = copy.save;
    remove.textContent = copy.remove;
    setDefault.textContent = choose.value && choose.value === defaultName ? copy.clearDefault : copy.makeDefault;
    accept.textContent = copy.accept;
    choose.disabled = name.disabled = !enabled;
    save.disabled = !enabled || !name.value.trim() || invalid.size > 0;
    remove.disabled = setDefault.disabled = !enabled || !choose.value;
    status.hidden = accept.hidden = !invalid.size;
    accept.disabled = !enabled;
    status.textContent = invalid.size
      ? `${copy.stale}: ${[...invalid].map(({ input }) => input.labels?.[0]?.querySelector("span")?.textContent?.trim()).join(", ")}.`
      : "";
  }

  function apply(preset: Preset | undefined) {
    invalid.clear();
    name.value = preset?.name ?? "";
    if (preset) for (const field of fields) {
      const stored = preset.values[field.input.id];
      if (!stored || !Array.from(field.input.options).some(({ value }) => value === stored.value)
          || stored.fingerprint !== field.fingerprint?.(stored.value)) {
        invalid.add(field);
      } else {
        field.input.value = stored.value;
      }
    }
  }

  choose.addEventListener("change", () => {
    if (!enabled) return;
    apply(read(id).find(({ name }) => name === choose.value));
    render();
    changed();
  });
  setDefault.addEventListener("click", () => {
    if (!enabled || !choose.value) return;
    const storageKey = defaultKey(id);
    if (localStorage.getItem(storageKey) === choose.value) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey, choose.value);
    render();
  });
  name.addEventListener("input", render);
  name.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    save.click();
  });
  save.addEventListener("click", () => {
    if (!enabled || !name.value.trim() || invalid.size) return;
    const title = name.value.trim();
    const values = Object.fromEntries(fields.map(({ input, fingerprint }) =>
      [input.id, { value: input.value, fingerprint: fingerprint?.(input.value) }]));
    localStorage.setItem(key(id), JSON.stringify([...read(id).filter(({ name }) => name !== title), { name: title, values }]));
    render();
    choose.value = title;
    render();
  });
  remove.addEventListener("click", () => {
    if (!enabled || !choose.value) return;
    localStorage.setItem(key(id), JSON.stringify(read(id).filter(({ name }) => name !== choose.value)));
    if (localStorage.getItem(defaultKey(id)) === choose.value) localStorage.removeItem(defaultKey(id));
    choose.value = name.value = "";
    invalid.clear();
    render();
    changed();
  });
  accept.addEventListener("click", () => {
    invalid.clear();
    choose.value = name.value = "";
    render();
    changed();
  });
  for (const field of fields) field.input.addEventListener("input", () => {
    invalid.delete(field);
    render();
  });

  return {
    blocked: () => invalid.size > 0,
    sync(printerId: string, locale: Language, available: boolean, reset = false) {
      if (id !== printerId || reset) {
        choose.value = name.value = "";
        invalid.clear();
      }
      id = printerId;
      enabled = available;
      language = locale;
      render();
      if (reset && available) {
        const defaultName = localStorage.getItem(defaultKey(id));
        const preset = read(id).find(({ name }) => name === defaultName);
        if (!preset) return;
        choose.value = preset.name;
        apply(preset);
        if (invalid.size) choose.closest("details")!.open = true;
        render();
      }
    },
  };
}
