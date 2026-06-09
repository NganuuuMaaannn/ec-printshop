import { discoverLocalPrinters } from "@/lib/local-printers";
import { getPdfPrintEngine } from "@/lib/print-files";
import { getDefaultPrinter } from "@/lib/printing";

export const runtime = "nodejs";

export async function GET() {
  const discovery = await discoverLocalPrinters();
  const pdfPrintEngine = await getPdfPrintEngine();

  return Response.json({
    shopProfile: getDefaultPrinter(),
    discovery,
    pdfPrintEngine,
  });
}
