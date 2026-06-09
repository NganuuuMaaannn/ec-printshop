import { execFile } from "node:child_process";
import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { PrintJobDraft } from "./printing";

const execFileAsync = promisify(execFile);
const PRINT_JOB_DIR = path.join(process.cwd(), ".print-jobs");
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export type StoredPrintFile = {
  fileName: string;
  filePath: string;
  size: number;
  type: string;
};

export type LocalPrintResult = {
  ok: boolean;
  mode: "sumatra-pdf" | "windows-shell" | "unsupported" | "missing-printer";
  message: string;
};

export type PdfPrintEngine = {
  name: "SumatraPDF";
  available: boolean;
  path: string | null;
};

export async function getPdfPrintEngine(): Promise<PdfPrintEngine> {
  const sumatraPath = await findSumatraPdfPath();

  return {
    name: "SumatraPDF",
    available: Boolean(sumatraPath),
    path: sumatraPath,
  };
}

export async function saveUploadedPrintFile(
  jobId: string,
  file: File,
): Promise<StoredPrintFile> {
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

export async function printLocalFile(
  filePath: string,
  printerName: string | null,
  draft?: PrintJobDraft,
): Promise<LocalPrintResult> {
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

  if (isPdfFile(filePath)) {
    return printPdfWithSumatra(filePath, printerName, draft);
  }

  return printWithWindowsShell(filePath, printerName);
}

async function printPdfWithSumatra(
  filePath: string,
  printerName: string,
  draft?: PrintJobDraft,
): Promise<LocalPrintResult> {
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

async function printWithWindowsShell(
  filePath: string,
  printerName: string,
): Promise<LocalPrintResult> {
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

function sanitizeFileName(fileName: string): string {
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

function isVirtualPrinterName(printerName: string): boolean {
  const name = printerName.toLocaleLowerCase();
  return ["pdf", "xps", "onenote", "fax"].some((keyword) =>
    name.includes(keyword),
  );
}

function isPdfFile(filePath: string): boolean {
  return path.extname(filePath).toLocaleLowerCase() === ".pdf";
}

async function findSumatraPdfPath(): Promise<string | null> {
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
  ].filter((candidate): candidate is string => Boolean(candidate));

  for (const candidate of candidates) {
    if (await fileExists(candidate)) {
      return candidate;
    }
  }

  return null;
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function buildSumatraPrintSettings(draft?: PrintJobDraft): string {
  if (!draft) {
    return "fit";
  }

  const settings = [
    "fit",
    `${Math.max(1, draft.copies)}x`,
    draft.colorMode === "color" ? "color" : "monochrome",
    draft.sides === "double" ? "duplex" : "simplex",
    `paper=${toSumatraPaperSize(draft.paperSize)}`,
  ];

  return settings.join(",");
}

function toSumatraPaperSize(paperSize: PrintJobDraft["paperSize"]): string {
  if (paperSize === "Letter") {
    return "letter";
  }

  if (paperSize === "Legal") {
    return "legal";
  }

  return "A4";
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
