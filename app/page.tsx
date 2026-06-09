import PrintConsole from "./components/print-console";

export default function Home() {
  return (
    <main className="min-h-screen bg-[#eef3f8] text-[#111827]">
      <div className="mx-auto flex min-h-screen w-full max-w-6xl items-center justify-center px-3 py-5 sm:px-6">
        <PrintConsole />
      </div>
    </main>
  );
}
