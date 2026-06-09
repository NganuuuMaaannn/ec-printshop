import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const HOST = "127.0.0.1";
const PORT = Number(process.env.PRINTSHOP_AGENT_PORT ?? 17777);
const PRINT_JOB_DIR = path.join(process.cwd(), ".print-jobs");
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
const DEFAULT_PRINTER_ID = "epson-l360";

const printerProfile = {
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
};

const paperUpchargeCents = {
  A4: 0,
  Letter: 0,
  Legal: 4,
};

const qualityMultiplier = {
  draft: 0.85,
  standard: 1,
  high: 1.25,
};

const server = createServer(async (request, response) => {
  try {
    if (!isAllowedOrigin(request.headers.origin)) {
      sendJson(request, response, 403, {
        error: "This origin is not allowed to use the local print agent.",
      });
      return;
    }

    if (request.method === "OPTIONS") {
      sendEmpty(request, response, 204);
      return;
    }

    const url = new URL(request.url ?? "/", `http://${HOST}:${PORT}`);

    if (request.method === "GET" && url.pathname === "/health") {
      const discovery = await discoverLocalPrinters();
      const pdfPrintEngine = await getPdfPrintEngine();

      sendJson(request, response, 200, {
        ok: true,
        name: "EC Printshop Local Agent",
        version: "1.0.0",
        shopProfile: printerProfile,
        discovery,
        pdfPrintEngine,
      });
      return;
    }

    if (request.method === "GET" && url.pathname === "/printers") {
      const discovery = await discoverLocalPrinters();
      const pdfPrintEngine = await getPdfPrintEngine();

      sendJson(request, response, 200, {
        shopProfile: printerProfile,
        discovery,
        pdfPrintEngine,
      });
      return;
    }

    if (request.method === "POST" && url.pathname === "/print-jobs") {
      const job = await createAndPrintJob(request);

      sendJson(request, response, 201, { job });
      return;
    }

    sendJson(request, response, 404, { error: "Local print agent route not found." });
  } catch (error) {
    sendJson(request, response, 500, {
      error: error instanceof Error ? error.message : "Local print agent failed.",
    });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`EC Printshop local agent is running at http://${HOST}:${PORT}`);
  console.log("Keep this window open while using the deployed kiosk site.");
});

async function createAndPrintJob(incomingRequest) {
  const formData = await readFormData(incomingRequest);
  const jobValue = formData.get("job");
  const fileValue = formData.get("file");

  if (typeof jobValue !== "string") {
    throw new Error("Print settings are missing.");
  }

  if (!isUploadedFile(fileValue)) {
    throw new Error("Uploaded file is missing.");
  }

  const rawDraft = JSON.parse(jobValue);
  const draft = parsePrintJobDraft({
    ...rawDraft,
    documentName: fileValue.name,
    documentSize: fileValue.size,
  });
  const jobId = createJobId();
  const discovery = await discoverLocalPrinters();
  const actualPrinterName = discovery.selectedPrinter?.name ?? null;
  const storedFile = await saveUploadedPrintFile(jobId, fileValue);
  const printResult = await printLocalFile(storedFile.filePath, actualPrinterName, draft);

  return {
    id: jobId,
    status: "queued",
    submittedAt: new Date().toISOString(),
    bridgeMode: actualPrinterName ? "local-printer" : "mock",
    actualPrinterName,
    printStatus: printResult.ok ? "sent" : "failed",
    printMessage: printResult.message,
    savedFileName: storedFile.fileName,
    draft,
    printer: printerProfile,
    estimate: estimatePrintJob(draft),
  };
}

async function readFormData(incomingRequest) {
  const body =
    incomingRequest.method === "GET" || incomingRequest.method === "HEAD"
      ? undefined
      : Readable.toWeb(incomingRequest);
  const webRequest = new Request(`http://${HOST}:${PORT}${incomingRequest.url}`, {
    method: incomingRequest.method,
    headers: incomingRequest.headers,
    body,
    duplex: "half",
  });

  return webRequest.formData();
}

function isUploadedFile(value) {
  return (
    value &&
    typeof value === "object" &&
    typeof value.name === "string" &&
    typeof value.size === "number" &&
    typeof value.arrayBuffer === "function" &&
    value.size > 0
  );
}

async function saveUploadedPrintFile(jobId, file) {
  if (file.size > MAX_UPLOAD_BYTES) {
    throw new Error("File is too large. Maximum upload size is 50 MB.");
  }

  const fileName = sanitizeFileName(file.name);
  const jobDir = path.join(PRINT_JOB_DIR, jobId);
  const filePath = path.join(jobDir, fileName);
  const fileBuffer = Buffer.from(await file.arrayBuffer());

  await mkdir(jobDir, { recursive: true });
  await writeFile(filePath, fileBuffer);

  return {
    fileName,
    filePath,
    size: file.size,
    type: file.type || "application/octet-stream",
  };
}

async function discoverLocalPrinters() {
  const configuredName = readConfiguredPrinterName();

  if (process.platform !== "win32") {
    return {
      supported: false,
      configuredName,
      selectedPrinter: null,
      printers: [],
      error: "Printer discovery is currently implemented for Windows.",
    };
  }

  try {
    const printers = await readWindowsPrinters();

    return {
      supported: true,
      configuredName,
      selectedPrinter: chooseLocalPrinter(printers, configuredName),
      printers,
      error: null,
    };
  } catch (error) {
    return {
      supported: true,
      configuredName,
      selectedPrinter: null,
      printers: [],
      error: error instanceof Error ? error.message : "Could not read local printers.",
    };
  }
}

async function readWindowsPrinters() {
  try {
    return await readWindowsPrintersWithCommand(
      "Get-Printer | Select-Object Name,DriverName,PortName,PrinterStatus,Default | ConvertTo-Json -Depth 2",
    );
  } catch (primaryError) {
    try {
      return await readWindowsPrintersWithCommand(registryPrinterScript);
    } catch (fallbackError) {
      const primaryMessage =
        primaryError instanceof Error ? primaryError.message : "Get-Printer failed.";
      const fallbackMessage =
        fallbackError instanceof Error
          ? fallbackError.message
          : "Registry printer discovery failed.";

      throw new Error(`${primaryMessage}\n${fallbackMessage}`);
    }
  }
}

async function readWindowsPrintersWithCommand(command) {
  const { stdout } = await execFileAsync("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    command,
  ]);
  const parsed = JSON.parse(stdout || "[]");
  const records = Array.isArray(parsed) ? parsed : [parsed];

  return records.map(normalizeWindowsPrinter).filter(Boolean);
}

function chooseLocalPrinter(printers, configuredName) {
  if (printers.length === 0) {
    return null;
  }

  if (configuredName) {
    const exactMatch = printers.find(
      (printer) =>
        printer.name.toLocaleLowerCase() === configuredName.toLocaleLowerCase(),
    );

    if (exactMatch) {
      return exactMatch;
    }

    const partialMatch = printers.find((printer) =>
      printer.name.toLocaleLowerCase().includes(configuredName.toLocaleLowerCase()),
    );

    if (partialMatch) {
      return partialMatch;
    }
  }

  return (
    printers.find(
      (printer) => printer.available && printer.isDefault && !isVirtualPrinter(printer),
    ) ??
    printers.find(
      (printer) =>
        printer.available &&
        !isVirtualPrinter(printer) &&
        printer.name.toLocaleLowerCase().includes("epson"),
    ) ??
    printers.find((printer) => printer.available && !isVirtualPrinter(printer)) ??
    null
  );
}

function normalizeWindowsPrinter(printer) {
  const name = readString(printer.Name);

  if (!name) {
    return null;
  }

  const status = readString(printer.PrinterStatus) || "Unknown";

  return {
    name,
    driverName: readString(printer.DriverName),
    portName: readString(printer.PortName),
    status,
    isDefault: printer.Default === true || printer.Default === "true",
    available: !["offline", "error", "not available"].includes(
      status.toLocaleLowerCase(),
    ),
  };
}

async function printLocalFile(filePath, printerName, draft) {
  if (process.platform !== "win32") {
    return {
      ok: false,
      mode: "unsupported",
      message: "Automatic printing is currently implemented for Windows only.",
    };
  }

  if (!printerName) {
    return {
      ok: false,
      mode: "missing-printer",
      message: "No local printer was found.",
    };
  }

  if (isVirtualPrinterName(printerName)) {
    return {
      ok: false,
      mode: "missing-printer",
      message: "Only a virtual printer was found. Install or select a real printer first.",
    };
  }

  if (path.extname(filePath).toLocaleLowerCase() === ".pdf") {
    return printPdfWithSumatra(filePath, printerName, draft);
  }

  return printWithWindowsShell(filePath, printerName);
}

async function printPdfWithSumatra(filePath, printerName, draft) {
  const sumatraPath = await findSumatraPdfPath();

  if (!sumatraPath) {
    return {
      ok: false,
      mode: "sumatra-pdf",
      message:
        "PDF automatic printing needs SumatraPDF. Install SumatraPDF or set PRINTSHOP_SUMATRA_PATH to SumatraPDF.exe.",
    };
  }

  try {
    await execFileAsync(
      sumatraPath,
      [
        "-silent",
        "-print-settings",
        buildSumatraPrintSettings(draft),
        "-print-to",
        printerName,
        filePath,
      ],
      { timeout: 60000 },
    );

    return {
      ok: true,
      mode: "sumatra-pdf",
      message: `PDF print command sent to ${printerName}.`,
    };
  } catch (error) {
    return {
      ok: false,
      mode: "sumatra-pdf",
      message:
        error instanceof Error
          ? error.message
          : "SumatraPDF could not start the print command.",
    };
  }
}

async function printWithWindowsShell(filePath, printerName) {
  try {
    await execFileAsync(
      "powershell.exe",
      [
        "-NoProfile",
        "-ExecutionPolicy",
        "Bypass",
        "-Command",
        windowsPrintScript,
      ],
      {
        timeout: 30000,
        env: {
          ...process.env,
          PRINTSHOP_FILE_PATH: filePath,
          PRINTSHOP_PRINTER_NAME: printerName,
        },
      },
    );

    return {
      ok: true,
      mode: "windows-shell",
      message: `Print command sent to ${printerName}.`,
    };
  } catch (error) {
    return {
      ok: false,
      mode: "windows-shell",
      message:
        error instanceof Error
          ? error.message
          : "Windows could not start the print command.",
    };
  }
}

async function getPdfPrintEngine() {
  const sumatraPath = await findSumatraPdfPath();

  return {
    name: "SumatraPDF",
    available: Boolean(sumatraPath),
    path: sumatraPath,
  };
}

async function findSumatraPdfPath() {
  const candidates = [
    process.env.PRINTSHOP_SUMATRA_PATH,
    process.env.SUMATRA_PDF_PATH,
    path.join(process.cwd(), "tools", "SumatraPDF.exe"),
    path.join(process.cwd(), "tools", "sumatrapdf.exe"),
    path.join(process.env.LOCALAPPDATA ?? "", "SumatraPDF", "SumatraPDF.exe"),
    path.join(process.env.PROGRAMFILES ?? "", "SumatraPDF", "SumatraPDF.exe"),
    path.join(
      process.env["PROGRAMFILES(X86)"] ?? "",
      "SumatraPDF",
      "SumatraPDF.exe",
    ),
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (await fileExists(candidate)) {
      return candidate;
    }
  }

  return null;
}

async function fileExists(filePath) {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function parsePrintJobDraft(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("Print job payload is missing.");
  }

  const colorMode = readString(input.colorMode);
  const paperSize = readString(input.paperSize);
  const sides = readString(input.sides);
  const quality = readString(input.quality);
  const pages = readInteger(input.pages);
  const copies = readInteger(input.copies);
  const documentName = readString(input.documentName).trim();

  if (!documentName) {
    throw new Error("Add a document before sending the job.");
  }

  if (!["black-white", "color"].includes(colorMode)) {
    throw new Error("Choose a valid color mode.");
  }

  if (!printerProfile.paperSizes.includes(paperSize)) {
    throw new Error(`${printerProfile.name} does not support that paper size.`);
  }

  if (!["single", "double"].includes(sides)) {
    throw new Error("Choose a valid side setting.");
  }

  if (!["draft", "standard", "high"].includes(quality)) {
    throw new Error("Choose a valid print quality.");
  }

  if (!Number.isInteger(pages) || pages < 1 || pages > 999) {
    throw new Error("Page count must be between 1 and 999.");
  }

  if (!Number.isInteger(copies) || copies < 1 || copies > printerProfile.maxCopies) {
    throw new Error(`Copy count must be between 1 and ${printerProfile.maxCopies}.`);
  }

  return {
    printerId: DEFAULT_PRINTER_ID,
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
  };
}

function estimatePrintJob(draft) {
  const pages = clampInteger(draft.pages, 1, 999);
  const copies = clampInteger(draft.copies, 1, printerProfile.maxCopies);
  const billablePages = pages * copies;
  const sheets = Math.ceil(pages / (draft.sides === "double" ? 2 : 1)) * copies;
  const pageRate =
    draft.colorMode === "color"
      ? printerProfile.centsPerColorPage
      : printerProfile.centsPerBlackPage;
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
    Math.ceil(sheets / printerProfile.speedPpm + printerProfile.queue * 4 + qualityDelay),
  );

  return {
    billablePages,
    sheets,
    subtotalCents,
    serviceFeeCents,
    totalCents: subtotalCents + serviceFeeCents,
    etaMinutes,
    warnings: [],
  };
}

function buildSumatraPrintSettings(draft) {
  const settings = [
    "fit",
    `${Math.max(1, draft.copies)}x`,
    draft.colorMode === "color" ? "color" : "monochrome",
    draft.sides === "double" ? "duplex" : "simplex",
    `paper=${toSumatraPaperSize(draft.paperSize)}`,
  ];

  return settings.join(",");
}

function toSumatraPaperSize(paperSize) {
  if (paperSize === "Letter") {
    return "letter";
  }

  if (paperSize === "Legal") {
    return "legal";
  }

  return "A4";
}

function createJobId() {
  const time = Date.now().toString(36).toUpperCase();
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `PS-${time}-${suffix}`;
}

function sanitizeFileName(fileName) {
  const extension = path.extname(fileName);
  const baseName = path.basename(fileName, extension);
  const safeBaseName =
    baseName
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80) || "document";
  const safeExtension = extension.replace(/[^a-zA-Z0-9.]/g, "").slice(0, 16);

  return `${safeBaseName}${safeExtension}`;
}

function readConfiguredPrinterName() {
  const value = process.env.PRINTSHOP_PRINTER_NAME?.trim();
  return value ? value : null;
}

function isVirtualPrinter(printer) {
  const name = `${printer.name} ${printer.driverName} ${printer.portName}`.toLocaleLowerCase();
  return ["pdf", "xps", "onenote", "fax"].some((keyword) => name.includes(keyword));
}

function isVirtualPrinterName(printerName) {
  const name = printerName.toLocaleLowerCase();
  return ["pdf", "xps", "onenote", "fax"].some((keyword) => name.includes(keyword));
}

function readString(value) {
  return typeof value === "string" ? value : "";
}

function readInteger(value, fallback = Number.NaN) {
  if (typeof value === "number") {
    return Math.trunc(value);
  }

  if (typeof value === "string" && value.trim()) {
    return Math.trunc(Number(value));
  }

  return fallback;
}

function clampInteger(value, min, max) {
  return Math.min(max, Math.max(min, Math.trunc(value || min)));
}

function sendJson(request, response, statusCode, payload) {
  const body = JSON.stringify(payload);

  response.writeHead(statusCode, {
    ...createCorsHeaders(request),
    "Cache-Control": "no-store",
    "Content-Length": Buffer.byteLength(body),
    "Content-Type": "application/json; charset=utf-8",
  });
  response.end(body);
}

function sendEmpty(request, response, statusCode) {
  response.writeHead(statusCode, {
    ...createCorsHeaders(request),
    "Cache-Control": "no-store",
  });
  response.end();
}

function createCorsHeaders(request) {
  const origin = request.headers.origin;
  const headers = {
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Private-Network": "true",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };

  if (origin && isAllowedOrigin(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }

  return headers;
}

function isAllowedOrigin(origin) {
  if (!origin) {
    return true;
  }

  const configuredOrigins = (process.env.PRINTSHOP_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);

  if (configuredOrigins.includes("*") || configuredOrigins.includes(origin)) {
    return true;
  }

  let url;

  try {
    url = new URL(origin);
  } catch {
    return false;
  }

  if (["localhost", "127.0.0.1"].includes(url.hostname)) {
    return true;
  }

  return configuredOrigins.length === 0 && url.hostname.endsWith(".vercel.app");
}

const windowsPrintScript = `
$ErrorActionPreference = "Stop"
$FilePath = $env:PRINTSHOP_FILE_PATH
$PrinterName = $env:PRINTSHOP_PRINTER_NAME

if ([string]::IsNullOrWhiteSpace($FilePath)) {
  throw "The print file path was not passed to PowerShell."
}

if ([string]::IsNullOrWhiteSpace($PrinterName)) {
  throw "The printer name was not passed to PowerShell."
}

if (-not (Test-Path -LiteralPath $FilePath)) {
  throw "The uploaded file was not found."
}

$network = New-Object -ComObject WScript.Network
$originalPrinterName = ""
$windowsKey = Get-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows" -ErrorAction SilentlyContinue

if ($windowsKey -and $windowsKey.Device) {
  $originalPrinterName = ($windowsKey.Device -split ",")[0]
}

try {
  if ($originalPrinterName -ne $PrinterName) {
    $network.SetDefaultPrinter($PrinterName)
    Start-Sleep -Seconds 1
  }

  Start-Process -FilePath $FilePath -Verb Print -WindowStyle Hidden
  Start-Sleep -Seconds 6
}
finally {
  if ($originalPrinterName -and $originalPrinterName -ne $PrinterName) {
    $network.SetDefaultPrinter($originalPrinterName)
  }
}
`;

const registryPrinterScript = `
$printerRoot = "HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Print\\Printers"
$defaultName = ""
$windowsKey = Get-ItemProperty -Path "HKCU:\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows" -ErrorAction SilentlyContinue

if ($windowsKey -and $windowsKey.Device) {
  $defaultName = ($windowsKey.Device -split ",")[0]
}

Get-ChildItem -Path $printerRoot | ForEach-Object {
  $properties = Get-ItemProperty -LiteralPath $_.PSPath
  [pscustomobject]@{
    Name = $_.PSChildName
    DriverName = $properties."Printer Driver"
    PortName = $properties.Port
    PrinterStatus = "Unknown"
    Default = ($_.PSChildName -eq $defaultName)
  }
} | ConvertTo-Json -Depth 2
`;
