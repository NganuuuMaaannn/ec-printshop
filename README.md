## EC Printshop

This is a tablet-friendly print kiosk built with Next.js. The app can be deployed to Vercel, while actual printer control runs on the Windows PC that has the printer connected.

## Local development

Run the development server:

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Printing from a Vercel deployment

Vercel cannot directly see USB or Windows printers. To print from the PC that opened the deployed site, run the local print agent on that same PC:

```bash
npm run print-agent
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
