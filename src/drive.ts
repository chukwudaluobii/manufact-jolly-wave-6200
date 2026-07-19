import { MCPServer, object, error } from "mcp-use/server";
import { z } from "zod";
import { Readable } from "stream";
import { getDriveClient } from "./google-auth";

const FILE_FIELDS = "id, name, mimeType, size, parents, webViewLink, webContentLink, trashed, createdTime, modifiedTime";

function contentToBuffer(content: string, isBase64: boolean) {
  return isBase64 ? Buffer.from(content, "base64") : Buffer.from(content, "utf-8");
}

export function registerDriveTools(server: MCPServer) {
  server.tool(
    {
      name: "drive-list-files",
      description: "List or search files in Google Drive",
      annotations: { readOnlyHint: true, openWorldHint: true },
      schema: z.object({
        query: z
          .string()
          .optional()
          .describe("Drive search query, e.g. \"name contains 'invoice' and mimeType = 'application/pdf'\". See Drive API query syntax."),
        pageSize: z.number().min(1).max(100).optional().describe("Max results (default 20)"),
        orderBy: z.string().optional().describe("e.g. \"modifiedTime desc\", \"name\""),
        includeTrashed: z.boolean().optional().describe("Include trashed files (default false)"),
      }),
    },
    async ({ query, pageSize, orderBy, includeTrashed }) => {
      try {
        const drive = getDriveClient();
        const parts = [];
        if (query) parts.push(`(${query})`);
        if (!includeTrashed) parts.push("trashed = false");

        const res = await drive.files.list({
          q: parts.join(" and ") || undefined,
          pageSize: pageSize ?? 20,
          orderBy,
          fields: `files(${FILE_FIELDS})`,
        });

        return object({ count: res.data.files?.length ?? 0, files: res.data.files ?? [] });
      } catch (err) {
        return error(`Failed to list files: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-get-file",
      description: "Get metadata for a Google Drive file or folder",
      annotations: { readOnlyHint: true, openWorldHint: true },
      schema: z.object({ fileId: z.string().describe("Drive file ID") }),
    },
    async ({ fileId }) => {
      try {
        const drive = getDriveClient();
        const res = await drive.files.get({ fileId, fields: FILE_FIELDS });
        return object({ ...res.data });
      } catch (err) {
        return error(`Failed to get file: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-download-file",
      description:
        "Download a Drive file's content as base64. Google-native docs (Docs/Sheets/Slides) must be exported to a regular format via exportMimeType (e.g. text/plain, application/pdf, text/csv).",
      annotations: { readOnlyHint: true, openWorldHint: true },
      schema: z.object({
        fileId: z.string().describe("Drive file ID"),
        exportMimeType: z
          .string()
          .optional()
          .describe("Required for Google-native files (Docs/Sheets/Slides), e.g. 'text/plain' or 'application/pdf'"),
      }),
    },
    async ({ fileId, exportMimeType }) => {
      try {
        const drive = getDriveClient();
        const meta = await drive.files.get({ fileId, fields: "name, mimeType" });
        const isGoogleNative = meta.data.mimeType?.startsWith("application/vnd.google-apps.");

        const res = isGoogleNative
          ? await drive.files.export({ fileId, mimeType: exportMimeType || "text/plain" }, { responseType: "arraybuffer" })
          : await drive.files.get({ fileId, alt: "media" }, { responseType: "arraybuffer" });

        const buffer = Buffer.from(res.data as ArrayBuffer);
        return object({
          name: meta.data.name,
          mimeType: isGoogleNative ? exportMimeType || "text/plain" : meta.data.mimeType,
          sizeBytes: buffer.length,
          contentBase64: buffer.toString("base64"),
        });
      } catch (err) {
        return error(`Failed to download file: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-create-file",
      description:
        "Create a new file (or folder, via mimeType 'application/vnd.google-apps.folder') in Google Drive",
      annotations: { destructiveHint: false, openWorldHint: true },
      schema: z.object({
        name: z.string().describe("File name"),
        mimeType: z.string().describe("MIME type, e.g. 'text/plain', 'application/pdf', or 'application/vnd.google-apps.folder' for a folder"),
        content: z.string().optional().describe("File content — plain text, or base64 if isBase64 is true. Omit for folders."),
        isBase64: z.boolean().optional().describe("Whether `content` is base64-encoded binary data (default false = plain text)"),
        parentId: z.string().optional().describe("Parent folder ID (default: My Drive root)"),
      }),
    },
    async ({ name, mimeType, content, isBase64, parentId }) => {
      try {
        const drive = getDriveClient();
        const requestBody = { name, mimeType, parents: parentId ? [parentId] : undefined };

        const res = await drive.files.create({
          requestBody,
          media: content ? { mimeType, body: Readable.from(contentToBuffer(content, isBase64 ?? false)) } : undefined,
          fields: FILE_FIELDS,
        });

        return object({ success: true, file: res.data });
      } catch (err) {
        return error(`Failed to create file: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-update-file",
      description: "Update a Drive file's name, MIME type, and/or content",
      annotations: { destructiveHint: false, openWorldHint: true },
      schema: z.object({
        fileId: z.string().describe("Drive file ID"),
        name: z.string().optional().describe("New name"),
        mimeType: z.string().optional().describe("New MIME type"),
        content: z.string().optional().describe("New content — plain text, or base64 if isBase64 is true"),
        isBase64: z.boolean().optional().describe("Whether `content` is base64-encoded binary data (default false = plain text)"),
      }),
    },
    async ({ fileId, name, mimeType, content, isBase64 }) => {
      try {
        const drive = getDriveClient();
        const res = await drive.files.update({
          fileId,
          requestBody: { name, mimeType },
          media: content ? { mimeType, body: Readable.from(contentToBuffer(content, isBase64 ?? false)) } : undefined,
          fields: FILE_FIELDS,
        });
        return object({ success: true, file: res.data });
      } catch (err) {
        return error(`Failed to update file: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-move-file",
      description: "Move a Drive file to a different parent folder",
      annotations: { destructiveHint: false, openWorldHint: true },
      schema: z.object({
        fileId: z.string().describe("Drive file ID"),
        newParentId: z.string().describe("Folder ID to move the file into"),
      }),
    },
    async ({ fileId, newParentId }) => {
      try {
        const drive = getDriveClient();
        const current = await drive.files.get({ fileId, fields: "parents" });
        const res = await drive.files.update({
          fileId,
          addParents: newParentId,
          removeParents: (current.data.parents ?? []).join(","),
          fields: FILE_FIELDS,
        });
        return object({ success: true, file: res.data });
      } catch (err) {
        return error(`Failed to move file: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-copy-file",
      description: "Copy a Drive file",
      annotations: { destructiveHint: false, openWorldHint: true },
      schema: z.object({
        fileId: z.string().describe("Drive file ID to copy"),
        name: z.string().optional().describe("Name for the copy (default: 'Copy of {original name}')"),
        parentId: z.string().optional().describe("Folder ID to place the copy in (default: same as original)"),
      }),
    },
    async ({ fileId, name, parentId }) => {
      try {
        const drive = getDriveClient();
        const res = await drive.files.copy({
          fileId,
          requestBody: { name, parents: parentId ? [parentId] : undefined },
          fields: FILE_FIELDS,
        });
        return object({ success: true, file: res.data });
      } catch (err) {
        return error(`Failed to copy file: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-trash-file",
      description: "Move a Drive file to Trash (recoverable — this is the only delete operation available; files are never permanently deleted)",
      annotations: { destructiveHint: true, openWorldHint: true },
      schema: z.object({ fileId: z.string().describe("Drive file ID") }),
    },
    async ({ fileId }) => {
      try {
        const drive = getDriveClient();
        const res = await drive.files.update({ fileId, requestBody: { trashed: true }, fields: FILE_FIELDS });
        return object({ success: true, file: res.data });
      } catch (err) {
        return error(`Failed to trash file: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-untrash-file",
      description: "Restore a Drive file from Trash",
      annotations: { destructiveHint: false, openWorldHint: true },
      schema: z.object({ fileId: z.string().describe("Drive file ID") }),
    },
    async ({ fileId }) => {
      try {
        const drive = getDriveClient();
        const res = await drive.files.update({ fileId, requestBody: { trashed: false }, fields: FILE_FIELDS });
        return object({ success: true, file: res.data });
      } catch (err) {
        return error(`Failed to untrash file: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-share-file",
      description: "Share a Drive file/folder by creating a permission (grant access to a user, or anyone with the link)",
      annotations: { destructiveHint: false, openWorldHint: true },
      schema: z.object({
        fileId: z.string().describe("Drive file ID"),
        role: z.enum(["reader", "commenter", "writer"]).describe("Access level to grant"),
        type: z.enum(["user", "anyone"]).default("user").describe("Grant to a specific user's email, or anyone with the link"),
        email: z.string().optional().describe("Email address (required when type = 'user')"),
        notifyByEmail: z.boolean().optional().describe("Send Google's sharing notification email (default false)"),
      }),
    },
    async ({ fileId, role, type, email, notifyByEmail }) => {
      try {
        if (type === "user" && !email) {
          return error("`email` is required when type = 'user'");
        }
        const drive = getDriveClient();
        const res = await drive.permissions.create({
          fileId,
          sendNotificationEmail: notifyByEmail ?? false,
          requestBody: { role, type, emailAddress: type === "user" ? email : undefined },
          fields: "id, role, type, emailAddress",
        });
        return object({ success: true, permission: res.data });
      } catch (err) {
        return error(`Failed to share file: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-list-permissions",
      description: "List who a Drive file/folder is shared with",
      annotations: { readOnlyHint: true, openWorldHint: true },
      schema: z.object({ fileId: z.string().describe("Drive file ID") }),
    },
    async ({ fileId }) => {
      try {
        const drive = getDriveClient();
        const res = await drive.permissions.list({ fileId, fields: "permissions(id, role, type, emailAddress)" });
        return object({ permissions: res.data.permissions ?? [] });
      } catch (err) {
        return error(`Failed to list permissions: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "drive-remove-permission",
      description: "Revoke a specific sharing permission from a Drive file/folder (unshares it from that user; does not delete the file)",
      annotations: { destructiveHint: true, openWorldHint: true },
      schema: z.object({
        fileId: z.string().describe("Drive file ID"),
        permissionId: z.string().describe("Permission ID (from drive-list-permissions)"),
      }),
    },
    async ({ fileId, permissionId }) => {
      try {
        const drive = getDriveClient();
        await drive.permissions.delete({ fileId, permissionId });
        return object({ success: true });
      } catch (err) {
        return error(`Failed to remove permission: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );
}
