export type PrinterStatus = "ready" | "busy" | "offline";
export type ColorMode = "black-white" | "color";
export type PrintSides = "single" | "double";
export type PaperSize = "A4" | "Letter" | "Legal";
export type PrintQuality = "draft" | "standard" | "high";

export type Printer = {
  id: string;
  name: string;
  model: string;
  station: string;
  status: PrinterStatus;
  queue: number;
  supportsColor: boolean;
  paperSizes: PaperSize[];
  speedPpm: number;
  centsPerBlackPage: number;
  centsPerColorPage: number;
  maxCopies: number;
  capabilities: string[];
};

export type PrintJobDraft = {
  printerId: string;
  documentName: string;
  documentSize: number;
  customerName: string;
  pages: number;
  copies: number;
  colorMode: ColorMode;
  sides: PrintSides;
  paperSize: PaperSize;
  quality: PrintQuality;
  notes: string;
};

export type PrintJobEstimate = {
  billablePages: number;
  sheets: number;
  subtotalCents: number;
  serviceFeeCents: number;
  totalCents: number;
  etaMinutes: number;
  warnings: string[];
};

export type QueuedPrintJob = {
  id: string;
  status: "queued";
  submittedAt: string;
  bridgeMode: "mock" | "local-printer";
  actualPrinterName: string | null;
  printStatus: "not-sent" | "sent" | "failed";
  printMessage: string;
  savedFileName: string | null;
  draft: PrintJobDraft;
  printer: Printer;
  estimate: PrintJobEstimate;
};

export type PrintJobValidation =
  | { ok: true; data: PrintJobDraft }
  | { ok: false; error: string };

export const PAPER_SIZES: readonly PaperSize[] = ["A4", "Letter", "Legal"];
export const COLOR_MODES: readonly ColorMode[] = ["black-white", "color"];
export const PRINT_SIDES: readonly PrintSides[] = ["single", "double"];
export const PRINT_QUALITIES: readonly PrintQuality[] = [
  "draft",
  "standard",
  "high",
];

export const DEFAULT_PRINTER_ID = "epson-l360";

export const PRINTERS: Printer[] = [
  {
    id: DEFAULT_PRINTER_ID,
    name: "Shop Default Printer",
    model: "Epson L360",
    station: "Print Counter",
    status: "ready",
    queue: 0,
    supportsColor: true,
    paperSizes: ["A4", "Letter", "Legal"],
    speedPpm: 9,
    centsPerBlackPage: 10,
    centsPerColorPage: 35,
    maxCopies: 80,
    capabilities: ["Color documents", "School papers", "Forms"],
  },
  {
    id: "color-studio-backup",
    name: "Color Backup",
    model: "ImageClass C5750",
    station: "Staff Setup",
    status: "busy",
    queue: 3,
    supportsColor: true,
    paperSizes: ["A4", "Letter"],
    speedPpm: 24,
    centsPerBlackPage: 10,
    centsPerColorPage: 32,
    maxCopies: 120,
    capabilities: ["Color documents", "Reports", "Flyers"],
  },
  {
    id: "mono-bulk-backup",
    name: "Bulk Mono Backup",
    model: "LaserJet Pro M404",
    station: "Staff Setup",
    status: "ready",
    queue: 1,
    supportsColor: false,
    paperSizes: ["A4", "Letter", "Legal"],
    speedPpm: 38,
    centsPerBlackPage: 8,
    centsPerColorPage: 0,
    maxCopies: 250,
    capabilities: ["Fast black text", "Double-sided", "Bulk handouts"],
  },
];

const paperUpchargeCents: Record<PaperSize, number> = {
  A4: 0,
  Letter: 0,
  Legal: 4,
};

const qualityMultiplier: Record<PrintQuality, number> = {
  draft: 0.85,
  standard: 1,
  high: 1.25,
};

export function getPrinter(printerId: string): Printer {
  return PRINTERS.find((printer) => printer.id === printerId) ?? PRINTERS[0];
}

export function getDefaultPrinter(): Printer {
  return getPrinter(DEFAULT_PRINTER_ID);
}

export function estimatePrintJob(draft: PrintJobDraft): PrintJobEstimate {
  const printer = getPrinter(draft.printerId);
  const pages = clampInteger(draft.pages, 1, 999);
  const copies = clampInteger(draft.copies, 1, printer.maxCopies);
  const billablePages = pages * copies;
  const sheets = Math.ceil(pages / (draft.sides === "double" ? 2 : 1)) * copies;
  const colorRequested = draft.colorMode === "color";
  const pageRate = colorRequested
    ? printer.centsPerColorPage
    : printer.centsPerBlackPage;
  const duplexMultiplier = draft.sides === "double" ? 0.92 : 1;
  const subtotalCents = Math.max(
    25,
    Math.round(
      billablePages *
        (pageRate + paperUpchargeCents[draft.paperSize]) *
        qualityMultiplier[draft.quality] *
        duplexMultiplier,
    ),
  );
  const serviceFeeCents = Math.max(15, Math.round(subtotalCents * 0.05));
  const qualityDelay = draft.quality === "high" ? 4 : draft.quality === "draft" ? 0 : 2;
  const etaMinutes = Math.max(
    2,
    Math.ceil(sheets / printer.speedPpm + printer.queue * 4 + qualityDelay),
  );

  return {
    billablePages,
    sheets,
    subtotalCents,
    serviceFeeCents,
    totalCents: subtotalCents + serviceFeeCents,
    etaMinutes,
    warnings: getPrinterWarnings(printer, draft),
  };
}

export function formatMoney(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(cents / 100);
}

export function parsePrintJobDraft(input: unknown): PrintJobValidation {
  if (!isRecord(input)) {
    return { ok: false, error: "Print job payload is missing." };
  }

  const printerId = readString(input.printerId) || DEFAULT_PRINTER_ID;
  const printer = PRINTERS.find((item) => item.id === printerId);

  if (!printer) {
    return { ok: false, error: "Selected printer was not found." };
  }

  if (printer.status === "offline") {
    return { ok: false, error: `${printer.name} is currently offline.` };
  }

  const colorMode = readString(input.colorMode);
  const paperSize = readString(input.paperSize);
  const sides = readString(input.sides);
  const quality = readString(input.quality);
  const pages = readInteger(input.pages);
  const copies = readInteger(input.copies);
  const documentName = readString(input.documentName).trim();

  if (!documentName) {
    return { ok: false, error: "Add a document before sending the job." };
  }

  if (!isColorMode(colorMode)) {
    return { ok: false, error: "Choose a valid color mode." };
  }

  if (colorMode === "color" && !printer.supportsColor) {
    return { ok: false, error: `${printer.name} only accepts black and white jobs.` };
  }

  if (!isPaperSize(paperSize) || !printer.paperSizes.includes(paperSize)) {
    return { ok: false, error: `${printer.name} does not support that paper size.` };
  }

  if (!isPrintSides(sides)) {
    return { ok: false, error: "Choose a valid side setting." };
  }

  if (!isPrintQuality(quality)) {
    return { ok: false, error: "Choose a valid print quality." };
  }

  if (!Number.isInteger(pages) || pages < 1 || pages > 999) {
    return { ok: false, error: "Page count must be between 1 and 999." };
  }

  if (!Number.isInteger(copies) || copies < 1 || copies > printer.maxCopies) {
    return {
      ok: false,
      error: `Copy count must be between 1 and ${printer.maxCopies}.`,
    };
  }

  return {
    ok: true,
    data: {
      printerId,
      documentName,
      documentSize: Math.max(0, readInteger(input.documentSize, 0)),
      customerName: readString(input.customerName).trim() || "Walk-in customer",
      pages,
      copies,
      colorMode,
      sides,
      paperSize,
      quality,
      notes: readString(input.notes).trim().slice(0, 240),
    },
  };
}

function getPrinterWarnings(printer: Printer, draft: PrintJobDraft): string[] {
  const warnings: string[] = [];

  if (printer.status === "busy") {
    warnings.push("Printer has jobs ahead in the queue.");
  }

  if (printer.status === "offline") {
    warnings.push("Printer is offline.");
  }

  if (draft.colorMode === "color" && !printer.supportsColor) {
    warnings.push("Color is not available on this printer.");
  }

  if (!printer.paperSizes.includes(draft.paperSize)) {
    warnings.push("Paper size is not loaded on this printer.");
  }

  return warnings;
}

function clampInteger(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value || min)));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function readInteger(value: unknown, fallback = Number.NaN): number {
  if (typeof value === "number") {
    return Math.trunc(value);
  }

  if (typeof value === "string" && value.trim()) {
    return Math.trunc(Number(value));
  }

  return fallback;
}

function isColorMode(value: string): value is ColorMode {
  return (COLOR_MODES as readonly string[]).includes(value);
}

function isPaperSize(value: string): value is PaperSize {
  return (PAPER_SIZES as readonly string[]).includes(value);
}

function isPrintSides(value: string): value is PrintSides {
  return (PRINT_SIDES as readonly string[]).includes(value);
}

function isPrintQuality(value: string): value is PrintQuality {
  return (PRINT_QUALITIES as readonly string[]).includes(value);
}
