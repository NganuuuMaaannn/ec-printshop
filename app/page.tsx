import PrintConsole from "./components/print-console";

export default function Home() {
  return (
    <main className="min-h-screen bg-[#e7edf3] text-[#111827]">
      <div className="mx-auto flex min-h-screen w-full max-w-6xl flex-col gap-4 px-3 py-4 sm:px-6 lg:px-8">
        <header className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-[#c7d0dc] bg-white px-4 py-3 shadow-sm">
          <div>
            <p className="text-sm font-semibold uppercase tracking-[0.08em] text-[#0f766e]">
              Print Kiosk
            </p>
            <h1 className="mt-1 text-2xl font-semibold text-[#111827] sm:text-3xl">
              EC Printshop
            </h1>
          </div>
          <div className="flex flex-wrap gap-2 text-sm font-medium">
            <span className="rounded-full border border-[#bae6fd] bg-[#ecfeff] px-3 py-1.5 text-[#155e75]">
              Customer print
            </span>
            <span className="rounded-full border border-[#bbf7d0] bg-[#f0fdf4] px-3 py-1.5 text-[#166534]">
              Shop printer
            </span>
          </div>
        </header>

        <PrintConsole />
      </div>
    </main>
  );
}
