// Temporary production-only entrypoint. Every route, including static assets
// and APIs, is intercepted before any gameplay, account or database code runs.
// Revert the maintenance commit to restore the normal production entrypoint.

const PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="theme-color" content="#0b1019">
  <meta name="robots" content="noindex, nofollow">
  <title>Discordiny — Maintenance</title>
  <style>
    :root{color-scheme:dark;font-family:system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#0b1019;color:#edf2f8}
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;min-height:100dvh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 20%,#26364d 0,transparent 58%),#0b1019}
    main{width:min(100%,560px);padding:clamp(28px,6vw,52px);background:#121b28;border:1px solid #41516a;border-radius:12px;box-shadow:0 24px 80px #0007}
    .brand{margin:0 0 32px;font-size:.95rem;font-weight:700;letter-spacing:.21em;color:#bed0e5}
    .status{display:flex;align-items:center;gap:10px;margin:0 0 12px;font-size:.76rem;letter-spacing:.11em;font-weight:700;color:#f4c578;text-transform:uppercase}
    .status::before{content:"";width:9px;height:9px;flex-shrink:0;border-radius:50%;background:#e8ae59;box-shadow:0 0 14px #e8ae5980}
    h1{font-size:clamp(2rem,6vw,2.85rem);line-height:1.12;letter-spacing:-.035em;margin:0 0 16px}
    .copy{margin:0;color:#b1bfce;font-size:1rem;line-height:1.65}
    .note{border-top:1px solid #354354;margin:28px 0 0;padding-top:18px;color:#8da0b5;font-size:.85rem;line-height:1.5}
  </style>
</head>
<body>
  <main>
    <p class="brand">DISCORDINY</p>
    <p class="status">Temporary maintenance</p>
    <h1>We'll be back.</h1>
    <p class="copy">The main website is temporarily unavailable while we prepare and test the next update.</p>
    <p class="note">Thank you for your patience. Please check back later.</p>
  </main>
</body>
</html>`;

export function maintenanceResponse(request: Request): Response {
  const path = new URL(request.url).pathname;
  const isApi = path === "/api" || path.startsWith("/api/");
  const headers = new Headers({
    "Content-Type": isApi ? "application/json; charset=utf-8" : "text/html; charset=utf-8",
    "Cache-Control": "no-store, max-age=0, must-revalidate",
    "Retry-After": "3600",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    "Referrer-Policy": "no-referrer",
  });
  const body = isApi ? JSON.stringify({error:"Discordiny is temporarily under maintenance.",maintenance:true}) : PAGE;
  return new Response(request.method === "HEAD" ? null : body, {status:503,headers});
}

export default { fetch: maintenanceResponse };
