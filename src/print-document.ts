import { invoke } from "@tauri-apps/api/core";

export const maxPrintPages = 150;
export const maxPrintBytes = 96 * 1024 * 1024;

export function officeExtension(name: string) {
  return /\.(docx?|xlsx?|pptx?)$/i.exec(name)?.[1].toLowerCase();
}

async function officePdf(file: File, extension: string): Promise<Uint8Array> {
  const suffix = new TextEncoder().encode(extension);
  const payload = new Uint8Array(suffix.length + 1 + file.size);
  payload.set(suffix);
  payload.set(new Uint8Array(await file.arrayBuffer()), suffix.length + 1);
  const pdf = await invoke<ArrayBuffer | number[]>("convert_office_document", payload);
  return pdf instanceof ArrayBuffer ? new Uint8Array(pdf) : Uint8Array.from(pdf);
}

export type PageSource = {
  width: number;
  height: number;
  draw: (canvas: HTMLCanvasElement, signal?: AbortSignal) => Promise<void>;
};

export type PrintDocument = {
  pageCount: number;
  getPage: (page: number) => Promise<PageSource>;
  close: () => void;
};

export type Paper = {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
  marginsMm?: [number, number, number, number] | null;
};

export type PrintLayout = {
  paper: Paper;
  landscape: boolean;
  margin: number;
  perSheet: number;
  scaling: "fit" | "actual" | "fill";
  mono: boolean;
  dateStamp?: string;
};

const commonPapers = [[210, 297], [148, 210], [216, 279], [297, 420], [216, 356], [102, 152], [127, 178], [203, 254], [105, 148]];

export function paperRank(paper: Paper) {
  const [short, long] = [paper.widthMm, paper.heightMm].sort((a, b) => a - b);
  const index = commonPapers.findIndex(([w, h]) => Math.abs(w - short) <= 3 && Math.abs(h - long) <= 3);
  return index < 0 ? commonPapers.length : index;
}

export function parsePages(range: string, count: number) {
  if (!range.trim()) return Array.from({ length: count }, (_, i) => i + 1);
  const pages = new Set<number>();
  for (const part of range.split(",")) {
    const match = /^(\d+)\s*(?:[-–—]\s*(\d+))?$/.exec(part.trim());
    if (!match) return [];
    const first = Number(match[1]);
    const last = Number(match[2] ?? match[1]);
    if (first < 1 || last > count || last < first) return [];
    for (let page = first; page <= last; page++) pages.add(page);
  }
  return [...pages];
}

export async function openPrintDocument(file: File): Promise<PrintDocument> {
  if (!file.size) throw new Error("document");
  if (file.size > maxPrintBytes) throw new Error("size");
  const office = officeExtension(file.name);
  if (office || /\.pdf$/i.test(file.name)) {
    const [pdf, worker, data] = await Promise.all([
      import("pdfjs-dist/legacy/build/pdf.mjs"),
      import("pdfjs-dist/legacy/build/pdf.worker.mjs?url"),
      office ? officePdf(file, office)
        : file.arrayBuffer().then((bytes) => new Uint8Array(bytes)),
    ]);
    pdf.GlobalWorkerOptions.workerSrc = worker.default;
    const assetRoot = new URL("pdf/", document.baseURI).href;
    const task = pdf.getDocument({
      data,
      cMapUrl: assetRoot + "cmaps/",
      standardFontDataUrl: assetRoot + "standard_fonts/",
      wasmUrl: assetRoot + "wasm/",
      iccUrl: assetRoot + "iccs/",
    });
    const doc = await task.promise.catch((error) => {
      void task.destroy().catch(() => {});
      throw error;
    });
    if (doc.numPages > maxPrintPages) {
      void task.destroy().catch(() => {});
      throw new Error("size");
    }
    return {
      pageCount: doc.numPages,
      close: () => { void task.destroy().catch(() => {}); },
      getPage: async (number) => {
        const page = await doc.getPage(number);
        const natural = page.getViewport({ scale: 1 });
        return {
          width: natural.width,
          height: natural.height,
          draw: async (canvas, signal) => {
            signal?.throwIfAborted();
            const viewport = page.getViewport({ scale: canvas.width / natural.width });
            const render = page.render({ canvas, viewport });
            const abort = () => render.cancel();
            signal?.addEventListener("abort", abort, { once: true });
            try {
              await render.promise;
            } finally {
              signal?.removeEventListener("abort", abort);
            }
          },
        };
      },
    };
  }
  if (/\.(png|jpe?g|webp|bmp)$/i.test(file.name)) {
    const image = await createImageBitmap(file, { imageOrientation: "from-image" });
    return {
      pageCount: 1,
      close: () => image.close(),
      getPage: async () => ({
        width: image.width * 0.75,
        height: image.height * 0.75,
        draw: async (canvas) => {
          canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
        },
      }),
    };
  }
  if (!/\.txt$/i.test(file.name)) throw new Error("format");
  if (file.size > 1024 * 1024) throw new Error("size");
  const contents = (await file.text()).replace(/\t/g, "    ");
  const lines = contents.split(/\r\n?|\n/).flatMap((line) => line.match(/.{1,84}/gu) ?? [""]);
  const pageCount = Math.ceil(lines.length / 55);
  if (pageCount > maxPrintPages) throw new Error("size");
  return {
    pageCount,
    close: () => {},
    getPage: async (number) => ({
      width: 555,
      height: 780,
      draw: async (canvas) => {
        const ctx = canvas.getContext("2d")!;
        ctx.scale(canvas.width / 555, canvas.height / 780);
        ctx.fillStyle = "#222";
        ctx.font = "10.4px monospace";
        ctx.textBaseline = "top";
        lines.slice((number - 1) * 55, number * 55).forEach((line, i) => ctx.fillText(line, 2, 5 + i * 14));
      },
    }),
  };
}

export function paperDimensions(layout: PrintLayout): [number, number] {
  const { widthMm, heightMm } = layout.paper;
  return layout.landscape ? [heightMm, widthMm] : [widthMm, heightMm];
}

export function printMargins(layout: PrintLayout) {
  const [top, right, bottom, left] = layout.paper.marginsMm ?? [0, 0, 0, 0];
  const hardware = layout.landscape ? [right, bottom, left, top] : [top, right, bottom, left];
  return hardware.map((margin) => Math.max(margin, layout.margin));
}

export async function drawPrintSide(
  source: PrintDocument,
  pages: number[],
  layout: PrintLayout,
  pixelsPerMm: number,
  showGuides = false,
  signal?: AbortSignal,
): Promise<HTMLCanvasElement> {
  const [width, height] = paperDimensions(layout);
  const canvas = document.createElement("canvas");
  const density = Math.min(pixelsPerMm, 4000 / Math.max(width, height));
  canvas.width = Math.max(1, Math.round(width * density));
  canvas.height = Math.max(1, Math.round(height * density));
  const ctx = canvas.getContext("2d", { alpha: false, willReadFrequently: layout.mono })!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const [top, right, bottom, left] = printMargins(layout).map((mm) => mm * density);
  const columns = layout.perSheet === 1 ? 1 : layout.perSheet === 2 && !layout.landscape ? 1 : 2;
  const rows = Math.ceil(layout.perSheet / columns);
  const gap = layout.perSheet === 1 ? 0 : 4 * density;
  const cellW = (canvas.width - left - right - (columns - 1) * gap) / columns;
  const cellH = (canvas.height - top - bottom - (rows - 1) * gap) / rows;
  if (cellW < 1 || cellH < 1) throw new Error("margins");
  for (const [index, pageNumber] of pages.entries()) {
    signal?.throwIfAborted();
    const page = await source.getPage(pageNumber);
    signal?.throwIfAborted();
    const x = left + index % columns * (cellW + gap);
    const y = top + Math.floor(index / columns) * (cellH + gap);
    const xScale = cellW / page.width;
    const yScale = cellH / page.height;
    const scale = layout.scaling === "fill" ? Math.max(xScale, yScale)
      : layout.scaling === "actual" ? density * 25.4 / 72 : Math.min(xScale, yScale);
    const drawW = page.width * scale;
    const drawH = page.height * scale;
    const renderScale = Math.min(1, 4000 / Math.max(drawW, drawH));
    const temp = document.createElement("canvas");
    temp.width = Math.max(1, Math.ceil(drawW * renderScale));
    temp.height = Math.max(1, Math.ceil(drawH * renderScale));
    try {
      await page.draw(temp, signal);
      signal?.throwIfAborted();
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, cellW, cellH);
      ctx.clip();
      ctx.drawImage(temp, x + (cellW - drawW) / 2, y + (cellH - drawH) / 2, drawW, drawH);
      ctx.restore();
    } finally {
      temp.width = temp.height = 0;
    }
  }
  if (layout.dateStamp) {
    const text = layout.dateStamp;
    const size = Math.max(12, 3.5 * density);
    const padding = size * 0.45;
    ctx.font = `600 ${size}px system-ui`;
    ctx.textBaseline = "top";
    const textWidth = ctx.measureText(text).width;
    const x = canvas.width - right - textWidth - 3 * padding;
    const y = canvas.height - bottom - size - 3 * padding;
    ctx.fillStyle = "rgba(0,0,0,0.64)";
    ctx.fillRect(x, y, textWidth + 2 * padding, size + 2 * padding);
    ctx.fillStyle = "#fff";
    ctx.fillText(text, x + padding, y + padding);
  }
  if (layout.mono) {
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    for (let index = 0; index < image.data.length; index += 4) {
      const gray = image.data[index] * 0.2126 + image.data[index + 1] * 0.7152 + image.data[index + 2] * 0.0722;
      image.data[index] = image.data[index + 1] = image.data[index + 2] = gray;
    }
    ctx.putImageData(image, 0, 0);
  }
  if (showGuides && (top || right || bottom || left)) {
    ctx.strokeStyle = "rgba(16,86,74,0.72)";
    ctx.lineWidth = 1.1;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(left + 1, top + 1, canvas.width - left - right - 2, canvas.height - top - bottom - 2);
  }
  return canvas;
}
