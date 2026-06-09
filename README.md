## EC Printshop

This is a tablet-friendly print kiosk built with Next.js. The app can be deployed to Vercel, while actual printer control runs on the Windows PC that has the printer connected.

## Installation

Use this setup on every Windows PC/unit that has a printer connected.

Requirements:

- Windows PC with the printer driver installed
- Node.js LTS installed
- SumatraPDF installed for automatic PDF printing
- This project folder copied to the PC
- Your deployed Vercel site URL

First, test the printer from Windows. If Windows cannot print a test page, the kiosk will not be able to print either.

Open PowerShell in the project folder:

```powershell
cd C:\ec-printshop
npm install
```

Install the print agent so it starts automatically after Windows login:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\install-print-agent-startup.ps1
```

Start the print agent now without restarting:

```powershell
powershell -ExecutionPolicy Bypass -WindowStyle Hidden -File .\scripts\run-print-agent-hidden.ps1
```

Check that the PC can see the local print agent:

```powershell
Invoke-RestMethod http://127.0.0.1:17777/health
```

After that, open the deployed Vercel site in Chrome on the same PC.

Printer selection is automatic. The system will use the Windows default real printer, an Epson printer if found, or the first real non-virtual printer. It ignores virtual printers like PDF, XPS, OneNote, and Fax.

Only set `PRINTSHOP_PRINTER_NAME` if the PC has multiple real printers and you want to force one specific printer:

```powershell
[Environment]::SetEnvironmentVariable("PRINTSHOP_PRINTER_NAME", "EPSON L360 Series", "User")
```

Restart Windows or rerun the hidden agent after changing that setting.

## Local development

Run the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Printing from a Vercel deployment

Vercel cannot directly see USB or Windows printers. To print from the PC that opened the deployed site, run the local print agent on that same PC.

For a simple double-click launcher:

```powershell
.\scripts\start-print-agent.bat
```

To make the agent start automatically after Windows login:

```powershell
.\scripts\install-print-agent-startup.ps1
```

To remove the automatic startup shortcut:

```powershell
.\scripts\uninstall-print-agent-startup.ps1
```

Then open the deployed Vercel site in the browser on that PC. The site sends the uploaded file to `http://127.0.0.1:17777`, and the agent sends it to the connected printer.

For PDF auto-printing, install SumatraPDF or set `PRINTSHOP_SUMATRA_PATH` to the full `SumatraPDF.exe` path.

Optional environment variables for the local agent in PowerShell:

```powershell
$env:PRINTSHOP_PRINTER_NAME = "EPSON L360 Series"
$env:PRINTSHOP_AGENT_PORT = "17777"
$env:PRINTSHOP_ALLOWED_ORIGINS = "https://your-project.vercel.app"
npm run print-agent
```

By default, the agent allows local development origins and `*.vercel.app`. Set `PRINTSHOP_ALLOWED_ORIGINS` when using a custom domain.

## Deployment

Deploy the Next.js app to Vercel normally. No printer driver is needed on Vercel, because printing is handled by the local agent on each kiosk PC.

The browser-side agent URL defaults to `http://127.0.0.1:17777`. If you change the agent port, set this in Vercel:

```bash
NEXT_PUBLIC_PRINTSHOP_AGENT_URL="http://127.0.0.1:17777"
```
