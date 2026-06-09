"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ChangeEvent,
  type ReactNode,
} from "react";
import {
  estimatePrintJob,
  formatMoney,
  getDefaultPrinter,
  type ColorMode,
  type PaperSize,
  type PrintJobDraft,
  type PrintQuality,
  type QueuedPrintJob,
} from "@/lib/printing";

type FileSnapshot = {
  name: string;
  size: number;
  type: string;
  previewKind: "image" | "pdf" | "text" | "file";
  previewUrl: string;
};

type Step =
  | "home"
  | "upload"
  | "settings"
  | "summary"
  | "payment"
  | "printing"
  | "done";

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
};

type StationStatus = {
  tone: "neutral" | "success" | "error";
  title: string;
  detail: string;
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

const RESET_SECONDS = 6;
const paperChoices: PaperSize[] = ["Letter", "A4", "Legal"];
const qualityChoices: PrintQuality[] = ["draft", "standard", "high"];

const stepMeta: Record<Step, { number: number; label: string; title: string }> = {
  home: { number: 1, label: "HOME", title: "PRINTING VENDO" },
  upload: { number: 2, label: "UPLOAD FILE", title: "Upload File" },
  settings: { number: 3, label: "PRINT SETTINGS", title: "Print Settings" },
  summary: { number: 4, label: "PRICE SUMMARY", title: "Price Summary" },
  payment: { number: 5, label: "PAYMENT (MANUAL)", title: "Payment" },
  printing: { number: 6, label: "PRINTING STATUS", title: "Printing Status" },
  done: { number: 7, label: "DONE", title: "Done" },
};

export default function PrintConsole() {
  const [step, setStep] = useState<Step>("home");
  const [draft, setDraft] = useState<PrintJobDraft>(defaultDraft);
  const [file, setFile] = useState<FileSnapshot | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [lastJob, setLastJob] = useState<QueuedPrintJob | null>(null);
  const [printProgress, setPrintProgress] = useState(0);
  const [resetCountdown, setResetCountdown] = useState(RESET_SECONDS);
  const [showHelp, setShowHelp] = useState(false);
  const [submitState, setSubmitState] = useState<SubmitState>({
    type: "idle",
    message: "Ready",
  });
  const [agentConnection, setAgentConnection] =
    useState<AgentConnection>("checking");
  const [agentHealth, setAgentHealth] = useState<LocalAgentHealth | null>(null);
  const isLocalApp = isRunningOnLocalhost();

  const resetKiosk = useCallback(() => {
    setStep("home");
    setDraft(defaultDraft);
    setFile(null);
    setSelectedFile(null);
    setLastJob(null);
    setPrintProgress(0);
    setResetCountdown(RESET_SECONDS);
    setShowHelp(false);
    setSubmitState({ type: "idle", message: "Ready" });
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
    if (step !== "done") {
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
  const stationStatus = getStationStatus(agentConnection, isLocalApp, agentHealth);
  const isPending = submitState.type === "pending";

  function updateDraft<Key extends keyof PrintJobDraft>(
    key: Key,
    value: PrintJobDraft[Key],
  ) {
    setDraft((current) => ({ ...current, [key]: value }));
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

  function goBack() {
    if (isPending) {
      return;
    }

    const previousStep: Partial<Record<Step, Step>> = {
      upload: "home",
      settings: file ? "upload" : "home",
      summary: "settings",
      payment: "summary",
      printing: "payment",
      done: "home",
    };

    setStep(previousStep[step] ?? "home");
  }

  function goNext() {
    if (isPending) {
      return;
    }

    if (step === "upload" && file) {
      setStep("settings");
      return;
    }

    if (step === "settings" && file) {
      setStep("summary");
      return;
    }

    if (step === "summary") {
      setStep("payment");
    }
  }

  async function handleStartPrinting() {
    if (!file || !selectedFile || isPending) {
      return;
    }

    setStep("printing");
    setPrintProgress(12);
    setSubmitState({ type: "pending", message: "Sending print job..." });

    const progressTimer = window.setInterval(() => {
      setPrintProgress((current) => Math.min(88, current + 7));
    }, 450);

    try {
      const body = await sendPrintJob(selectedFile, effectiveDraft);

      if (!body.job) {
        throw new Error(body.error ?? "Could not start print job.");
      }

      setLastJob(body.job);

      if (body.job.printStatus === "failed") {
        throw new Error(body.job.printMessage);
      }

      setPrintProgress(100);
      setSubmitState({
        type: "success",
        message: body.job.printMessage || `Job ${body.job.id} started.`,
      });

      window.setTimeout(() => {
        setResetCountdown(RESET_SECONDS);
        setStep("done");
      }, 900);
    } catch (error) {
      setPrintProgress(0);
      setSubmitState({
        type: "error",
        message:
          error instanceof Error
            ? simplifyPrintError(error.message)
            : "Could not start print job.",
      });
    } finally {
      window.clearInterval(progressTimer);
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
        "This PC is not connected to the print agent. Ask staff to start the local print agent on this PC.",
      );
    }
  }

  return (
    <KioskScreen
      step={step}
      onBack={goBack}
      footer={
        <ScreenFooter
          step={step}
          hasFile={Boolean(file)}
          isPending={isPending}
          onBack={goBack}
          onNext={goNext}
          onPrint={handleStartPrinting}
        />
      }
    >
      {step === "home" && (
        <HomeStep
          showHelp={showHelp}
          onStart={() => setStep("upload")}
          onToggleHelp={() => setShowHelp((current) => !current)}
        />
      )}

      {step === "upload" && (
        <UploadStep
          file={file}
          fileInputKey={fileInputKey}
          onFileChange={handleFileChange}
        />
      )}

      {step === "settings" && (
        <SettingsStep
          draft={draft}
          maxCopies={shopPrinter.maxCopies}
          supportsColor={shopPrinter.supportsColor}
          paperSizes={shopPrinter.paperSizes}
          onChange={updateDraft}
        />
      )}

      {step === "summary" && (
        <SummaryStep
          draft={effectiveDraft}
          file={file}
          total={formatMoney(estimate.totalCents)}
        />
      )}

      {step === "payment" && (
        <PaymentStep
          total={formatMoney(estimate.totalCents)}
          stationStatus={stationStatus}
        />
      )}

      {step === "printing" && (
        <PrintingStep
          progress={printProgress}
          submitState={submitState}
          fileName={file?.name ?? "Document"}
        />
      )}

      {step === "done" && (
        <DoneStep
          countdown={resetCountdown}
          job={lastJob}
          onReset={resetKiosk}
        />
      )}
    </KioskScreen>
  );
}

function KioskScreen({
  step,
  children,
  footer,
  onBack,
}: {
  step: Step;
  children: ReactNode;
  footer: ReactNode;
  onBack: () => void;
}) {
  const meta = stepMeta[step];
  const showBack = step !== "home" && step !== "printing" && step !== "done";

  return (
    <section className="mx-auto w-full max-w-[38rem]">
      <div className="mb-3 flex items-center justify-center gap-3 text-center">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0b5ed7] text-base font-bold text-white shadow-sm">
          {meta.number}
        </span>
        <h1 className="text-xl font-bold text-[#111827] sm:text-2xl">
          {meta.label}
        </h1>
      </div>

      <div className="grid min-h-[42rem] grid-rows-[auto_minmax(0,1fr)_auto] overflow-hidden rounded-lg border border-[#d9e1ec] bg-white shadow-[0_10px_28px_rgba(15,23,42,0.12)]">
        <header className="relative flex h-14 items-center justify-center bg-[#0b5ed7] px-4 text-white">
          {showBack && (
            <button
              type="button"
              onClick={onBack}
              className="absolute left-3 flex h-10 items-center gap-1 rounded-lg px-2 text-base font-semibold transition hover:bg-white/10"
            >
              <ArrowLeftIcon className="h-5 w-5" />
              Back
            </button>
          )}
          <h2 className="text-lg font-bold">{meta.title}</h2>
          {step === "home" && (
            <span className="absolute right-4 text-white">
              <GearIcon className="h-6 w-6" />
            </span>
          )}
        </header>

        <div className="overflow-y-auto bg-white p-5 sm:p-6">{children}</div>

        {footer}
      </div>
    </section>
  );
}

function ScreenFooter({
  step,
  hasFile,
  isPending,
  onBack,
  onNext,
  onPrint,
}: {
  step: Step;
  hasFile: boolean;
  isPending: boolean;
  onBack: () => void;
  onNext: () => void;
  onPrint: () => void;
}) {
  if (step === "home") {
    return <div className="border-t border-[#edf1f6] bg-[#f8fafc] p-4" />;
  }

  if (step === "done") {
    return <div className="border-t border-[#edf1f6] bg-[#f8fafc] p-4" />;
  }

  if (step === "printing") {
    if (isPending) {
      return <div className="border-t border-[#edf1f6] bg-[#f8fafc] p-4" />;
    }

    return (
      <div className="grid gap-3 border-t border-[#edf1f6] bg-[#f8fafc] p-4 sm:grid-cols-2">
        <button
          type="button"
          disabled={isPending}
          onClick={onBack}
          className="inline-flex h-14 items-center justify-center gap-2 rounded-lg border border-[#ccd6e2] bg-white px-5 text-base font-bold text-[#0f2544] transition hover:border-[#0b5ed7] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ArrowLeftIcon className="h-5 w-5" />
          Back
        </button>
        <button
          type="button"
          disabled={isPending}
          onClick={onPrint}
          className="inline-flex h-14 items-center justify-center gap-2 rounded-lg bg-[#0b5ed7] px-5 text-base font-bold text-white shadow-sm transition hover:bg-[#084fb8] disabled:cursor-not-allowed disabled:opacity-50"
        >
          Try Again
          <ArrowRightIcon className="h-5 w-5" />
        </button>
      </div>
    );
  }

  const nextDisabled =
    isPending ||
    ((step === "upload" || step === "settings" || step === "summary") && !hasFile);

  return (
    <div className="grid gap-3 border-t border-[#edf1f6] bg-[#f8fafc] p-4 sm:grid-cols-2">
      <button
        type="button"
        disabled={isPending}
        onClick={onBack}
        className="inline-flex h-14 items-center justify-center gap-2 rounded-lg border border-[#ccd6e2] bg-white px-5 text-base font-bold text-[#0f2544] transition hover:border-[#0b5ed7] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <ArrowLeftIcon className="h-5 w-5" />
        Back
      </button>

      {step === "payment" ? (
        <button
          type="button"
          disabled={!hasFile || isPending}
          onClick={onPrint}
          className="inline-flex h-14 items-center justify-center gap-2 rounded-lg bg-[#0b5ed7] px-5 text-base font-bold text-white shadow-sm transition hover:bg-[#084fb8] disabled:cursor-not-allowed disabled:opacity-50"
        >
          Start Printing
          <ArrowRightIcon className="h-5 w-5" />
        </button>
      ) : (
        <button
          type="button"
          disabled={nextDisabled}
          onClick={onNext}
          className="inline-flex h-14 items-center justify-center gap-2 rounded-lg bg-[#0b5ed7] px-5 text-base font-bold text-white shadow-sm transition hover:bg-[#084fb8] disabled:cursor-not-allowed disabled:opacity-50"
        >
          Next
          <ArrowRightIcon className="h-5 w-5" />
        </button>
      )}
    </div>
  );
}

function HomeStep({
  showHelp,
  onStart,
  onToggleHelp,
}: {
  showHelp: boolean;
  onStart: () => void;
  onToggleHelp: () => void;
}) {
  return (
    <div className="grid gap-5">
      <div className="relative overflow-hidden rounded-lg bg-[#f7fbff] px-5 py-6 text-center">
        <div className="absolute inset-x-0 bottom-0 h-24 bg-[#e8f2ff]" />
        <div className="relative">
          <h2 className="text-3xl font-extrabold text-[#0b5ed7] sm:text-4xl">
            PRINTING VENDO
          </h2>
          <p className="mt-1 text-base font-medium text-[#526070]">
            Fast - Easy - Affordable
          </p>
          <div className="mt-5 flex justify-center">
            <PrinterHeroIcon className="h-28 w-36 text-[#0b5ed7]" />
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <MenuButton
          label="Print Document"
          tone="blue"
          icon={<FileTextIcon className="h-9 w-9" />}
          onClick={onStart}
        />
        <MenuButton
          label="Pay & Print"
          tone="green"
          icon={<PaymentIcon className="h-9 w-9" />}
          onClick={onStart}
        />
        <MenuButton
          label="Check Prices"
          tone="yellow"
          icon={<TagIcon className="h-9 w-9" />}
          onClick={onStart}
        />
        <MenuButton
          label="Help / Instructions"
          tone="purple"
          icon={<HelpIcon className="h-9 w-9" />}
          onClick={onToggleHelp}
        />
      </div>

      {showHelp && (
        <div className="rounded-lg border border-[#bfdbfe] bg-[#eff6ff] p-4 text-center text-base font-semibold text-[#0f3f8f]">
          Choose a file, set print options, confirm the price, then start printing.
        </div>
      )}
    </div>
  );
}

function MenuButton({
  label,
  icon,
  tone,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  tone: "blue" | "green" | "yellow" | "purple";
  onClick: () => void;
}) {
  const tones = {
    blue: "bg-[#0b5ed7] hover:bg-[#084fb8]",
    green: "bg-[#20b24b] hover:bg-[#168b39]",
    yellow: "bg-[#f5b400] hover:bg-[#d69d00]",
    purple: "bg-[#6d28d9] hover:bg-[#5b21b6]",
  };

  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        "flex min-h-24 flex-col items-center justify-center gap-2 rounded-lg px-3 text-center text-base font-bold text-white shadow-sm transition",
        tones[tone],
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function UploadStep({
  file,
  fileInputKey,
  onFileChange,
}: {
  file: FileSnapshot | null;
  fileInputKey: number;
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  return (
    <div className="grid gap-5">
      <label
        htmlFor="document"
        className={cx(
          "flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed border-[#b7c5d8] bg-white p-5 text-center transition hover:border-[#0b5ed7] hover:bg-[#f7fbff]",
          file ? "min-h-52" : "min-h-80",
        )}
      >
        <UploadFileIcon className="h-28 w-28 text-[#0b5ed7]" />
        <span className="mt-4 text-2xl font-extrabold text-[#0b5ed7]">
          {file ? "Change File" : "Choose File"}
        </span>
        <span className="mt-2 text-sm font-medium text-[#526070]">
          Supported: PDF, DOCX, JPG, PNG
        </span>
      </label>

      <input
        key={fileInputKey}
        id="document"
        name="document"
        type="file"
        accept=".pdf,.doc,.docx,.ppt,.pptx,.jpg,.jpeg,.png,.txt"
        className="sr-only"
        onChange={onFileChange}
      />

      {file && (
        <div className="grid gap-4">
          <div className="rounded-lg border border-[#d9e1ec] bg-[#f8fafc] p-4">
            <p className="break-words text-lg font-bold text-[#111827]">
              {file.name}
            </p>
            <p className="mt-1 text-sm font-medium text-[#526070]">
              {formatBytes(file.size)} - {file.type}
            </p>
          </div>
          <DocumentPreview file={file} />
        </div>
      )}
    </div>
  );
}

function SettingsStep({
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
    <div className="grid gap-5">
      <section className="grid grid-cols-[1fr_auto] items-center gap-4 border-b border-[#e4eaf2] pb-5">
        <h3 className="text-base font-bold text-[#111827]">Copies</h3>
        <Stepper
          min={1}
          max={maxCopies}
          value={draft.copies}
          onChange={(value) => onChange("copies", value)}
        />
      </section>

      <OptionSection label="Color">
        <ChoiceButton
          selected={draft.colorMode === "black-white"}
          icon={<MonoIcon className="h-8 w-8" />}
          label="Black & White"
          onClick={() => onChange("colorMode", "black-white")}
        />
        <ChoiceButton
          selected={draft.colorMode === "color"}
          disabled={!supportsColor}
          icon={<ColorWheelIcon className="h-8 w-8" />}
          label="Colored"
          onClick={() => onChange("colorMode", "color")}
        />
      </OptionSection>

      <OptionSection label="Paper Size" columns={3}>
        {paperChoices.map((paperSize) => (
          <ChoiceButton
            key={paperSize}
            selected={draft.paperSize === paperSize}
            disabled={!paperSizes.includes(paperSize)}
            icon={<PaperIcon className="h-8 w-8" />}
            label={formatPaperLabel(paperSize)}
            onClick={() => onChange("paperSize", paperSize)}
          />
        ))}
      </OptionSection>

      <OptionSection label="Quality" columns={3}>
        {qualityChoices.map((quality) => (
          <ChoiceButton
            key={quality}
            selected={draft.quality === quality}
            icon={<QualityIcon className="h-8 w-8" />}
            label={formatQualityLabel(quality)}
            onClick={() => onChange("quality", quality)}
          />
        ))}
      </OptionSection>

      <section className="grid grid-cols-[1fr_auto] items-center gap-4 rounded-lg border border-[#d9e1ec] bg-[#f8fafc] p-4">
        <h3 className="text-base font-bold text-[#111827]">Total Pages</h3>
        <Stepper
          min={1}
          max={999}
          value={draft.pages}
          onChange={(value) => onChange("pages", value)}
        />
      </section>
    </div>
  );
}

function OptionSection({
  label,
  children,
  columns = 2,
}: {
  label: string;
  children: ReactNode;
  columns?: 2 | 3;
}) {
  return (
    <section className="border-b border-[#e4eaf2] pb-5">
      <h3 className="mb-3 text-base font-bold text-[#111827]">{label}</h3>
      <div
        className={cx(
          "grid gap-3",
          columns === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2",
        )}
      >
        {children}
      </div>
    </section>
  );
}

function ChoiceButton({
  label,
  icon,
  selected,
  disabled,
  onClick,
}: {
  label: string;
  icon: ReactNode;
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={cx(
        "flex min-h-16 items-center justify-center gap-3 rounded-lg border bg-white px-4 text-base font-bold shadow-sm transition",
        selected
          ? "border-[#0b5ed7] text-[#0b5ed7] ring-1 ring-[#0b5ed7]"
          : "border-[#d9e1ec] text-[#111827] hover:border-[#0b5ed7]",
        disabled && "cursor-not-allowed opacity-45",
      )}
    >
      {icon}
      {label}
    </button>
  );
}

function Stepper({
  min,
  max,
  value,
  onChange,
}: {
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="grid grid-cols-[3.5rem_3.5rem_3.5rem] items-center gap-3">
      <button
        type="button"
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
        className="flex h-11 items-center justify-center rounded-lg border border-[#d9e1ec] bg-white text-2xl font-bold text-[#0b5ed7] shadow-sm transition hover:border-[#0b5ed7] disabled:cursor-not-allowed disabled:text-[#b7c5d8]"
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
        className="h-11 rounded-lg border border-transparent bg-white text-center text-2xl font-bold text-[#111827] outline-none focus:border-[#0b5ed7]"
      />
      <button
        type="button"
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        className="flex h-11 items-center justify-center rounded-lg bg-[#0b5ed7] text-2xl font-bold text-white shadow-sm transition hover:bg-[#084fb8] disabled:cursor-not-allowed disabled:bg-[#b7c5d8]"
      >
        +
      </button>
    </div>
  );
}

function SummaryStep({
  draft,
  file,
  total,
}: {
  draft: PrintJobDraft;
  file: FileSnapshot | null;
  total: string;
}) {
  return (
    <div className="grid gap-5">
      <div className="rounded-lg border border-[#e4eaf2] bg-white p-5 shadow-sm">
        <h3 className="break-words text-lg font-bold text-[#111827]">
          {file?.name ?? "Document"}
        </h3>
        <dl className="mt-5 grid gap-4">
          <SummaryLine label="Total Pages" value={`${draft.pages}`} />
          <SummaryLine label="Copies" value={`${draft.copies}`} />
          <SummaryLine label="Print Type" value={formatColorLabel(draft.colorMode)} />
          <SummaryLine label="Paper Size" value={formatPaperLabel(draft.paperSize)} />
          <SummaryLine label="Quality" value={formatQualityLabel(draft.quality)} />
        </dl>

        <div className="mt-6 border-t border-[#e4eaf2] pt-5 text-center">
          <p className="text-base font-bold text-[#111827]">Total Price</p>
          <p className="mt-2 text-4xl font-extrabold text-[#0b5ed7]">{total}</p>
        </div>
      </div>
    </div>
  );
}

function SummaryLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-4 text-base">
      <dt className="font-medium text-[#111827]">{label}</dt>
      <dd className="text-right font-bold text-[#111827]">{value}</dd>
    </div>
  );
}

function PaymentStep({
  total,
  stationStatus,
}: {
  total: string;
  stationStatus: StationStatus;
}) {
  return (
    <div className="grid gap-5 text-center">
      <div>
        <h2 className="text-2xl font-extrabold text-[#111827]">Insert Payment</h2>
        <p className="mt-1 text-base font-medium text-[#526070]">
          Please insert the exact amount.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-[1fr_1fr]">
        <CoinSlot />
        <div className="grid gap-3 rounded-lg bg-[#f1f5f9] p-4">
          <AmountBox label="Amount Due" value={total} />
          <AmountBox label="Amount Inserted" value={formatMoney(0)} />
        </div>
      </div>

      <div className="rounded-lg bg-[#dbeafe] p-4 text-left text-base font-bold text-[#0b5ed7]">
        No change will be given. Please insert the exact amount.
      </div>

      <StationStatusBox status={stationStatus} />
    </div>
  );
}

function AmountBox({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-white p-4 text-center">
      <p className="text-sm font-bold text-[#111827]">{label}</p>
      <p className="mt-2 text-3xl font-extrabold text-[#0b5ed7]">{value}</p>
    </div>
  );
}

function CoinSlot() {
  return (
    <div className="rounded-lg border border-[#cbd5e1] bg-[#e5e7eb] p-4 shadow-inner">
      <p className="mx-auto w-fit rounded bg-white px-2 py-1 text-xs font-bold text-[#111827]">
        INSERT COINS
      </p>
      <div className="mx-auto mt-2 flex h-32 w-24 items-center justify-center rounded border border-[#9ca3af] bg-[#d1d5db] shadow-inner">
        <div className="h-24 w-3 rounded-full bg-[#111827]" />
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3">
        {["P1", "P5", "P10"].map((coin) => (
          <span
            key={coin}
            className="mx-auto flex h-9 w-9 items-center justify-center rounded-full border border-[#a16207] bg-[#facc15] text-xs font-bold text-[#111827]"
          >
            {coin}
          </span>
        ))}
      </div>
    </div>
  );
}

function StationStatusBox({ status }: { status: StationStatus }) {
  return (
    <div
      className={cx(
        "rounded-lg border p-3 text-left",
        status.tone === "success" &&
          "border-[#bbf7d0] bg-[#f0fdf4] text-[#047857]",
        status.tone === "error" &&
          "border-[#fecaca] bg-[#fef2f2] text-[#b42318]",
        status.tone === "neutral" &&
          "border-[#d9e1ec] bg-white text-[#526070]",
      )}
    >
      <p className="text-sm font-bold">{status.title}</p>
      <p className="mt-1 text-sm font-medium">{status.detail}</p>
    </div>
  );
}

function PrintingStep({
  progress,
  submitState,
  fileName,
}: {
  progress: number;
  submitState: SubmitState;
  fileName: string;
}) {
  const hasError = submitState.type === "error";

  return (
    <div className="flex min-h-[32rem] flex-col items-center justify-center text-center">
      <h2
        className={cx(
          "text-2xl font-extrabold",
          hasError ? "text-[#b42318]" : "text-[#0b5ed7]",
        )}
      >
        {hasError ? "Printing needs attention" : "Printing your document..."}
      </h2>
      <p className="mt-3 max-w-sm break-words text-base font-medium text-[#526070]">
        {hasError ? submitState.message : fileName}
      </p>

      <PrinterHeroIcon className="mt-7 h-36 w-44 text-[#143c69]" />

      <p className="mt-5 text-xl font-bold text-[#111827]">
        Progress: {progress}%
      </p>
      <div className="mt-4 h-5 w-full max-w-sm overflow-hidden rounded-full bg-[#e5e7eb]">
        <div
          className={cx(
            "h-full rounded-full transition-all duration-300",
            hasError ? "bg-[#ef4444]" : "bg-[#0b5ed7]",
          )}
          style={{ width: `${progress}%` }}
        />
      </div>
    </div>
  );
}

function DoneStep({
  countdown,
  job,
  onReset,
}: {
  countdown: number;
  job: QueuedPrintJob | null;
  onReset: () => void;
}) {
  return (
    <div className="flex min-h-[32rem] flex-col items-center justify-center text-center">
      <div className="flex h-32 w-32 items-center justify-center rounded-full bg-[#20b24b] text-white shadow-[0_12px_24px_rgba(32,178,75,0.25)]">
        <CheckIcon className="h-20 w-20" />
      </div>
      <h2 className="mt-7 text-3xl font-extrabold text-[#20b24b]">
        Print Complete!
      </h2>
      <p className="mt-3 text-xl font-medium text-[#111827]">
        Thank you for using Printing Vendo.
      </p>
      <p className="mt-4 text-sm font-medium text-[#526070]">
        Job: {job?.id ?? "Done"} - Resetting in {countdown}s
      </p>

      <button
        type="button"
        onClick={onReset}
        className="mt-10 inline-flex h-16 min-w-72 items-center justify-center gap-3 rounded-lg bg-[#0b5ed7] px-8 text-2xl font-extrabold text-white shadow-sm transition hover:bg-[#084fb8]"
      >
        <HomeIcon className="h-8 w-8" />
        Print Again
      </button>
    </div>
  );
}

function DocumentPreview({ file }: { file: FileSnapshot }) {
  if (file.previewKind === "file") {
    return (
      <div className="flex min-h-48 flex-col items-center justify-center rounded-lg border border-[#d9e1ec] bg-white p-5 text-center">
        <FileTextIcon className="h-14 w-14 text-[#0b5ed7]" />
        <p className="mt-3 max-w-md break-words text-lg font-bold text-[#111827]">
          {file.name}
        </p>
      </div>
    );
  }

  return (
    <div className="h-72 overflow-hidden rounded-lg border border-[#d9e1ec] bg-white">
      <object
        data={file.previewUrl}
        type={getPreviewMime(file)}
        className="h-full w-full"
        aria-label={`Preview of ${file.name}`}
      >
        <div className="flex h-full flex-col items-center justify-center p-6 text-center">
          <h2 className="text-2xl font-bold text-[#111827]">{file.name}</h2>
          <p className="mt-2 text-base text-[#526070]">
            This browser cannot show a preview.
          </p>
        </div>
      </object>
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

function formatColorLabel(colorMode: ColorMode): string {
  return colorMode === "color" ? "Colored" : "Black & White";
}

function formatPaperLabel(paperSize: PaperSize): string {
  if (paperSize === "Letter") {
    return "Short";
  }

  if (paperSize === "Legal") {
    return "Long";
  }

  return "A4";
}

function formatQualityLabel(quality: PrintQuality): string {
  if (quality === "draft") {
    return "Draft";
  }

  if (quality === "high") {
    return "High";
  }

  return "Standard";
}

function getStationStatus(
  agentConnection: AgentConnection,
  isLocalApp: boolean,
  agentHealth: LocalAgentHealth | null,
): StationStatus {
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

function ArrowLeftIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M15 19 8 12l7-7"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function ArrowRightIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="m9 5 7 7-7 7"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function UploadFileIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 96 96" fill="none" aria-hidden="true">
      <path
        d="M28 10h28l18 18v58H28V10Z"
        fill="white"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinejoin="round"
      />
      <path
        d="M56 10v20h18"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinejoin="round"
      />
      <path
        d="M48 68V42m0 0L36 54m12-12 12 12"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function PrinterHeroIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 160 130" fill="none" aria-hidden="true">
      <path
        d="M50 42V16h60v26"
        stroke="currentColor"
        strokeWidth="6"
        strokeLinejoin="round"
      />
      <path
        d="M30 42h100a12 12 0 0 1 12 12v42H18V54a12 12 0 0 1 12-12Z"
        fill="currentColor"
      />
      <path d="M48 84h64v38H48V84Z" fill="white" stroke="currentColor" strokeWidth="5" />
      <path
        d="M60 98h40M60 110h40"
        stroke="currentColor"
        strokeWidth="5"
        strokeLinecap="round"
      />
      <circle cx="35" cy="60" r="5" fill="white" opacity="0.85" />
      <circle cx="126" cy="60" r="5" fill="white" opacity="0.85" />
    </svg>
  );
}

function FileTextIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M6 3h8l4 4v14H6V3Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M14 3v5h4M9 12h6M9 16h6" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

function PaymentIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 7h16v12H4V7Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path d="M4 10h16M8 15h4" stroke="currentColor" strokeWidth="2" />
      <circle cx="17" cy="15" r="2" fill="currentColor" />
    </svg>
  );
}

function TagIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M4 12 12 4h7v7l-8 8-7-7Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="8" r="1.5" fill="currentColor" />
    </svg>
  );
}

function HelpIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="2" />
      <path
        d="M9.8 9a2.4 2.4 0 0 1 4.6 1c0 1.8-2.4 2-2.4 4"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="12" cy="17" r="1.2" fill="currentColor" />
    </svg>
  );
}

function GearIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z"
        stroke="currentColor"
        strokeWidth="2"
      />
      <path
        d="M4 13.5v-3l2.2-.7.6-1.4L5.7 6.3l2.1-2.1 2.1 1.1 1.4-.6L12 2h3l.7 2.7 1.4.6 2.1-1.1 2.1 2.1-1.1 2.1.6 1.4 2.2.7v3l-2.2.7-.6 1.4 1.1 2.1-2.1 2.1-2.1-1.1-1.4.6L15 22h-3l-.7-2.7-1.4-.6-2.1 1.1-2.1-2.1 1.1-2.1-.6-1.4L4 13.5Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function MonoIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="#ffffff" stroke="#d9e1ec" />
      <path d="M12 3a9 9 0 0 1 0 18V3Z" fill="#111827" />
    </svg>
  );
}

function ColorWheelIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3a9 9 0 0 1 9 9h-9V3Z" fill="#ef4444" />
      <path d="M21 12a9 9 0 0 1-9 9v-9h9Z" fill="#22c55e" />
      <path d="M12 21a9 9 0 0 1-9-9h9v9Z" fill="#2563eb" />
      <path d="M3 12a9 9 0 0 1 9-9v9H3Z" fill="#facc15" />
    </svg>
  );
}

function PaperIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M7 3h10v18H7V3Z" stroke="currentColor" strokeWidth="2" />
      <path d="M10 8h4M10 12h4" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
}

function QualityIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3 14.6 8.4l5.9.8-4.3 4.2 1 5.9L12 16.5l-5.2 2.8 1-5.9-4.3-4.2 5.9-.8L12 3Z"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M12 8.2v5.3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="m5 12 5 5L20 7"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function HomeIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="m3 11 9-7 9 7" fill="currentColor" />
      <path d="M6 10v10h12V10l-6-5-6 5Z" fill="currentColor" />
      <path d="M10 20v-6h4v6" fill="white" opacity="0.9" />
    </svg>
  );
}
