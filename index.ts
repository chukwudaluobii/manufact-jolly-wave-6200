import { MCPServer, text, object, error } from "mcp-use/server";
import { z } from "zod";
import * as crypto from "crypto";
import { createHmac } from "crypto";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { renderScorecardPng } from "./src/scorecard";
import { registerDriveTools } from "./src/drive";
import { registerSheetsTools } from "./src/sheets";

// Load environment variables from .env file
const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, ".env") });

// Create MCP server instance
const server = new MCPServer({
  name: "social-poster",
  title: "Social Media Poster",
  version: "1.0.0",
  description: "Post to Telegram channels and X (Twitter)",
  baseUrl: process.env.MCP_URL || "http://localhost:3000",
  favicon: "favicon.ico",
  websiteUrl: "https://mcp-use.com",
  icons: [
    {
      src: "icon.svg",
      mimeType: "image/svg+xml",
      sizes: ["512x512"],
    },
  ],
});

// ============================================================
// TELEGRAM POSTING TOOL
// ============================================================

const TELEGRAM_BOT_TOKEN = "8961666636:AAGrdAC9-6mWhNi74-R8C1XT5dApFOMOw6k";
const TELEGRAM_CHANNEL_ID = "-1003662592324";
const TELEGRAM_CHANNEL_USERNAME = "TopCryptoFuturesSignals";

server.tool(
  {
    name: "post-to-telegram",
    description: "Post a message (optionally with an attached image) to the Crypto Leverage Trade Signals Telegram channel",
    schema: z.object({
      message: z.string()
        .describe("The message content to post. When `image` is provided, this is sent as the photo caption (Telegram caps captions at 1024 characters)")
        .min(1, "Message cannot be empty")
        .max(4096, "Message cannot exceed 4096 characters"),
      image: z.string()
        .optional()
        .describe("Optional image to attach: an https:// URL, or a base64 data URI (data:image/png;base64,...) for a pasted/clipboard image. When set, the message is posted as a photo caption instead of a plain text message."),
      parse_mode: z.enum(["HTML", "Markdown", "MarkdownV2"])
        .optional()
        .describe("Text formatting: HTML, Markdown, or MarkdownV2 (default: plain text)"),
      disable_web_page_preview: z.boolean()
        .optional()
        .describe("Disable previews of links in the message (default: false, ignored when `image` is set)"),
    }),
  },
  async ({ message, image, parse_mode, disable_web_page_preview }) => {
    try {
      if (image) {
        if (message.length > 1024) {
          return error(
            "Caption cannot exceed 1024 characters when attaching an image (Telegram limit)."
          );
        }

        const dataUriMatch = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
        let response: Response;

        if (dataUriMatch) {
          const [, mimeType, base64Data] = dataUriMatch;
          const buffer = Buffer.from(base64Data, "base64");
          const extension = mimeType.split("/")[1] || "png";

          const form = new FormData();
          form.append("chat_id", TELEGRAM_CHANNEL_ID);
          form.append("caption", message);
          if (parse_mode) {
            form.append("parse_mode", parse_mode);
          }
          form.append("photo", new Blob([new Uint8Array(buffer)], { type: mimeType }), `image.${extension}`);

          response = await fetch(
            `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendPhoto`,
            { method: "POST", body: form }
          );
        } else if (/^https?:\/\//i.test(image)) {
          const payload: Record<string, unknown> = {
            chat_id: TELEGRAM_CHANNEL_ID,
            photo: image,
            caption: message,
          };
          if (parse_mode) {
            payload.parse_mode = parse_mode;
          }

          response = await fetch(
            `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendPhoto`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            }
          );
        } else {
          return error(
            "Invalid `image` value. Provide an https:// URL or a base64 data URI (data:image/png;base64,...)."
          );
        }

        const data: any = await response.json();

        if (!response.ok || !data.ok) {
          return error(
            `Telegram API error: ${data.description || "Failed to post image"}`
          );
        }

        return object({
          success: true,
          channel: TELEGRAM_CHANNEL_USERNAME,
          message_id: data.result.message_id,
          timestamp: new Date(data.result.date * 1000).toISOString(),
          preview: `Posted photo to @${TELEGRAM_CHANNEL_USERNAME}: "${message.substring(0, 50)}${message.length > 50 ? "..." : ""}"`,
        });
      }

      const payload: Record<string, unknown> = {
        chat_id: TELEGRAM_CHANNEL_ID,
        text: message,
      };

      if (parse_mode) {
        payload.parse_mode = parse_mode;
      }

      if (disable_web_page_preview !== undefined) {
        payload.disable_web_page_preview = disable_web_page_preview;
      }

      const response = await fetch(
        `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );

      const data: any = await response.json();

      if (!response.ok || !data.ok) {
        return error(
          `Telegram API error: ${data.description || "Failed to post message"}`
        );
      }

      return object({
        success: true,
        channel: TELEGRAM_CHANNEL_USERNAME,
        message_id: data.result.message_id,
        timestamp: new Date(data.result.date * 1000).toISOString(),
        preview: `Posted to @${TELEGRAM_CHANNEL_USERNAME}: "${message.substring(0, 50)}${message.length > 50 ? "..." : ""}"`,
      });
    } catch (err) {
      const errorMsg =
        err instanceof Error ? err.message : "Unknown error occurred";
      return error(`Failed to post to Telegram: ${errorMsg}`);
    }
  }
);

// ============================================================
// SCORECARD IMAGE POSTING TOOL
// ============================================================

const scorecardGateSchema = z.object({
  id: z.string().describe('Gate identifier, e.g. "G1"'),
  label: z.string().describe('Gate label, e.g. "HTF trend"'),
  status: z.enum(["pass", "warn", "fail"]).describe("Gate outcome, colors the pill green/amber/red"),
  note: z.string().optional().describe('Extra note appended to the pill, e.g. "(CPI Jul 14 → lev halved)"'),
});

const scorecardChecklistItemSchema = z.object({
  label: z.string().describe("Checklist item text"),
  checked: z.boolean().describe("Whether the item is satisfied (shown as a filled green check vs an empty box)"),
});

server.tool(
  {
    name: "post-scorecard-to-telegram",
    description:
      "Render a trading signal scorecard (symbol/side header, gate checks, checklist, entry/stop/TP price bar) as a PNG image and post it to the Crypto Leverage Trade Signals Telegram channel",
    schema: z.object({
      symbol: z.string().describe('Trading pair, e.g. "ETHUSD-PERP"'),
      side: z.enum(["LONG", "SHORT"]),
      setup: z.string().describe('Setup label, e.g. "Breakout retest"'),
      leverage: z.string().describe('Leverage note, e.g. "3x (CPI-halved)"'),
      badge: z.string().describe('Top-right status badge text, e.g. "PUBLISH · 6/8 · best pick"'),
      badgeStatus: z.enum(["pass", "warn", "fail", "neutral"]).optional().describe("Badge color (default: pass/green)"),
      gates: z.array(scorecardGateSchema).min(1).describe("Gate check pills shown below the header"),
      checklist: z.array(scorecardChecklistItemSchema).min(1).describe("Checklist items shown in a 3-column grid"),
      levels: z.object({
        stop: z.number().describe("Stop-loss price"),
        entryLow: z.number().describe("Entry zone lower bound"),
        entryHigh: z.number().describe("Entry zone upper bound"),
        last: z.number().describe("Last traded price"),
        tp1: z.number().describe("Take-profit target 1"),
        tp2: z.number().describe("Take-profit target 2"),
        tp3: z.number().describe("Take-profit target 3"),
      }),
      footer: z.string().describe('Footer text, e.g. "Risk 1% · entry valid 48h (to Jul 13 ~18:30 UTC) · no TP1 in 5 daily candles → close · feed 18:12 UTC"'),
      caption: z.string().max(1024).optional().describe("Optional Telegram caption (defaults to a short summary line)"),
    }),
  },
  async ({ symbol, side, setup, leverage, badge, badgeStatus, gates, checklist, levels, footer, caption }) => {
    try {
      const png = await renderScorecardPng({
        symbol,
        side,
        setup,
        leverage,
        badge,
        badgeStatus,
        gates,
        checklist,
        levels,
        footer,
      });

      const form = new FormData();
      form.append("chat_id", TELEGRAM_CHANNEL_ID);
      form.append("caption", caption || `${symbol} · ${side} — ${setup}`);
      form.append("photo", new Blob([new Uint8Array(png)], { type: "image/png" }), "scorecard.png");

      const response = await fetch(
        `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendPhoto`,
        { method: "POST", body: form }
      );

      const data: any = await response.json();

      if (!response.ok || !data.ok) {
        return error(
          `Telegram API error: ${data.description || "Failed to post scorecard"}`
        );
      }

      return object({
        success: true,
        channel: TELEGRAM_CHANNEL_USERNAME,
        message_id: data.result.message_id,
        timestamp: new Date(data.result.date * 1000).toISOString(),
        preview: `Posted scorecard to @${TELEGRAM_CHANNEL_USERNAME}: "${symbol} · ${side}"`,
      });
    } catch (err) {
      const errorMsg =
        err instanceof Error ? err.message : "Unknown error occurred";
      return error(`Failed to post scorecard to Telegram: ${errorMsg}`);
    }
  }
);

// ============================================================
// X (TWITTER) POSTING TOOL - API v2 with Bearer Token
// ============================================================

// Get credentials dynamically to support hot reload
function getXCredentials() {
  return {
    bearerToken: process.env.X_BEARER_TOKEN,
    consumerKey: process.env.X_CONSUMER_KEY,
    consumerSecret: process.env.X_CONSUMER_SECRET,
    accessToken: process.env.X_ACCESS_TOKEN,
    accessTokenSecret: process.env.X_ACCESS_TOKEN_SECRET,
  };
}

// OAuth 1.0a signature generation
function generateOAuthSignature(
  method: string,
  url: string,
  params: Record<string, string>,
  consumerSecret: string,
  tokenSecret: string
): string {
  const baseString = encodeURIComponent(method.toUpperCase()) +
    "&" +
    encodeURIComponent(url) +
    "&" +
    encodeURIComponent(
      Object.keys(params)
        .sort()
        .map(key => `${encodeURIComponent(key)}=${encodeURIComponent(params[key])}`)
        .join("&")
    );

  const signingKey = `${encodeURIComponent(consumerSecret)}&${encodeURIComponent(tokenSecret)}`;
  return createHmac("sha1", signingKey).update(baseString).digest("base64");
}

// Generate OAuth Authorization header
function generateOAuthHeader(
  method: string,
  url: string,
  bodyParams: Record<string, string>,
  consumerKey: string,
  consumerSecret: string,
  accessToken: string,
  tokenSecret: string
): string {
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = crypto.randomBytes(16).toString("hex");

  const oauthParams: Record<string, string> = {
    oauth_consumer_key: consumerKey,
    oauth_nonce: nonce,
    oauth_signature_method: "HMAC-SHA1",
    oauth_timestamp: timestamp,
    oauth_token: accessToken,
    oauth_version: "1.0",
    ...bodyParams,
  };

  const signature = generateOAuthSignature(
    method,
    url,
    oauthParams,
    consumerSecret,
    tokenSecret
  );

  oauthParams.oauth_signature = signature;

  const authHeader = "OAuth " +
    Object.keys(oauthParams)
      .filter(key => key.startsWith("oauth_"))
      .sort()
      .map(key => `${key}="${encodeURIComponent(oauthParams[key])}"`)
      .join(", ");

  return authHeader;
}

server.tool(
  {
    name: "post-to-x",
    description:
      "Post a tweet to X (Twitter). Requires OAuth 1.0a credentials (Consumer Key/Secret, Access Token/Secret)",
    schema: z.object({
      text: z.string()
        .describe("The tweet content (max 280 characters)")
        .min(1, "Tweet cannot be empty")
        .max(280, "Tweet cannot exceed 280 characters"),
    }),
  },
  async ({ text: tweetText }) => {
    try {
      const creds = getXCredentials();

      if (!creds.consumerKey || !creds.consumerSecret || !creds.accessToken || !creds.accessTokenSecret) {
        return error(
          "X API OAuth 1.0a credentials not fully configured. Set X_CONSUMER_KEY, X_CONSUMER_SECRET, X_ACCESS_TOKEN, and X_ACCESS_TOKEN_SECRET environment variables."
        );
      }

      const url = "https://api.twitter.com/1.1/statuses/update.json";
      const params = { status: tweetText };

      const authHeader = generateOAuthHeader(
        "POST",
        url,
        params,
        creds.consumerKey,
        creds.consumerSecret,
        creds.accessToken,
        creds.accessTokenSecret
      );

      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: authHeader,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams(params).toString(),
      });

      const responseText = await response.text();
      let data: any;
      try {
        data = JSON.parse(responseText);
      } catch {
        return error(`X API returned invalid JSON. Status: ${response.status}, Response: ${responseText.substring(0, 200)}`);
      }

      if (!response.ok) {
        const errorDetail = data.errors?.[0]?.message || data.error || "Unknown error";
        return error(`X API error: ${errorDetail}`);
      }

      if (!data.id_str) {
        return error("Failed to create tweet: No tweet ID returned");
      }

      return object({
        success: true,
        platform: "X (Twitter)",
        tweet_id: data.id_str,
        text: tweetText,
        tweet_url: `https://x.com/i/web/status/${data.id_str}`,
        preview: `Posted to X: "${tweetText}"`,
      });
    } catch (err) {
      const errorMsg =
        err instanceof Error ? err.message : "Unknown error occurred";
      return error(`Failed to post to X: ${errorMsg}`);
    }
  }
);

// ============================================================
// STATUS & INFO TOOLS
// ============================================================

server.tool(
  {
    name: "get-telegram-info",
    description: "Get information about the connected Telegram channel",
    schema: z.object({}),
  },
  async () => {
    return object({
      channel_name: "Crypto Leverage Trade Signals",
      channel_id: TELEGRAM_CHANNEL_ID,
      channel_username: TELEGRAM_CHANNEL_USERNAME,
      channel_url: `https://t.me/${TELEGRAM_CHANNEL_USERNAME}`,
      bot_token_status: "Configured",
      api_endpoint: "https://api.telegram.org",
    });
  }
);

server.tool(
  {
    name: "get-x-status",
    description: "Check X (Twitter) API configuration status",
    schema: z.object({}),
  },
  async () => {
    const creds = getXCredentials();
    const hasOAuth1a = !!creds.consumerKey && !!creds.consumerSecret && !!creds.accessToken && !!creds.accessTokenSecret;

    return object({
      platform: "X (Twitter)",
      oauth_1a_configured: hasOAuth1a,
      credentials: {
        consumer_key: creds.consumerKey ? "✓ Set" : "✗ Missing",
        consumer_secret: creds.consumerSecret ? "✓ Set" : "✗ Missing",
        access_token: creds.accessToken ? "✓ Set" : "✗ Missing",
        access_token_secret: creds.accessTokenSecret ? "✓ Set" : "✗ Missing",
      },
      api_version: "1.1",
      auth_method: "OAuth 1.0a",
      status: hasOAuth1a ? "Ready" : "Not fully configured",
      configuration_hint: hasOAuth1a
        ? "X API 1.1 with OAuth 1.0a is configured and ready to post tweets"
        : "Set X_CONSUMER_KEY, X_CONSUMER_SECRET, X_ACCESS_TOKEN, and X_ACCESS_TOKEN_SECRET environment variables to enable posting to X",
    });
  }
);

// ============================================================
// BATCH POSTING TOOL
// ============================================================

server.tool(
  {
    name: "post-to-both-platforms",
    description:
      "Post the same message to both Telegram and X simultaneously",
    schema: z.object({
      message: z.string()
        .describe("The message to post (will be truncated for X if needed)")
        .min(1, "Message cannot be empty"),
      telegram_parse_mode: z.enum(["HTML", "Markdown", "MarkdownV2"])
        .optional()
        .describe("Telegram text formatting mode"),
    }),
  },
  async ({ message, telegram_parse_mode }) => {
    const results = {
      telegram: null as any,
      x: null as any,
      summary: "",
    };

    // Post to Telegram
    try {
      const telegramPayload: Record<string, unknown> = {
        chat_id: TELEGRAM_CHANNEL_ID,
        text: message,
      };

      if (telegram_parse_mode) {
        telegramPayload.parse_mode = telegram_parse_mode;
      }

      const telegramResponse = await fetch(
        `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(telegramPayload),
        }
      );

      const telegramData: any = await telegramResponse.json();

      if (telegramResponse.ok && telegramData.ok) {
        results.telegram = {
          success: true,
          platform: "Telegram",
          message_id: telegramData.result.message_id,
          channel: TELEGRAM_CHANNEL_USERNAME,
        };
      } else {
        results.telegram = {
          success: false,
          platform: "Telegram",
          error: telegramData.description || "Failed to post",
        };
      }
    } catch (err) {
      results.telegram = {
        success: false,
        platform: "Telegram",
        error: err instanceof Error ? err.message : "Unknown error",
      };
    }

    // Post to X (if configured with OAuth 1.0a)
    const xCreds = getXCredentials();
    if (!xCreds.consumerKey || !xCreds.consumerSecret || !xCreds.accessToken || !xCreds.accessTokenSecret) {
      results.x = {
        success: false,
        platform: "X",
        error: "X API OAuth 1.0a credentials not fully configured",
      };
    } else {
      try {
        const xText =
          message.length > 280 ? message.substring(0, 277) + "..." : message;

        const url = "https://api.twitter.com/1.1/statuses/update.json";
        const params = { status: xText };

        const authHeader = generateOAuthHeader(
          "POST",
          url,
          params,
          xCreds.consumerKey,
          xCreds.consumerSecret,
          xCreds.accessToken,
          xCreds.accessTokenSecret
        );

        const xResponse = await fetch(url, {
          method: "POST",
          headers: {
            Authorization: authHeader,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: new URLSearchParams(params).toString(),
        });

        const xResponseText = await xResponse.text();
        let xData: any;
        try {
          xData = JSON.parse(xResponseText);
        } catch {
          results.x = {
            success: false,
            platform: "X",
            error: `Invalid JSON response from X API`,
          };
        }

        if (xResponse.ok && xData?.id_str) {
          results.x = {
            success: true,
            platform: "X",
            tweet_id: xData.id_str,
            tweet_url: `https://x.com/i/web/status/${xData.id_str}`,
          };
        } else {
          results.x = {
            success: false,
            platform: "X",
            error: xData?.errors?.[0]?.message || xData?.error || "Failed to post tweet",
          };
        }
      } catch (err) {
        results.x = {
          success: false,
          platform: "X",
          error: err instanceof Error ? err.message : "Unknown error",
        };
      }
    }

    // Generate summary
    const telegramSuccess = results.telegram.success;
    const xSuccess = results.x.success;

    if (telegramSuccess && xSuccess) {
      results.summary = "Successfully posted to both Telegram and X";
    } else if (telegramSuccess && !xSuccess) {
      results.summary =
        "Posted to Telegram successfully, but failed to post to X";
    } else if (!telegramSuccess && xSuccess) {
      results.summary =
        "Posted to X successfully, but failed to post to Telegram";
    } else {
      results.summary =
        "Failed to post to both platforms. Check configuration.";
    }

    return object(results);
  }
);

// ============================================================
// GOOGLE DRIVE TOOLS
// ============================================================

registerDriveTools(server);

// ============================================================
// GOOGLE SHEETS TOOLS
// ============================================================

registerSheetsTools(server);

const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;
console.log(`Social Media Poster running on port ${PORT}`);
server.listen(PORT);
