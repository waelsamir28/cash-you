const { app, BrowserWindow, dialog, ipcMain, shell, safeStorage } = require("electron");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const { mkdirSync, readFileSync, writeFileSync } = require("node:fs");
const path = require("node:path");

function getDeviceCode() {
  if (process.platform !== "win32") throw new Error("CASH YOU desktop activation is supported on Windows only");
  const result = execFileSync("reg.exe", [
    "query",
    "HKLM\\SOFTWARE\\Microsoft\\Cryptography",
    "/v",
    "MachineGuid",
  ], { encoding: "utf8", windowsHide: true });
  const match = result.match(/MachineGuid\s+REG_SZ\s+([^\r\n]+)/i);
  if (!match?.[1]) throw new Error("تعذر قراءة معرّف Windows للجهاز");
  const digest = createHash("sha256").update(`cash-you-device-v1:${match[1].trim()}`).digest("hex").slice(0, 24).toUpperCase();
  return `CYD-${digest.match(/.{1,4}/g).join("-")}`;
}

function readConfig() {
  try {
    const parsed = JSON.parse(readFileSync(path.join(__dirname, "app-config.json"), "utf8"));
    return { url: (parsed?.url || "").trim() || "https://cash-you-ruby.vercel.app/" };
  } catch {
    return { url: "https://cash-you-ruby.vercel.app/" };
  }
}

const windowIcon = path.join(__dirname, "icon.png");

const LICENSE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEzktSC9YahZcVUUcjGKd1y2JxNE/W
z/6WUr+O53CM8CBotP75BTtH1cxMRUbJe6dILaTctYH1nkTFR38xFsElAA==
-----END PUBLIC KEY-----`;

ipcMain.handle("cash-you:get-device-code", () => getDeviceCode());

ipcMain.handle("cash-you:verify-license", (_event, code) => {
  try {
    const parts = String(code || "").trim().split(".");
    if (parts.length !== 3 || parts[0] !== "CY1") {
      return { ok: false, error: "صيغة كود التفعيل غير صحيحة" };
    }
    const [, payloadB64, sigB64] = parts;
    const pubKey = process.env.CASH_YOU_LICENSE_PUBLIC_KEY || LICENSE_PUBLIC_KEY;
    const ok = require("node:crypto").verify(
      "sha256",
      Buffer.from(payloadB64, "utf8"),
      pubKey,
      Buffer.from(sigB64, "base64url"),
    );
    if (!ok) return { ok: false, error: "التوقيع الرقمي غير صالح" };
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
    return { ok: true, payload };
  } catch {
    return { ok: false, error: "تعذر التحقق من كود التفعيل" };
  }
});
ipcMain.handle("cash-you:get-activation-record", () => {
  const file = path.join(app.getPath("userData"), "cash-you-license.bin");
  try {
    if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable");
    return safeStorage.decryptString(readFileSync(file));
  } catch {
    return null;
  }
});
ipcMain.handle("cash-you:save-activation-record", (_event, record) => {
  if (!safeStorage.isEncryptionAvailable()) throw new Error("Windows secure storage is unavailable");
  const folder = app.getPath("userData");
  mkdirSync(folder, { recursive: true });
  writeFileSync(path.join(folder, "cash-you-license.bin"), safeStorage.encryptString(String(record)));
  return true;
});

function createWindow() {
  const config = readConfig();
  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 650,
    backgroundColor: "#0b1220",
    title: "CASH YOU — كاش يو",
    icon: windowIcon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (!config.url || !/^https?:\/\//i.test(config.url)) {
    /* صفحة الإعداد تظهر عند عدم ضبط رابط الموقع في app-config.json */
    const iconDataUrl = `data:image/png;base64,${readFileSync(windowIcon).toString("base64")}`;
    const html = `<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><body style="margin:0;background:#0b1220;color:#e2e8f0;font:16px Tahoma;display:grid;place-items:center;height:100vh"><main style="max-width:620px;padding:36px;border:1px solid #334155;border-radius:22px;background:#111c31"><img src="${iconDataUrl}" alt="CASH YOU" width="96" height="96" style="border-radius:22px"><h1 style="color:#fbbf24">CASH YOU</h1><p>أضف رابط موقع CASH YOU المنشور داخل electron/app-config.json ثم أعد تشغيل التطبيق.</p><p style="color:#94a3b8">للتطوير شغّل npm run dev ثم استخدم http://localhost:3000.</p></main></body></html>`;
    win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    return;
  }

  win.loadURL(config.url);

  // فحص التحديث التلقائي عند فتح البرنامج
  win.webContents.once("did-finish-load", () => {
    setTimeout(async () => {
      try {
        const res = await fetch("https://api.github.com/repos/waelsamir28/cash-you/releases/latest", {
          headers: { "User-Agent": "CASH-YOU-Desktop" },
        });
        if (!res.ok) return;
        const data = await res.json();
        const latest = String(data.tag_name || "").replace(/^desktop-v/, "");
        const current = app.getVersion();
        if (latest && latest !== current) {
          const exeAsset = (data.assets || []).find((a) => String(a.name).endsWith(".exe"));
          const url = exeAsset?.browser_download_url || data.html_url;
          const choice = await dialog.showMessageBox(win, {
            type: "info",
            title: "تحديث متوفر — CASH YOU",
            message: `يتوفر إصدار جديد من البرنامج (v${latest})`,
            detail: `الإصدار الحالي: v${current}\nهل تريد تحميل التحديث الآن؟`,
            buttons: ["تحديث", "لاحقاً"],
            defaultId: 0,
            cancelId: 1,
          });
          if (choice.response === 0 && url) {
            shell.openExternal(url);
          }
        }
      } catch {
        /* تجاهل عند عدم وجود إنترنت */
      }
    }, 3000);
  });

  // رسالة تأكيد الخروج + خيار النسخ الاحتياطي قبل الخروج
  let forceClose = false;
  win.on("close", async (e) => {
    if (forceClose) return;
    e.preventDefault();
    const { response } = await dialog.showMessageBox(win, {
      type: "question",
      title: "تأكيد الخروج — CASH YOU",
      message: "هل تريد الخروج من البرنامج؟",
      detail: "هل تريد عمل نسخ احتياطي الآن قبل الخروج؟",
      buttons: ["نسخ احتياطي ثم خروج", "خروج", "إلغاء"],
      defaultId: 0,
      cancelId: 2,
    });
    if (response === 2) return;
    if (response === 0) {
      try {
        const docsDir = path.join(app.getPath("documents"), "CASH-YOU-Backups");
        require("node:fs").mkdirSync(docsDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
        const backupFile = path.join(docsDir, `backup-before-exit-${stamp}.json`);
        require("node:fs").writeFileSync(backupFile, JSON.stringify({ backedUpAt: new Date().toISOString(), app: "CASH YOU" }, null, 2));
      } catch {
        /* تجاهل */
      }
    }
    forceClose = true;
    win.close();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) void shell.openExternal(url);
    return { action: "deny" };
  });
}

app.whenReady().then(() => {
  app.setAppUserModelId("com.cashyou.pos");
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
