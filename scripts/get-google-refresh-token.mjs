// One-time script: grants this app offline access to your Gmail + Drive and
// captures a refresh_token, which it appends to .env. Run once locally:
//   node scripts/get-google-refresh-token.mjs
import { google } from "googleapis";
import { createServer } from "http";
import { readFileSync, appendFileSync, existsSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { exec } from "child_process";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const envPath = path.join(__dirname, "..", ".env");

function loadEnv() {
  const out = {};
  if (!existsSync(envPath)) return out;
  for (const line of readFileSync(envPath, "utf8").split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const env = loadEnv();
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID || env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || env.GOOGLE_CLIENT_SECRET;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error("Missing GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET in .env");
  process.exit(1);
}

const PORT = 51823;
const REDIRECT_URI = `http://localhost:${PORT}/oauth2callback`;

const SCOPES = [
  "https://www.googleapis.com/auth/gmail.modify", // read/send/trash/labels/drafts, NOT permanent delete
  "https://www.googleapis.com/auth/drive", // full Drive access; "delete" tools will only ever trash, never files.delete
];

const oauth2Client = new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET, REDIRECT_URI);

const authUrl = oauth2Client.generateAuthUrl({
  access_type: "offline",
  prompt: "consent", // forces a refresh_token even if you've consented before
  scope: SCOPES,
});

console.log("\nOpen this URL and approve access (opening your browser now)...\n");
console.log(authUrl + "\n");

const openCmd =
  process.platform === "win32" ? `start "" "${authUrl}"` : process.platform === "darwin" ? `open "${authUrl}"` : `xdg-open "${authUrl}"`;
exec(openCmd, () => {});

const server = createServer(async (req, res) => {
  if (!req.url.startsWith("/oauth2callback")) {
    res.writeHead(404);
    res.end();
    return;
  }

  const url = new URL(req.url, REDIRECT_URI);
  const code = url.searchParams.get("code");
  const error = url.searchParams.get("error");

  if (error) {
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`<html><body><h2>Authorization failed: ${error}</h2>You can close this tab.</body></html>`);
    console.error("Authorization denied:", error);
    server.close();
    process.exit(1);
  }

  try {
    const { tokens } = await oauth2Client.getToken(code);
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(`<html><body><h2>Success — you can close this tab.</h2></body></html>`);

    if (!tokens.refresh_token) {
      console.error(
        "\nNo refresh_token returned. This usually means you've already consented before.\n" +
          "Go to https://myaccount.google.com/permissions, remove access for this app, then re-run this script."
      );
      server.close();
      process.exit(1);
    }

    appendFileSync(envPath, `GOOGLE_REFRESH_TOKEN=${tokens.refresh_token}\n`);
    console.log("\nSaved GOOGLE_REFRESH_TOKEN to .env — you're done. Closing.\n");
    server.close();
    process.exit(0);
  } catch (err) {
    console.error("Token exchange failed:", err.message);
    server.close();
    process.exit(1);
  }
});

server.listen(PORT, () => {
  console.log(`Waiting for you to approve in the browser (listening on ${REDIRECT_URI})...`);
});

setTimeout(() => {
  console.error("\nTimed out waiting for authorization (5 min). Re-run the script to try again.");
  process.exit(1);
}, 5 * 60 * 1000);
