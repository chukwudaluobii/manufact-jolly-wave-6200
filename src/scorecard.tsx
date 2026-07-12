import satori from "satori";
import { Resvg } from "@resvg/resvg-js";
import { readFileSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FONTS_DIR = path.join(__dirname, "..", "assets", "fonts");

const fontRegular = readFileSync(path.join(FONTS_DIR, "OpenSans-Regular.ttf"));
const fontSemibold = readFileSync(path.join(FONTS_DIR, "OpenSans-SemiBold.ttf"));
const fontBold = readFileSync(path.join(FONTS_DIR, "OpenSans-Bold.ttf"));
// Open Sans lacks glyphs like ✓ and →; DejaVu Sans covers those as a fallback.
const fontSymbols = readFileSync(
  path.join(__dirname, "..", "node_modules", "dejavu-fonts-ttf", "ttf", "DejaVuSans.ttf")
);

const WIDTH = 1200;
const HEIGHT = 560;

const COLORS = {
  bg: "#0c0e12",
  card: "#12151b",
  border: "#262b35",
  text: "#eef1f6",
  muted: "#8a93a3",
  green: "#34d399",
  greenBg: "rgba(52,211,153,0.12)",
  greenBorder: "rgba(52,211,153,0.45)",
  amber: "#f5a524",
  amberBg: "rgba(245,165,36,0.12)",
  amberBorder: "rgba(245,165,36,0.5)",
  red: "#f87171",
  redBg: "rgba(248,113,113,0.12)",
  redBorder: "rgba(248,113,113,0.5)",
  gray: "#4b5563",
};

type Status = "pass" | "warn" | "fail" | "neutral";

export interface ScorecardGate {
  id: string;
  label: string;
  status: "pass" | "warn" | "fail";
  note?: string;
}

export interface ScorecardChecklistItem {
  label: string;
  checked: boolean;
}

export interface ScorecardLevels {
  stop: number;
  entryLow: number;
  entryHigh: number;
  last: number;
  tp1: number;
  tp2: number;
  tp3: number;
}

export interface ScorecardData {
  symbol: string;
  side: "LONG" | "SHORT";
  setup: string;
  leverage: string;
  badge: string;
  badgeStatus?: Status;
  gates: ScorecardGate[];
  checklist: ScorecardChecklistItem[];
  levels: ScorecardLevels;
  footer: string;
}

function statusColors(status: Status) {
  switch (status) {
    case "pass":
      return { color: COLORS.green, bg: COLORS.greenBg, border: COLORS.greenBorder };
    case "warn":
      return { color: COLORS.amber, bg: COLORS.amberBg, border: COLORS.amberBorder };
    case "fail":
      return { color: COLORS.red, bg: COLORS.redBg, border: COLORS.redBorder };
    default:
      return { color: COLORS.text, bg: "rgba(255,255,255,0.06)", border: "rgba(255,255,255,0.16)" };
  }
}

function pct(value: number, min: number, max: number) {
  if (max === min) return 50;
  return Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export async function renderScorecardPng(data: ScorecardData): Promise<Buffer> {
  const { levels } = data;
  const domainMin = Math.min(levels.stop, levels.entryLow);
  const domainMax = Math.max(levels.tp3, levels.entryHigh, levels.last);
  const pad = (domainMax - domainMin) * 0.06 || 1;
  const min = domainMin - pad;
  const max = domainMax + pad;

  const entryLowPct = pct(levels.entryLow, min, max);
  const entryHighPct = pct(levels.entryHigh, min, max);
  const lastPct = pct(levels.last, min, max);
  const tp1Pct = pct(levels.tp1, min, max);
  const tp2Pct = pct(levels.tp2, min, max);
  const tp3Pct = pct(levels.tp3, min, max);
  const stopPct = pct(levels.stop, min, max);

  const sideColor = data.side === "LONG" ? COLORS.green : COLORS.red;
  const badgeStatus = data.badgeStatus ?? "pass";
  const badgeColors = statusColors(badgeStatus);
  const badgeBg = badgeStatus === "pass" ? "#1f9d55" : badgeColors.bg;
  const badgeTextColor = badgeStatus === "pass" ? "#eafff0" : badgeColors.color;

  const svg = await satori(
    (
      <div
        style={{
          display: "flex",
          width: WIDTH,
          height: HEIGHT,
          background: COLORS.bg,
          padding: 24,
          fontFamily: "Open Sans, DejaVu Sans",
        }}
      >
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            width: "100%",
            height: "100%",
            background: COLORS.card,
            border: `1px solid ${COLORS.border}`,
            borderRadius: 20,
            padding: "32px 40px",
            justifyContent: "space-between",
          }}
        >
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
            <div style={{ display: "flex", alignItems: "baseline" }}>
              <span style={{ fontSize: 34, fontWeight: 700, color: COLORS.text, marginRight: 14 }}>
                {data.symbol}
              </span>
              <span style={{ fontSize: 26, fontWeight: 700, color: sideColor, marginRight: 18 }}>
                {data.side}
              </span>
              <span style={{ fontSize: 20, color: COLORS.muted }}>
                {data.setup} · {data.leverage}
              </span>
            </div>
            <div
              style={{
                display: "flex",
                fontSize: 18,
                fontWeight: 600,
                color: badgeTextColor,
                background: badgeBg,
                border: `1px solid ${badgeColors.border}`,
                borderRadius: 999,
                padding: "8px 20px",
              }}
            >
              {data.badge}
            </div>
          </div>

          <div style={{ display: "flex", marginTop: 22 }}>
            {data.gates.map((g, i) => {
              const c = statusColors(g.status);
              return (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    fontSize: 17,
                    fontWeight: 600,
                    color: c.color,
                    background: c.bg,
                    border: `1px solid ${c.border}`,
                    borderRadius: 999,
                    padding: "8px 18px",
                    marginRight: 14,
                  }}
                >
                  {g.id} {g.label}
                  {g.status === "pass" ? " ✓" : ""}
                  {g.note ? ` ${g.note}` : ""}
                </div>
              );
            })}
          </div>

          <div style={{ display: "flex", flexDirection: "column", marginTop: 26 }}>
            {chunk(data.checklist, 3).map((row, ri) => (
              <div key={ri} style={{ display: "flex", marginBottom: 16 }}>
                {row.map((item, ii) => (
                  <div key={ii} style={{ display: "flex", alignItems: "center", width: "33.33%" }}>
                    <div
                      style={{
                        display: "flex",
                        width: 18,
                        height: 18,
                        borderRadius: 4,
                        marginRight: 12,
                        alignItems: "center",
                        justifyContent: "center",
                        background: item.checked ? COLORS.green : "transparent",
                        border: `1.5px solid ${item.checked ? COLORS.green : COLORS.gray}`,
                      }}
                    >
                      {item.checked ? (
                        <span style={{ fontSize: 13, color: "#04140c", fontWeight: 700, display: "flex" }}>
                          {"✓"}
                        </span>
                      ) : null}
                    </div>
                    <span style={{ fontSize: 18, color: item.checked ? COLORS.green : "#cbd5e1" }}>
                      {item.label}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>

          <div style={{ display: "flex", flexDirection: "column", marginTop: 30 }}>
            <div style={{ display: "flex", position: "relative", width: "100%", height: 12 }}>
              <div
                style={{
                  display: "flex",
                  position: "absolute",
                  left: 0,
                  top: 0,
                  width: "100%",
                  height: 12,
                  borderRadius: 6,
                  background: "#1c2027",
                }}
              />
              <div
                style={{
                  display: "flex",
                  position: "absolute",
                  left: `${stopPct}%`,
                  top: 0,
                  width: `${Math.max(0, entryLowPct - stopPct)}%`,
                  height: 12,
                  borderRadius: 6,
                  background: "rgba(248,113,113,0.55)",
                }}
              />
              <div
                style={{
                  display: "flex",
                  position: "absolute",
                  left: `${entryLowPct}%`,
                  top: 0,
                  width: `${Math.max(0, entryHighPct - entryLowPct)}%`,
                  height: 12,
                  borderRadius: 6,
                  background: "rgba(52,211,153,0.65)",
                }}
              />
              {[tp1Pct, tp2Pct, tp3Pct].map((p, i) => (
                <div
                  key={i}
                  style={{
                    display: "flex",
                    position: "absolute",
                    left: `${p}%`,
                    top: -6,
                    width: 0,
                    height: 24,
                    borderLeft: `2px dashed ${COLORS.muted}`,
                  }}
                />
              ))}
              <div
                style={{
                  display: "flex",
                  position: "absolute",
                  left: `${lastPct}%`,
                  top: -8,
                  width: 2,
                  height: 28,
                  background: COLORS.text,
                }}
              />
            </div>
            <div style={{ display: "flex", position: "relative", width: "100%", height: 30, marginTop: 10 }}>
              <span
                style={{
                  display: "flex",
                  position: "absolute",
                  left: `${stopPct}%`,
                  fontSize: 16,
                  color: COLORS.red,
                }}
              >
                Stop {levels.stop}
              </span>
              <span
                style={{
                  display: "flex",
                  position: "absolute",
                  left: `${entryLowPct}%`,
                  fontSize: 16,
                  color: COLORS.green,
                }}
              >
                Entry {levels.entryLow}–{levels.entryHigh}
              </span>
              <span
                style={{
                  display: "flex",
                  position: "absolute",
                  left: `${lastPct}%`,
                  fontSize: 16,
                  color: COLORS.text,
                }}
              >
                Last {levels.last}
              </span>
              <span
                style={{
                  display: "flex",
                  position: "absolute",
                  left: `${tp1Pct}%`,
                  fontSize: 16,
                  color: COLORS.muted,
                }}
              >
                TP1 {levels.tp1}
              </span>
              <span
                style={{
                  display: "flex",
                  position: "absolute",
                  left: `${tp2Pct}%`,
                  fontSize: 16,
                  color: COLORS.muted,
                }}
              >
                TP2 {levels.tp2}
              </span>
              <span
                style={{
                  display: "flex",
                  position: "absolute",
                  left: `${tp3Pct}%`,
                  fontSize: 16,
                  color: COLORS.muted,
                }}
              >
                TP3 {levels.tp3}
              </span>
            </div>
          </div>

          <div style={{ display: "flex", marginTop: 18, fontSize: 15, color: COLORS.muted }}>{data.footer}</div>
        </div>
      </div>
    ) as any,
    {
      width: WIDTH,
      height: HEIGHT,
      fonts: [
        { name: "Open Sans", data: fontRegular, weight: 400, style: "normal" },
        { name: "Open Sans", data: fontSemibold, weight: 600, style: "normal" },
        { name: "Open Sans", data: fontBold, weight: 700, style: "normal" },
        // Fallback for glyphs Open Sans lacks (✓, →) — must be named
        // distinctly and listed in `fontFamily` for satori to fall back to it.
        { name: "DejaVu Sans", data: fontSymbols, weight: 400, style: "normal" },
      ],
    }
  );

  const resvg = new Resvg(svg, { fitTo: { mode: "width", value: WIDTH } });
  const png = resvg.render().asPng();
  return Buffer.from(png);
}
