import { MCPServer, object, error } from "mcp-use/server";
import { z } from "zod";
import { getSheetsClient } from "./google-auth";

export function registerSheetsTools(server: MCPServer) {
  server.tool(
    {
      name: "sheets-create",
      description: "Create a new Google Sheets spreadsheet",
      annotations: { destructiveHint: false, openWorldHint: true },
      schema: z.object({
        title: z.string().describe("Spreadsheet title"),
        sheetTitles: z.array(z.string()).optional().describe("Names for initial tabs (default: a single 'Sheet1')"),
      }),
    },
    async ({ title, sheetTitles }) => {
      try {
        const sheets = getSheetsClient();
        const res = await sheets.spreadsheets.create({
          requestBody: {
            properties: { title },
            sheets: sheetTitles?.map((t) => ({ properties: { title: t } })),
          },
        });
        return object({
          spreadsheetId: res.data.spreadsheetId,
          spreadsheetUrl: res.data.spreadsheetUrl,
          sheets: res.data.sheets?.map((s) => ({ sheetId: s.properties?.sheetId, title: s.properties?.title })),
        });
      } catch (err) {
        return error(`Failed to create spreadsheet: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "sheets-get",
      description: "Get a spreadsheet's metadata: title and list of tabs (sheetId + title + row/col count) for each",
      annotations: { readOnlyHint: true, openWorldHint: true },
      schema: z.object({ spreadsheetId: z.string().describe("Spreadsheet ID (from its URL)") }),
    },
    async ({ spreadsheetId }) => {
      try {
        const sheets = getSheetsClient();
        const res = await sheets.spreadsheets.get({ spreadsheetId });
        return object({
          title: res.data.properties?.title,
          spreadsheetUrl: res.data.spreadsheetUrl,
          sheets: res.data.sheets?.map((s) => ({
            sheetId: s.properties?.sheetId,
            title: s.properties?.title,
            rowCount: s.properties?.gridProperties?.rowCount,
            columnCount: s.properties?.gridProperties?.columnCount,
          })),
        });
      } catch (err) {
        return error(`Failed to get spreadsheet: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "sheets-read-values",
      description: "Read cell values from a range, e.g. \"Sheet1!A1:D10\"",
      annotations: { readOnlyHint: true, openWorldHint: true },
      schema: z.object({
        spreadsheetId: z.string().describe("Spreadsheet ID"),
        range: z.string().describe("A1 notation range, e.g. \"Sheet1!A1:D10\" or just \"Sheet1\" for the whole tab"),
      }),
    },
    async ({ spreadsheetId, range }) => {
      try {
        const sheets = getSheetsClient();
        const res = await sheets.spreadsheets.values.get({ spreadsheetId, range });
        return object({ range: res.data.range, values: res.data.values ?? [] });
      } catch (err) {
        return error(`Failed to read values: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "sheets-write-values",
      description: "Overwrite cell values in a range (e.g. \"Sheet1!A1:C2\"). Values is a 2D array: one array per row.",
      annotations: { destructiveHint: true, openWorldHint: true },
      schema: z.object({
        spreadsheetId: z.string().describe("Spreadsheet ID"),
        range: z.string().describe("A1 notation range to write into, e.g. \"Sheet1!A1\""),
        values: z.array(z.array(z.union([z.string(), z.number(), z.boolean()]))).describe("Rows of cell values, e.g. [[\"Date\",\"Pair\"],[\"2026-07-18\",\"BTCUSD\"]]"),
      }),
    },
    async ({ spreadsheetId, range, values }) => {
      try {
        const sheets = getSheetsClient();
        const res = await sheets.spreadsheets.values.update({
          spreadsheetId,
          range,
          valueInputOption: "USER_ENTERED",
          requestBody: { values },
        });
        return object({
          success: true,
          updatedRange: res.data.updatedRange,
          updatedCells: res.data.updatedCells,
        });
      } catch (err) {
        return error(`Failed to write values: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "sheets-append-values",
      description: "Append rows after the last row of data in a range/table (e.g. add a new log entry to \"Sheet1!A:D\")",
      annotations: { destructiveHint: false, openWorldHint: true },
      schema: z.object({
        spreadsheetId: z.string().describe("Spreadsheet ID"),
        range: z.string().describe("A1 notation range identifying the table, e.g. \"Sheet1!A:D\""),
        values: z.array(z.array(z.union([z.string(), z.number(), z.boolean()]))).describe("Rows to append"),
      }),
    },
    async ({ spreadsheetId, range, values }) => {
      try {
        const sheets = getSheetsClient();
        const res = await sheets.spreadsheets.values.append({
          spreadsheetId,
          range,
          valueInputOption: "USER_ENTERED",
          insertDataOption: "INSERT_ROWS",
          requestBody: { values },
        });
        return object({
          success: true,
          updatedRange: res.data.updates?.updatedRange,
          updatedCells: res.data.updates?.updatedCells,
        });
      } catch (err) {
        return error(`Failed to append values: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "sheets-clear-values",
      description: "Clear cell values in a range (keeps the tab and formatting, just empties the cells)",
      annotations: { destructiveHint: true, openWorldHint: true },
      schema: z.object({
        spreadsheetId: z.string().describe("Spreadsheet ID"),
        range: z.string().describe("A1 notation range to clear, e.g. \"Sheet1!A2:D100\""),
      }),
    },
    async ({ spreadsheetId, range }) => {
      try {
        const sheets = getSheetsClient();
        const res = await sheets.spreadsheets.values.clear({ spreadsheetId, range });
        return object({ success: true, clearedRange: res.data.clearedRange });
      } catch (err) {
        return error(`Failed to clear values: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "sheets-add-sheet",
      description: "Add a new tab to an existing spreadsheet",
      annotations: { destructiveHint: false, openWorldHint: true },
      schema: z.object({
        spreadsheetId: z.string().describe("Spreadsheet ID"),
        title: z.string().describe("Title for the new tab"),
      }),
    },
    async ({ spreadsheetId, title }) => {
      try {
        const sheets = getSheetsClient();
        const res = await sheets.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: { requests: [{ addSheet: { properties: { title } } }] },
        });
        const props = res.data.replies?.[0]?.addSheet?.properties;
        return object({ success: true, sheetId: props?.sheetId, title: props?.title });
      } catch (err) {
        return error(`Failed to add sheet: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );

  server.tool(
    {
      name: "sheets-delete-sheet",
      description: "Delete a tab from a spreadsheet (deletes that tab only, not the whole spreadsheet file — use drive-trash-file for that)",
      annotations: { destructiveHint: true, openWorldHint: true },
      schema: z.object({
        spreadsheetId: z.string().describe("Spreadsheet ID"),
        sheetId: z.number().describe("Numeric sheetId of the tab to delete (from sheets-get)"),
      }),
    },
    async ({ spreadsheetId, sheetId }) => {
      try {
        const sheets = getSheetsClient();
        await sheets.spreadsheets.batchUpdate({
          spreadsheetId,
          requestBody: { requests: [{ deleteSheet: { sheetId } }] },
        });
        return object({ success: true });
      } catch (err) {
        return error(`Failed to delete sheet: ${err instanceof Error ? err.message : "Unknown error"}`);
      }
    }
  );
}
