import { discoverLocalPrinters } from "@/lib/local-printers";
import { printLocalFile, saveUploadedPrintFile } from "@/lib/print-files";
import {
  estimatePrintJob,
  getPrinter,
  parsePrintJobDraft,
  type QueuedPrintJob,
} from "@/lib/printing";

export const runtime = "nodejs";

export async function POST(request: Request) {
  let parsedRequest: PrintRequestPayload;

  try {
    parsedRequest = await readPrintRequest(request);
  } catch (error) {
    return Response.json(
      {
        error:
          error instanceof Error ? error.message : "Invalid print job request.",
      },
      { status: 400 },
    );
  }

  const parsed = parsePrintJobDraft(parsedRequest.payload);

  if (!parsed.ok) {
    return Response.json({ error: parsed.error }, { status: 400 });
  }

  if (process.env.VERCEL && parsedRequest.uploadedFile) {
    return Response.json(
      {
        error:
          "Vercel cannot access this PC's printer. Start the local print agent on the kiosk PC and print through that agent.",
      },
      { status: 409 },
    );
  }

  const jobId = createJobId();
  const discovery = await discoverLocalPrinters();
  const actualPrinterName = discovery.selectedPrinter?.name ?? null;
  let savedFileName: string | null = null;
  let printStatus: QueuedPrintJob["printStatus"] = "not-sent";
  let printMessage = "Print job was queued without a file.";

  if (parsedRequest.uploadedFile) {
    try {
      const storedFile = await saveUploadedPrintFile(
        jobId,
        parsedRequest.uploadedFile,
      );
      const printResult = await printLocalFile(
        storedFile.filePath,
        actualPrinterName,
        parsed.data,
      );

      savedFileName = storedFile.fileName;
      printStatus = printResult.ok ? "sent" : "failed";
      printMessage = printResult.message;
    } catch (error) {
      printStatus = "failed";
      printMessage =
        error instanceof Error
          ? error.message
          : "Could not save or print the uploaded file.";
    }
  }

  const job: QueuedPrintJob = {
    id: jobId,
    status: "queued",
    submittedAt: new Date().toISOString(),
    bridgeMode: actualPrinterName ? "local-printer" : "mock",
    actualPrinterName,
    printStatus,
    printMessage,
    savedFileName,
    draft: parsed.data,
    printer: getPrinter(parsed.data.printerId),
    estimate: estimatePrintJob(parsed.data),
  };

  return Response.json({ job }, { status: 201 });
}

type PrintRequestPayload = {
  payload: unknown;
  uploadedFile: File | null;
};

async function readPrintRequest(request: Request): Promise<PrintRequestPayload> {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData();
    const jobValue = formData.get("job");
    const fileValue = formData.get("file");

    if (typeof jobValue !== "string") {
      throw new Error("Print settings are missing.");
    }

    if (!(fileValue instanceof File) || fileValue.size === 0) {
      throw new Error("Uploaded file is missing.");
    }

    const payload = JSON.parse(jobValue) as unknown;

    if (!isRecord(payload)) {
      throw new Error("Print settings are invalid.");
    }

    return {
      uploadedFile: fileValue,
      payload: {
        ...payload,
        documentName: fileValue.name,
        documentSize: fileValue.size,
      },
    };
  }

  return {
    uploadedFile: null,
    payload: await request.json(),
  };
}

function createJobId(): string {
  const time = Date.now().toString(36).toUpperCase();
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `PS-${time}-${suffix}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
