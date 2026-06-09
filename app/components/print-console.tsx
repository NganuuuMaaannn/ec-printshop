"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  PAPER_SIZES,
  PRINT_QUALITIES,
  PRINT_SIDES,
  estimatePrintJob,
  formatMoney,
  getDefaultPrinter,
  type ColorMode,
  type PaperSize,
  type PrintJobDraft,
  type PrintQuality,
  type PrintSides,
  type QueuedPrintJob,
} from "@/lib/printing";

type FileSnapshot = {
  name: string;
  size: number;
  type: string;
  previewKind: "image" | "pdf" | "text" | "file";
  previewUrl: string;
};

type Step = "upload" | "options" | "review" | "thanks";

type SubmitState =
  | { type: "idle"; message: string }
  | { type: "pending"; message: string }
  | { type: "success"; message: string }
  | { type: "error"; message: string };

type PrintJobResponse = {
  job?: QueuedPrintJob;
  error?: string;
};

type AgentConnection = "checking" | "connected" | "missing";

type LocalAgentHealth = {
  ok?: boolean;
  discovery?: {
    selectedPrinter?: {
      name?: string;
    } | null;
  };
  pdfPrintEngine?: {
    available?: boolean;
  };
};

const shopPrinter = getDefaultPrinter();
const LOCAL_AGENT_URL = (
  process.env.NEXT_PUBLIC_PRINTSHOP_AGENT_URL ?? "http://127.0.0.1:17777"
).replace(/\/$/, "");

const defaultDraft: PrintJobDraft = {
  printerId: shopPrinter.id,
  documentName: "",
  documentSize: 0,
  customerName: "",
  pages: 1,
  copies: 1,
  colorMode: "black-white",
  sides: "single",
  paperSize: "A4",
  quality: "standard",
  notes: "",
};

const steps: Array<Exclude<Step, "thanks">> = ["upload", "options", "review"];

const stepLabels: Record<Step, string> = {
  upload: "File",
  options: "Options",
  review: "Print",
  thanks: "Done",
};

const RESET_SECONDS = 6;

const colorLabels: Record<ColorMode, string> = {
  "black-white": "Grayscale",
  color: "Color",
};

const sideLabels: Record<PrintSides, string> = {
  single: "Single side",
  double: "Double side",
};

const qualityLabels: Record<PrintQuality, string> = {
  draft: "Draft",
  standard: "Standard",
  high: "High",
};

export default function PrintConsole() {
  const [step, setStep] = useState<Step>("upload");
  const [draft, setDraft] = useState<PrintJobDraft>(defaultDraft);
  const [file, setFile] = useState<FileSnapshot | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [resetCountdown, setResetCountdown] = useState(RESET_SECONDS);
  const [submitState, setSubmitState] = useState<SubmitState>({
    type: "idle",
    message: "Ready",
  });
  const [lastJob, setLastJob] = useState<QueuedPrintJob | null>(null);
  const [agentConnection, setAgentConnection] =
    useState<AgentConnection>("checking");
  const [agentHealth, setAgentHealth] = useState<LocalAgentHealth | null>(null);
  const isLocalApp = isRunningOnLocalhost();

  const resetKiosk = useCallback(() => {
    setStep("upload");
    setDraft(defaultDraft);
    setFile(null);
    setSelectedFile(null);
    setLastJob(null);
    setSubmitState({ type: "idle", message: "Ready" });
    setResetCountdown(RESET_SECONDS);
    setFileInputKey((current) => current + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 2500);

    fetch(`${LOCAL_AGENT_URL}/health`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => {
        if (!response.ok) {
          throw new Error("Local print agent is not available.");
        }

        return response.json() as Promise<LocalAgentHealth>;
      })
      .then((health) => {
        setAgentHealth(health);
        setAgentConnection("connected");
      })
      .catch(() => {
        setAgentHealth(null);
        setAgentConnection("missing");
      })
      .finally(() => {
        window.clearTimeout(timeout);
      });

    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (file?.previewUrl) {
        URL.revokeObjectURL(file.previewUrl);
      }
    };
  }, [file?.previewUrl]);

  useEffect(() => {
    if (step !== "thanks") {
      return;
    }

    const interval = window.setInterval(() => {
      setResetCountdown((current) => Math.max(0, current - 1));
    }, 1000);
    const timeout = window.setTimeout(() => {
      resetKiosk();
    }, RESET_SECONDS * 1000);

    return () => {
      window.clearInterval(interval);
      window.clearTimeout(timeout);
    };
  }, [step, resetKiosk]);

  const currentStepIndex = step === "thanks" ? steps.length : steps.indexOf(step);
  const effectiveDraft = useMemo(
    () => ({
      ...draft,
      printerId: shopPrinter.id,
      documentName: file?.name ?? draft.documentName,
      documentSize: file?.size ?? draft.documentSize,
    }),
    [draft, file],
  );
  const estimate = useMemo(() => estimatePrintJob(effectiveDraft), [effectiveDraft]);
  const isPending = submitState.type === "pending";
  const canContinue = Boolean(file);

  function updateDraft<Key extends keyof PrintJobDraft>(
    key: Key,
    value: PrintJobDraft[Key],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function goBack() {
    if (step === "thanks") {
      return;
    }

    setStep(steps[Math.max(0, currentStepIndex - 1)]);
  }

  function goNext() {
    if (!canContinue || step === "thanks") {
      return;
    }

    setStep(steps[Math.min(steps.length - 1, currentStepIndex + 1)]);
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const nextFile = event.currentTarget.files?.[0];

    if (!nextFile) {
      setFile(null);
      setSelectedFile(null);
      updateDraft("documentName", "");
      updateDraft("documentSize", 0);
      return;
    }

    const snapshot = {
      name: nextFile.name,
      size: nextFile.size,
      type: nextFile.type || "Document",
      previewKind: getPreviewKind(nextFile),
      previewUrl: URL.createObjectURL(nextFile),
    };

    setFile(snapshot);
    setSelectedFile(nextFile);
    setDraft((current) => ({
      ...current,
      documentName: snapshot.name,
      documentSize: snapshot.size,
    }));
    setSubmitState({ type: "idle", message: "Ready" });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!file || !selectedFile || isPending) {
      return;
    }

    setSubmitState({ type: "pending", message: "Printing..." });

    try {
      const body = await sendPrintJob(selectedFile, effectiveDraft);

      if (!body.job) {
        throw new Error(body.error ?? "Could not start print job.");
      }

      setLastJob(body.job);

      if (body.job.printStatus !== "failed") {
        setResetCountdown(RESET_SECONDS);
        setStep("thanks");
      }

      setSubmitState({
        type: body.job.printStatus === "failed" ? "error" : "success",
        message:
          body.job.printStatus === "failed"
            ? simplifyPrintError(body.job.printMessage)
            : body.job.printMessage || `Job ${body.job.id} started.`,
      });
    } catch (error) {
      setSubmitState({
        type: "error",
        message:
          error instanceof Error
            ? simplifyPrintError(error.message)
            : "Could not start print job.",
      });
    }
  }

  async function sendPrintJob(
    printFile: File,
    printDraft: PrintJobDraft,
  ): Promise<PrintJobResponse> {
    const formData = new FormData();

    formData.append("file", printFile);
    formData.append("job", JSON.stringify(printDraft));

    const useNextLocalRoute = isLocalApp && agentConnection !== "connected";
    const endpoint = useNextLocalRoute
      ? "/api/print-jobs"
      : `${LOCAL_AGENT_URL}/print-jobs`;

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        body: formData,
      });
      const body = (await response.json()) as PrintJobResponse;

      if (!response.ok) {
        throw new Error(body.error ?? "Could not start print job.");
      }

      return body;
    } catch (error) {
      if (useNextLocalRoute) {
        throw error;
      }

      throw new Error(
        "This PC is not connected to the print agent. Ask staff to start npm run print-agent.",
      );
    }
  }

  return (
    <form
      onSubmit={handleSubmit}
      className="mx-auto grid min-h-[43rem] w-full max-w-5xl grid-rows-[auto_minmax(0,1fr)_auto] rounded-lg border border-[#c7d0dc] bg-white shadow-sm"
    >
      {step === "thanks" ? (
        <div className="border-b border-[#d7dde7] p-4 sm:p-5">
          <div className="flex min-h-16 items-center justify-center rounded-lg border border-[#bbf7d0] bg-[#f0fdf4] px-4 text-center text-lg font-semibold text-[#166534]">
            Print job complete
          </div>
        </div>
      ) : (
        <div className="border-b border-[#d7dde7] p-4 sm:p-5">
          <StepRail
            currentStep={step}
            canContinue={canContinue}
            onSelect={setStep}
          />
        </div>
      )}

      <div className="overflow-y-auto p-4 sm:p-6">
        {step === "upload" && (
          <UploadStep
            file={file}
            fileInputKey={fileInputKey}
            customerName={draft.customerName}
            onFileChange={handleFileChange}
            onCustomerChange={(value) => updateDraft("customerName", value)}
          />
        )}

        {step === "options" && (
          <OptionsStep
            draft={draft}
            maxCopies={shopPrinter.maxCopies}
            supportsColor={shopPrinter.supportsColor}
            paperSizes={shopPrinter.paperSizes}
            onChange={updateDraft}
          />
        )}

        {step === "review" && (
          <ReviewStep
            draft={effectiveDraft}
            file={file}
            estimateTotal={formatMoney(estimate.totalCents)}
            submitState={submitState}
            lastJob={lastJob}
            stationStatus={getStationStatus(
              agentConnection,
              isLocalApp,
              agentHealth,
            )}
          />
        )}

        {step === "thanks" && (
          <ThankYouStep
            countdown={resetCountdown}
            job={lastJob}
            onReset={resetKiosk}
          />
        )}
      </div>

      {step === "thanks" ? (
        <div className="grid gap-3 border-t border-[#d7dde7] bg-[#f8fafc] p-4 sm:grid-cols-[1fr_auto] sm:items-center sm:p-5">
          <p className="text-base font-semibold text-[#475467]">
            Resetting in {resetCountdown} seconds
          </p>
          <button
            type="button"
            onClick={resetKiosk}
            className="h-14 rounded-lg bg-[#0f766e] px-6 text-base font-semibold text-white transition hover:bg-[#115e59] sm:min-w-64"
          >
            Print another file
          </button>
        </div>
      ) : (
        <div className="grid gap-3 border-t border-[#d7dde7] bg-[#f8fafc] p-4 sm:grid-cols-[1fr_auto] sm:items-center sm:p-5">
          <div className="grid grid-cols-3 gap-3 text-sm">
            <SummaryItem
              label="Total"
              value={formatMoney(estimate.totalCents)}
              strong
            />
            <SummaryItem label="Time" value={`${estimate.etaMinutes} min`} />
            <SummaryItem label="Pages" value={`${estimate.billablePages}`} />
          </div>

          <div className="grid grid-cols-2 gap-3 sm:min-w-80">
            <button
              type="button"
              disabled={currentStepIndex === 0 || isPending}
              onClick={goBack}
              className={cx(
                "h-14 rounded-lg border px-5 text-base font-semibold transition",
                currentStepIndex === 0 || isPending
                  ? "cursor-not-allowed border-[#d7dde7] bg-[#eef2f6] text-[#98a2b3]"
                  : "border-[#cbd5e1] bg-white text-[#344054] hover:border-[#94a3b8]",
              )}
            >
              Back
            </button>

            {step === "review" ? (
            <button
              type="submit"
              disabled={!file || isPending}
              className={cx(
                "h-14 rounded-lg px-5 text-base font-semibold transition",
                !file || isPending
                  ? "cursor-not-allowed bg-[#d7dde7] text-[#687284]"
                  : "bg-[#0f766e] text-white hover:bg-[#115e59]",
              )}
            >
              {isPending ? "Printing" : "Print"}
            </button>
            ) : (
            <button
              type="button"
              disabled={!canContinue || isPending}
              onClick={goNext}
              className={cx(
                "h-14 rounded-lg px-5 text-base font-semibold transition",
                !canContinue || isPending
                  ? "cursor-not-allowed bg-[#d7dde7] text-[#687284]"
                  : "bg-[#0f766e] text-white hover:bg-[#115e59]",
              )}
            >
              Next
            </button>
            )}
          </div>
        </div>
      )}
    </form>
  );
}

function StepRail({
  currentStep,
  canContinue,
  onSelect,
}: {
  currentStep: Exclude<Step, "thanks">;
  canContinue: boolean;
  onSelect: (step: Step) => void;
}) {
  const currentIndex = steps.indexOf(currentStep);

  return (
    <div className="grid grid-cols-3 gap-2">
      {steps.map((item, index) => {
        const disabled = index > 0 && !canContinue;
        const active = item === currentStep;
        const complete = index < currentIndex;

        return (
          <button
            key={item}
            type="button"
            disabled={disabled}
            onClick={() => onSelect(item)}
            className={cx(
              "min-h-16 rounded-lg border px-3 text-center transition",
              active && "border-[#0f766e] bg-[#f0fdfa]",
              complete && "border-[#bae6fd] bg-[#ecfeff]",
              !active && !complete && "border-[#d7dde7] bg-white",
              disabled && "cursor-not-allowed opacity-50",
            )}
          >
            <span
              className={cx(
                "mx-auto flex h-7 w-7 items-center justify-center rounded-full text-sm font-semibold",
                active && "bg-[#0f766e] text-white",
                complete && "bg-[#155e75] text-white",
                !active && !complete && "bg-[#eef2f6] text-[#687284]",
              )}
            >
              {index + 1}
            </span>
            <span className="mt-1 block text-sm font-semibold text-[#111827]">
              {stepLabels[item]}
            </span>
          </button>
        );
      })}
    </div>
  );
}

function UploadStep({
  file,
  fileInputKey,
  customerName,
  onFileChange,
  onCustomerChange,
}: {
  file: FileSnapshot | null;
  fileInputKey: number;
  customerName: string;
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onCustomerChange: (value: string) => void;
}) {
  return (
    <div className="mx-auto grid max-w-3xl gap-5">
      {file ? (
        <section className="grid gap-4 rounded-lg border border-[#c7d0dc] bg-[#f8fafc] p-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <DocumentPreview file={file} />
          <div className="flex flex-col justify-between gap-4 rounded-lg bg-white p-4">
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.08em] text-[#0f766e]">
                File selected
              </p>
              <h2 className="mt-2 break-words text-2xl font-semibold text-[#111827]">
                {file.name}
              </h2>
              <p className="mt-2 text-base text-[#687284]">
                {formatBytes(file.size)} - {file.type}
              </p>
            </div>
            <label
              htmlFor="document"
              className="flex h-14 cursor-pointer items-center justify-center rounded-lg bg-[#111827] px-5 text-base font-semibold text-white transition hover:bg-[#1f2937]"
            >
              Change file
            </label>
          </div>
        </section>
      ) : (
        <label
          htmlFor="document"
          className="flex min-h-96 cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-[#94a3b8] bg-[#f8fafc] p-6 text-center transition hover:border-[#0f766e] hover:bg-[#f3fbf9]"
        >
          <span className="text-3xl font-semibold text-[#111827]">
            Import file
          </span>
          <span className="mt-3 text-base text-[#687284]">
            PDF, Word, image, or text
          </span>
          <span className="mt-8 flex h-16 min-w-48 items-center justify-center rounded-lg bg-[#111827] px-6 text-lg font-semibold text-white">
            Browse
          </span>
        </label>
      )}

      <input
        key={fileInputKey}
        id="document"
        name="document"
        type="file"
        accept=".pdf,.doc,.docx,.ppt,.pptx,.jpg,.jpeg,.png,.txt"
        className="sr-only"
        onChange={onFileChange}
      />

      <label
        htmlFor="customer"
        className="grid gap-2 text-base font-semibold text-[#344054]"
      >
        Pickup name
        <input
          id="customer"
          type="text"
          value={customerName}
          placeholder="Optional"
          onChange={(event) => onCustomerChange(event.target.value)}
          className="h-14 rounded-lg border border-[#cbd5e1] bg-white px-4 text-lg text-[#111827] outline-none transition focus:border-[#0f766e] focus:ring-2 focus:ring-[#99f6e4]"
        />
      </label>
    </div>
  );
}

function ThankYouStep({
  countdown,
  job,
  onReset,
}: {
  countdown: number;
  job: QueuedPrintJob | null;
  onReset: () => void;
}) {
  return (
    <div className="mx-auto flex min-h-[30rem] max-w-3xl flex-col items-center justify-center rounded-lg border border-[#bbf7d0] bg-[#f0fdf4] p-6 text-center">
      <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[#0f766e] text-4xl font-semibold text-white">
        OK
      </div>
      <p className="mt-6 text-sm font-semibold uppercase tracking-[0.08em] text-[#0f766e]">
        Thank you
      </p>
      <h2 className="mt-2 text-4xl font-semibold text-[#111827]">
        Your file was sent to print.
      </h2>
      <p className="mt-4 max-w-md text-lg text-[#475467]">
        Please wait for your document at the counter.
      </p>

      <dl className="mt-8 grid w-full max-w-md grid-cols-2 gap-4 rounded-lg border border-[#bbf7d0] bg-white p-4 text-left">
        <SummaryItem label="Job" value={job?.id ?? "Done"} />
        <SummaryItem label="Next" value={`${countdown}s`} strong />
      </dl>

      <button
        type="button"
        onClick={onReset}
        className="mt-8 h-14 min-w-64 rounded-lg bg-[#0f766e] px-6 text-base font-semibold text-white transition hover:bg-[#115e59]"
      >
        Print another file
      </button>
    </div>
  );
}

function DocumentPreview({ file }: { file: FileSnapshot }) {
  if (file.previewKind === "file") {
    return (
      <div className="flex min-h-96 flex-col items-center justify-center rounded-lg border border-[#d7dde7] bg-white p-6 text-center">
        <span className="flex h-20 w-16 items-center justify-center rounded-lg border border-[#cbd5e1] bg-[#eef2f6] text-xl font-semibold text-[#475467]">
          DOC
        </span>
        <h2 className="mt-5 max-w-md break-words text-2xl font-semibold text-[#111827]">
          {file.name}
        </h2>
        <p className="mt-2 text-base text-[#687284]">
          Preview is not available for this file type.
        </p>
      </div>
    );
  }

  return (
    <div className="h-[28rem] overflow-hidden rounded-lg border border-[#d7dde7] bg-white">
      <object
        data={file.previewUrl}
        type={getPreviewMime(file)}
        className="h-full w-full"
        aria-label={`Preview of ${file.name}`}
      >
        <div className="flex h-full flex-col items-center justify-center p-6 text-center">
          <h2 className="text-2xl font-semibold text-[#111827]">{file.name}</h2>
          <p className="mt-2 text-base text-[#687284]">
            This browser cannot show a preview.
          </p>
        </div>
      </object>
    </div>
  );
}

function OptionsStep({
  draft,
  maxCopies,
  supportsColor,
  paperSizes,
  onChange,
}: {
  draft: PrintJobDraft;
  maxCopies: number;
  supportsColor: boolean;
  paperSizes: PaperSize[];
  onChange: <Key extends keyof PrintJobDraft>(
    key: Key,
    value: PrintJobDraft[Key],
  ) => void;
}) {
  return (
    <div className="grid gap-6">
      <div className="grid gap-4 sm:grid-cols-2">
        <Stepper
          label="Pages"
          min={1}
          max={999}
          value={draft.pages}
          onChange={(value) => onChange("pages", value)}
        />
        <Stepper
          label="Copies"
          min={1}
          max={maxCopies}
          value={draft.copies}
          onChange={(value) => onChange("copies", value)}
        />
      </div>

      <TouchGroup
        label="Color"
        value={draft.colorMode}
        options={[
          { value: "black-white", label: colorLabels["black-white"] },
          { value: "color", label: colorLabels.color, disabled: !supportsColor },
        ]}
        onChange={(value) => onChange("colorMode", value as ColorMode)}
        swatch
      />

      <TouchGroup
        label="Paper size"
        value={draft.paperSize}
        options={PAPER_SIZES.map((size) => ({
          value: size,
          label: size,
          disabled: !paperSizes.includes(size),
        }))}
        onChange={(value) => onChange("paperSize", value as PaperSize)}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <TouchGroup
          label="Sides"
          value={draft.sides}
          options={PRINT_SIDES.map((side) => ({
            value: side,
            label: sideLabels[side],
          }))}
          onChange={(value) => onChange("sides", value as PrintSides)}
        />
        <TouchGroup
          label="Quality"
          value={draft.quality}
          options={PRINT_QUALITIES.map((quality) => ({
            value: quality,
            label: qualityLabels[quality],
          }))}
          onChange={(value) => onChange("quality", value as PrintQuality)}
        />
      </div>
    </div>
  );
}

function ReviewStep({
  draft,
  file,
  estimateTotal,
  submitState,
  lastJob,
  stationStatus,
}: {
  draft: PrintJobDraft;
  file: FileSnapshot | null;
  estimateTotal: string;
  submitState: SubmitState;
  lastJob: QueuedPrintJob | null;
  stationStatus: {
    tone: "neutral" | "success" | "error";
    title: string;
    detail: string;
  };
}) {
  return (
    <div className="mx-auto grid max-w-3xl gap-5">
      <section className="rounded-lg border border-[#d7dde7] bg-[#f8fafc] p-5">
        <p className="text-sm font-semibold uppercase tracking-[0.08em] text-[#0f766e]">
          Ready to print
        </p>
        <h2 className="mt-2 break-words text-3xl font-semibold text-[#111827]">
          {file?.name ?? "Document"}
        </h2>
        <dl className="mt-6 grid gap-4 text-base sm:grid-cols-2">
          <SummaryItem label="Pages" value={`${draft.pages}`} />
          <SummaryItem label="Copies" value={`${draft.copies}`} />
          <SummaryItem label="Paper" value={draft.paperSize} />
          <SummaryItem label="Color" value={colorLabels[draft.colorMode]} />
          <SummaryItem label="Sides" value={sideLabels[draft.sides]} />
          <SummaryItem label="Quality" value={qualityLabels[draft.quality]} />
        </dl>
      </section>

      <section className="rounded-lg border border-[#0f766e] bg-[#f0fdfa] p-5">
        <div className="flex items-center justify-between gap-4">
          <span className="text-lg font-semibold text-[#134e4a]">Total</span>
          <span className="text-4xl font-semibold text-[#111827]">
            {estimateTotal}
          </span>
        </div>
      </section>

      <section
        aria-live="polite"
        className={cx(
          "rounded-lg border p-4",
          stationStatus.tone === "success" &&
            "border-[#bbf7d0] bg-[#f0fdf4] text-[#047857]",
          stationStatus.tone === "error" &&
            "border-[#fecaca] bg-[#fef2f2] text-[#b42318]",
          stationStatus.tone === "neutral" &&
            "border-[#d7dde7] bg-white text-[#475467]",
        )}
      >
        <p className="text-base font-semibold">{stationStatus.title}</p>
        <p className="mt-1 text-sm font-medium">{stationStatus.detail}</p>
      </section>

      {submitState.type !== "idle" && (
        <section
          aria-live="polite"
          className={cx(
            "rounded-lg border p-4 text-base font-semibold",
            submitState.type === "error" &&
              "border-[#fecaca] bg-[#fef2f2] text-[#b42318]",
            submitState.type === "success" &&
              "border-[#bbf7d0] bg-[#f0fdf4] text-[#047857]",
            submitState.type === "pending" &&
              "border-[#d7dde7] bg-white text-[#687284]",
          )}
        >
          {submitState.message}
          {submitState.type === "success" && lastJob?.actualPrinterName && (
            <span className="mt-1 block text-sm font-medium">
              Connected printer found.
            </span>
          )}
        </section>
      )}
    </div>
  );
}

function Stepper({
  label,
  min,
  max,
  value,
  onChange,
}: {
  label: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="rounded-lg border border-[#d7dde7] bg-[#f8fafc] p-4">
      <span className="text-base font-semibold text-[#344054]">{label}</span>
      <div className="mt-3 grid grid-cols-[4rem_1fr_4rem] items-center gap-3">
        <button
          type="button"
          disabled={value <= min}
          onClick={() => onChange(Math.max(min, value - 1))}
          className="h-16 rounded-lg border border-[#cbd5e1] bg-white text-3xl font-semibold text-[#111827] disabled:cursor-not-allowed disabled:text-[#cbd5e1]"
        >
          -
        </button>
        <input
          type="number"
          min={min}
          max={max}
          value={value}
          onChange={(event) => {
            const nextValue = Math.trunc(Number(event.target.value));
            onChange(Math.min(max, Math.max(min, nextValue || min)));
          }}
          className="h-16 rounded-lg border border-[#cbd5e1] bg-white text-center text-3xl font-semibold text-[#111827] outline-none transition focus:border-[#0f766e] focus:ring-2 focus:ring-[#99f6e4]"
        />
        <button
          type="button"
          disabled={value >= max}
          onClick={() => onChange(Math.min(max, value + 1))}
          className="h-16 rounded-lg border border-[#cbd5e1] bg-white text-3xl font-semibold text-[#111827] disabled:cursor-not-allowed disabled:text-[#cbd5e1]"
        >
          +
        </button>
      </div>
    </div>
  );
}

function TouchGroup({
  label,
  value,
  options,
  onChange,
  swatch = false,
}: {
  label: string;
  value: string;
  options: { value: string; label: string; disabled?: boolean }[];
  onChange: (value: string) => void;
  swatch?: boolean;
}) {
  return (
    <fieldset className="grid gap-3">
      <legend className="text-base font-semibold text-[#344054]">{label}</legend>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {options.map((option) => {
          const selected = option.value === value;

          return (
            <label
              key={option.value}
              className={cx(
                "flex min-h-20 cursor-pointer items-center justify-center gap-3 rounded-lg border px-4 text-center text-lg font-semibold transition",
                selected
                  ? "border-[#0f766e] bg-[#f0fdfa] text-[#134e4a] ring-2 ring-[#99f6e4]"
                  : "border-[#cbd5e1] bg-white text-[#344054] hover:border-[#94a3b8]",
                option.disabled && "cursor-not-allowed opacity-50",
              )}
            >
              <input
                type="radio"
                name={label}
                value={option.value}
                checked={selected}
                disabled={option.disabled}
                onChange={() => onChange(option.value)}
                className="sr-only"
              />
              {swatch && (
                <span
                  className={cx(
                    "h-4 w-4 rounded-full border",
                    option.value === "color"
                      ? "border-[#0e7490] bg-[#22d3ee]"
                      : "border-[#475467] bg-[#111827]",
                  )}
                />
              )}
              {option.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function SummaryItem({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-[0.08em] text-[#687284]">
        {label}
      </dt>
      <dd
        className={cx(
          "mt-1 font-semibold text-[#111827]",
          strong ? "text-xl" : "text-base",
        )}
      >
        {value}
      </dd>
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;

  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }

  return `${value.toFixed(value >= 10 ? 1 : 2)} ${units[unitIndex]}`;
}

function getPreviewKind(file: File): FileSnapshot["previewKind"] {
  const name = file.name.toLocaleLowerCase();

  if (file.type.startsWith("image/")) {
    return "image";
  }

  if (file.type === "application/pdf" || name.endsWith(".pdf")) {
    return "pdf";
  }

  if (file.type.startsWith("text/") || name.endsWith(".txt")) {
    return "text";
  }

  return "file";
}

function getPreviewMime(file: FileSnapshot): string {
  if (file.previewKind === "pdf") {
    return "application/pdf";
  }

  if (file.previewKind === "text") {
    return "text/plain";
  }

  return file.type;
}

function getStationStatus(
  agentConnection: AgentConnection,
  isLocalApp: boolean,
  agentHealth: LocalAgentHealth | null,
): {
  tone: "neutral" | "success" | "error";
  title: string;
  detail: string;
} {
  if (agentConnection === "connected") {
    const printerName =
      agentHealth?.discovery?.selectedPrinter?.name ?? "local printer";

    return {
      tone: "success",
      title: "Print station connected",
      detail: `Ready on ${printerName}.`,
    };
  }

  if (agentConnection === "checking") {
    return {
      tone: "neutral",
      title: "Checking print station",
      detail: "Please wait a moment.",
    };
  }

  if (isLocalApp) {
    return {
      tone: "neutral",
      title: "Local development printing",
      detail: "This PC can still use the built-in local print route.",
    };
  }

  return {
    tone: "error",
    title: "Print station not connected",
    detail: "Ask staff to start the local print agent on this PC.",
  };
}

function isRunningOnLocalhost(): boolean {
  if (typeof window === "undefined") {
    return false;
  }

  return ["localhost", "127.0.0.1"].includes(window.location.hostname);
}

function simplifyPrintError(message: string): string {
  if (message.includes("No application is associated")) {
    return "This file type needs a print engine. Install SumatraPDF for PDF printing.";
  }

  if (message.includes("PRINTSHOP_SUMATRA_PATH")) {
    return message;
  }

  return message.split("\n")[0] || "Could not start print job.";
}

function cx(...classes: Array<string | false | null | undefined>): string {
  return classes.filter(Boolean).join(" ");
}
