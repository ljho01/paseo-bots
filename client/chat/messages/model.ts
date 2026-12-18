// Pure messenger model: stream rows → iMessage-style bubbles. Each turn shows the
// user's message and only the bot's final reply; thoughts, tool calls, progress
// text and task lists stay hidden. Cards that need the user (approvals, sign-ins,
// proposals, questions) and errors stay visible as centred cards.
// No React or React Native here, so it's unit tested.

import { appSignIns } from "../../../shared/apps";
import { proposalIdOf } from "../../../shared/proposals";
import type { StreamLayout, StreamLayoutItem, StreamRow, TurnFooterInfo } from "../stream/model";

export type BubbleSide = "out" | "in" | "center";

export interface BubbleReceipt {
  state: "delivered" | "read";
  /** When the bot picked the message up; null when unknown. */
  at: number | null;
}

export interface BubbleMeta {
  side: BubbleSide;
  /** First bubble of a run from the same sender. */
  first: boolean;
  /** Last bubble of a run: it carries the tail. */
  last: boolean;
  /** A centred time stamp above this bubble ("Today 3:41 PM"). */
  separator: number | null;
  /** Delivered / Read under the newest outgoing message, while it is the newest message. */
  receipt: BubbleReceipt | null;
}

/** A new time stamp appears after an hour of quiet, like Messages. */
export const SEPARATOR_GAP_MS = 60 * 60 * 1000;
/** Bubbles of one sender sit 2 apart; a new sender starts 10 below. */
export const GROUP_GAP = 2;
export const SENDER_GAP = 10;

/** Rows that a messenger shows at all; everything else is the agent's work. */
function isActionable(row: StreamRow): boolean {
  switch (row.kind) {
    case "interaction":
    case "handoff":
    case "routine-run":
    case "plugin-item":
      return true;
    case "notification":
      return row.level === "error";
    case "tool":
      return row.detail.type === "plan" || proposalIdOf(row) !== null || appSignIns(row).length > 0;
    default:
      return false;
  }
}

function isReply(row: StreamRow): boolean {
  return row.kind === "assistant" || row.kind === "genui";
}

/**
 * Picks what a messenger shows from built rows: user messages, the final reply of
 * each finished turn (the replies after the turn's last step), and actionable cards.
 * The running turn shows no reply yet; the typing indicator stands in for it.
 */
export function selectMessageRows(rows: readonly StreamRow[], running: boolean): StreamRow[] {
  const turns: StreamRow[][] = [];
  for (const row of rows) {
    if (row.kind === "user" || turns.length === 0) turns.push([]);
    turns[turns.length - 1]!.push(row);
  }
  const out: StreamRow[] = [];
  turns.forEach((turn, index) => {
    const live = running && index === turns.length - 1;
    let lastWork = -1;
    turn.forEach((row, i) => {
      if (row.kind !== "user" && !isReply(row) && !isActionable(row)) lastWork = i;
    });
    let finals = live ? new Set<StreamRow>() : new Set(turn.filter((row, i) => i > lastWork && isReply(row) && !(row.kind === "assistant" && !row.text.trim())));
    if (!live && finals.size === 0) {
      // The turn ended on a step: its newest reply is still the answer.
      const latest = [...turn].reverse().find((row) => row.kind === "assistant" && row.text.trim());
      if (latest) finals = new Set([latest]);
    }
    for (const row of turn) {
      if (row.kind === "user" || isActionable(row) || finals.has(row)) out.push(row);
    }
  });
  return out;
}

function sideOf(row: StreamRow): BubbleSide {
  if (row.kind === "user") return "out";
  return isReply(row) ? "in" : "center";
}

export interface MessagesOptions {
  running: boolean;
  /** When the running turn started (the bot "read" the message). */
  startedAt?: number | null;
}

/** Messenger layout: bubbles with groups, time stamps and the receipt, in the stream's layout shape. */
export function layoutMessages(rows: readonly StreamRow[], options: MessagesOptions): StreamLayout {
  const shown = selectMessageRows(rows, options.running);
  const sides = shown.map(sideOf);
  const separators = shown.map((row, index) => {
    const previous = shown[index - 1];
    if (!previous) return row.timestamp || null;
    return row.timestamp && row.timestamp - previous.timestamp >= SEPARATOR_GAP_MS ? row.timestamp : null;
  });
  const items = shown.map((row, index): StreamLayoutItem => {
    const side = sides[index]!;
    const continuesAbove = index > 0 && sides[index - 1] === side && side !== "center" && separators[index] === null;
    const continuesBelow = index < shown.length - 1 && sides[index + 1] === side && side !== "center" && separators[index + 1] === null;
    let receipt: BubbleReceipt | null = null;
    if (side === "out" && index === shown.length - 1) {
      const position = rows.indexOf(row);
      const after = position >= 0 ? rows[position + 1] : undefined;
      const read = options.running || after !== undefined;
      receipt = read ? { state: "read", at: (options.running ? options.startedAt : null) ?? after?.timestamp ?? null } : { state: "delivered", at: null };
    }
    return {
      row,
      gapBelow: index === shown.length - 1 ? 0 : continuesBelow ? GROUP_GAP : SENDER_GAP,
      compactBottom: false,
      footer: null,
      bubble: { side, first: !continuesAbove, last: !continuesBelow, separator: separators[index] ?? null, receipt },
    };
  });
  // The newest reply, for reading replies aloud when a turn ends.
  let auxiliaryFooter: TurnFooterInfo | null = null;
  const lastReply = [...shown].reverse().find((row) => row.kind === "assistant");
  if (!options.running && lastReply && shown[shown.length - 1] === lastReply) {
    auxiliaryFooter = { key: lastReply.key, copy: lastReply.kind === "assistant" ? lastReply.text : "", completedAt: lastReply.timestamp, durationMs: null };
  }
  return { items, auxiliaryFooter };
}

// ---------------------------------------------------------------- media

export type MessagePart =
  | { kind: "text"; text: string }
  | { kind: "image"; url: string; alt: string }
  | { kind: "visual"; path: string; title: string; mode: "wide" | "default" };

const IMAGE_EXTENSIONS = /\.(png|jpe?g|gif|webp|heic|bmp|svg)$/i;
const MARKDOWN_IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;
const VISUALIZE = /^\uE200?visualize\uE202?(\{.*\})\uE201?$/;
/** Anything that starts like a visualize directive; never shown as text, even when malformed. */
const VISUALIZE_LIKE = /^[\uE200-\uE202]*visualize[\uE200-\uE202]*\{/;

/** A bare line that is only an image's URL or absolute path. */
function bareImage(line: string): string | null {
  const value = line.replace(/^`|`$/g, "").trim();
  if (!IMAGE_EXTENSIONS.test(value.split(/[?#]/)[0]!)) return null;
  return /^(https?:\/\/|file:\/\/|\/)\S+$/.test(value) ? value : null;
}

function visualOf(line: string): Extract<MessagePart, { kind: "visual" }> | null {
  const json = VISUALIZE.exec(line)?.[1];
  if (!json) return null;
  try {
    const raw = JSON.parse(json) as Record<string, unknown>;
    const path = typeof raw.path === "string" ? raw.path : typeof raw.file === "string" ? raw.file : "";
    if (!path) return null;
    return { kind: "visual", path, title: typeof raw.title === "string" && raw.title ? raw.title : "Visualization", mode: raw.mode === "wide" ? "wide" : "default" };
  } catch {
    return null;
  }
}

/**
 * Splits a reply into text bubbles and media bubbles in their order: Markdown
 * images, bare image paths or URLs on their own line, and visualize directives.
 * Fenced code stays text.
 */
export function splitMessage(text: string): MessagePart[] {
  const parts: MessagePart[] = [];
  let buffer: string[] = [];
  let fence = "";
  const flush = () => {
    const chunk = buffer.join("\n").replace(/^\s*\n+|\n+\s*$/g, "");
    if (chunk.trim()) parts.push({ kind: "text", text: chunk });
    buffer = [];
  };
  // A directive written inside a sentence still gets its own line, so its text never shows.
  const source = text.replace(/[\uE200]?visualize[\uE202]?\{"(?:path|file|title|mode)"[^\n]*?\}[\uE201]?(?=\s|$)/g, (match) => `\n${match}\n`);
  for (const line of source.split("\n")) {
    const trimmed = line.trim();
    if (fence) {
      buffer.push(line);
      if (trimmed.startsWith(fence) && !trimmed.split(fence[0]!).join("")) fence = "";
      continue;
    }
    const opening = /^(`{3,}|~{3,})/.exec(trimmed)?.[1];
    if (opening) {
      fence = opening;
      buffer.push(line);
      continue;
    }
    const visual = visualOf(trimmed);
    if (visual) {
      flush();
      parts.push(visual);
      continue;
    }
    if (VISUALIZE_LIKE.test(trimmed)) continue;
    const bare = bareImage(trimmed);
    if (bare) {
      flush();
      parts.push({ kind: "image", url: bare, alt: "" });
      continue;
    }
    MARKDOWN_IMAGE.lastIndex = 0;
    if (!MARKDOWN_IMAGE.test(line)) {
      buffer.push(line);
      continue;
    }
    MARKDOWN_IMAGE.lastIndex = 0;
    let start = 0;
    for (const match of line.matchAll(MARKDOWN_IMAGE)) {
      const before = line.slice(start, match.index);
      if (before.trim()) buffer.push(before.trimEnd());
      flush();
      parts.push({ kind: "image", url: match[2]!, alt: match[1] ?? "" });
      start = match.index! + match[0].length;
    }
    const rest = line.slice(start);
    if (rest.trim()) buffer.push(rest.trim());
  }
  flush();
  return parts;
}

/** Where an image comes from: the web (or inline data), or a file on the bot's host. */
export function imageSource(url: string): { kind: "uri"; uri: string } | { kind: "file"; path: string } | null {
  if (/^(https?:|data:image\/)/i.test(url)) return { kind: "uri", uri: url };
  if (url.startsWith("file://")) {
    try {
      return { kind: "file", path: decodeURIComponent(new URL(url).pathname) };
    } catch {
      return null;
    }
  }
  if (url.startsWith("/")) return { kind: "file", path: url };
  return null;
}

// ---------------------------------------------------------------- time

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

/**
 * Messages' centred time stamp: the day in bold ("Today", "Yesterday", a weekday
 * within the week, else the date) and the time.
 */
export function separatorLabel(at: number, words: { today: string; yesterday: string }, now: Date = new Date(), locale?: string): { day: string; time: string } {
  const date = new Date(at);
  const time = new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(date);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  let day: string;
  if (sameDay(date, now)) day = words.today;
  else if (sameDay(date, yesterday)) day = words.yesterday;
  else if (startOfToday - at < 6 * 24 * 60 * 60 * 1000 && at < startOfToday) day = new Intl.DateTimeFormat(locale, { weekday: "long" }).format(date);
  else day = new Intl.DateTimeFormat(locale, { year: date.getFullYear() === now.getFullYear() ? undefined : "numeric", month: "short", day: "numeric", weekday: "short" }).format(date);
  return { day, time };
}
