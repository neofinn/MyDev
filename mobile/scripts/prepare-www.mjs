// Puts what the app carries inside it into www/: the terminal (xterm.js), the server installer and the settings
// below. Runs after `npm ci`/`npm install` and before `cap sync` (npm run sync / android:debug).
//   RELAYDOCK_URL       server offered on the Sign in screen (default https://mydev.kokalscm.tech)
//   RELAYDOCK_APP_NAME  name shown on the start screen (default RelayDock)
import { copyFileSync, mkdirSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const www = join(root, "www");
const vendor = join(www, "vendor");
mkdirSync(vendor, { recursive: true });
const copy = (from, to) => copyFileSync(join(root, from), join(www, to));

copy("node_modules/@xterm/xterm/lib/xterm.js", "vendor/xterm.js");
copy("node_modules/@xterm/xterm/css/xterm.css", "vendor/xterm.css");
copy("node_modules/@xterm/addon-fit/lib/addon-fit.js", "vendor/addon-fit.js");
copy("assets/icon-only.png", "vendor/icon.png");

// The installer the setup screen runs on the user's VPS (the same one the web app serves at /install.sh).
const installer = join(root, "..", "deploy", "hostinger", "bootstrap.sh");
if (!existsSync(installer)) throw new Error(`Missing ${installer}`);
copyFileSync(installer, join(vendor, "install.sh"));

const config = {
  serverUrl: process.env.RELAYDOCK_URL || "https://mydev.kokalscm.tech",
  appName: process.env.RELAYDOCK_APP_NAME || "RelayDock",
};
writeFileSync(join(vendor, "config.js"), `window.RD_CONFIG = ${JSON.stringify(config)};\n`);
console.log("www ready:", config);
