import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export type LocalPrinter = {
  name: string;
  driverName: string;
  portName: string;
  status: string;
  isDefault: boolean;
  available: boolean;
};

export type PrinterDiscovery = {
  supported: boolean;
  configuredName: string | null;
  selectedPrinter: LocalPrinter | null;
  printers: LocalPrinter[];
  error: string | null;
};

type WindowsPrinterRecord = {
  Name?: unknown;
  DriverName?: unknown;
  PortName?: unknown;
  PrinterStatus?: unknown;
  Default?: unknown;
};

export async function discoverLocalPrinters(): Promise<PrinterDiscovery> {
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
      error:
        error instanceof Error
          ? error.message
          : "Could not read local printers.",
    };
  }
}

async function readWindowsPrinters(): Promise<LocalPrinter[]> {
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

async function readWindowsPrintersWithCommand(
  command: string,
): Promise<LocalPrinter[]> {
  const { stdout } = await execFileAsync("powershell.exe", [
    "-NoProfile",
    "-ExecutionPolicy",
    "Bypass",
    "-Command",
    command,
  ]);
  const parsed = JSON.parse(stdout || "[]") as
    | WindowsPrinterRecord
    | WindowsPrinterRecord[];
  const records = Array.isArray(parsed) ? parsed : [parsed];

  return records
    .map(normalizeWindowsPrinter)
    .filter((printer): printer is LocalPrinter => printer !== null);
}

export function chooseLocalPrinter(
  printers: LocalPrinter[],
  configuredName: string | null,
): LocalPrinter | null {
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
    printers.find((printer) => {
      return (
        printer.available &&
        !isVirtualPrinter(printer) &&
        printer.name.toLocaleLowerCase().includes("epson")
      );
    }) ??
    printers.find((printer) => printer.available && !isVirtualPrinter(printer)) ??
    null
  );
}

function normalizeWindowsPrinter(
  printer: WindowsPrinterRecord,
): LocalPrinter | null {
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

function readConfiguredPrinterName(): string | null {
  const value = process.env.PRINTSHOP_PRINTER_NAME?.trim();
  return value ? value : null;
}

function isVirtualPrinter(printer: LocalPrinter): boolean {
  const name = `${printer.name} ${printer.driverName} ${printer.portName}`.toLocaleLowerCase();
  return ["pdf", "xps", "onenote", "fax"].some((keyword) =>
    name.includes(keyword),
  );
}

function readString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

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
