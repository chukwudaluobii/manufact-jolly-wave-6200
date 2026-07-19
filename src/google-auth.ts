import { google } from "googleapis";

let cachedClient: InstanceType<typeof google.auth.OAuth2> | null = null;

export function getGoogleAuthClient() {
  if (cachedClient) return cachedClient;

  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const refreshToken = process.env.GOOGLE_REFRESH_TOKEN;

  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      "Google OAuth is not configured. Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, and GOOGLE_REFRESH_TOKEN " +
        "(run scripts/get-google-refresh-token.mjs to obtain a refresh token)."
    );
  }

  const client = new google.auth.OAuth2(clientId, clientSecret);
  client.setCredentials({ refresh_token: refreshToken });
  cachedClient = client;
  return client;
}

export function getDriveClient() {
  return google.drive({ version: "v3", auth: getGoogleAuthClient() });
}

export function getGmailClient() {
  return google.gmail({ version: "v1", auth: getGoogleAuthClient() });
}

export function getSheetsClient() {
  return google.sheets({ version: "v4", auth: getGoogleAuthClient() });
}
