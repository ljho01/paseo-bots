import { describe, expect, it } from "vitest";
import { layoutMessages, selectMessageRows, splitMessage, imageSource } from "../client/chat/messages/model";
import type { StreamRow } from "../client/chat/stream/model";

const user = (key: string, text: string, timestamp = 0): StreamRow => ({ key, kind: "user", text, timestamp });
const reply = (key: string, text: string, timestamp = 0): StreamRow => ({ key, kind: "assistant", text, phase: "complete", timestamp });
const thought = (key: string, timestamp = 0): StreamRow => ({ key, kind: "thought", text: "hmm", loading: false, timestamp });
const tool = (key: string, timestamp = 0): StreamRow => ({ key, kind: "tool", name: "shell", status: "completed", error: null, detail: { type: "unknown", input: null, output: null }, timestamp });

describe("selectMessageRows", () => {
  it("keeps the user message and only the final reply of a finished turn", () => {
    const rows = [user("u", "hi"), reply("a1", "Let me check"), thought("t"), tool("x"), reply("a2", "Done.")];
    expect(selectMessageRows(rows, false).map((row) => row.key)).toEqual(["u", "a2"]);
  });

  it("hides the running turn's replies", () => {
    const rows = [user("u", "hi"), reply("a1", "Working on it"), tool("x")];
    expect(selectMessageRows(rows, true).map((row) => row.key)).toEqual(["u"]);
  });

  it("falls back to the newest reply when a turn ends on a step", () => {
    const rows = [user("u", "hi"), reply("a1", "Here it is"), tool("x")];
    expect(selectMessageRows(rows, false).map((row) => row.key)).toEqual(["u", "a1"]);
  });

  it("keeps error notices", () => {
    const rows: StreamRow[] = [user("u", "hi"), { key: "e", kind: "notification", level: "error", message: "boom", timestamp: 0 }];
    expect(selectMessageRows(rows, false).map((row) => row.key)).toEqual(["u", "e"]);
  });
});

describe("layoutMessages", () => {
  it("groups runs, puts the tail on the last bubble and stamps the time after an hour", () => {
    const hour = 60 * 60 * 1000;
    const rows = [user("u1", "a", 1000), user("u2", "b", 2000), reply("r", "c", 3000), user("u3", "d", 3000 + hour)];
    const { items } = layoutMessages(rows, { running: false });
    expect(items.map((item) => [item.bubble?.side, item.bubble?.first, item.bubble?.last])).toEqual([
      ["out", true, false],
      ["out", false, true],
      ["in", true, true],
      ["out", true, true],
    ]);
    expect(items.map((item) => item.bubble?.separator)).toEqual([1000, null, null, 3000 + hour]);
  });

  it("shows Delivered, then Read once the bot picks the message up", () => {
    expect(layoutMessages([user("u", "hi", 5)], { running: false }).items[0]!.bubble?.receipt).toEqual({ state: "delivered", at: null });
    expect(layoutMessages([user("u", "hi", 5)], { running: true, startedAt: 9 }).items[0]!.bubble?.receipt).toEqual({ state: "read", at: 9 });
    expect(layoutMessages([user("u", "hi"), reply("r", "yo")], { running: false }).items[0]!.bubble?.receipt).toBeNull();
  });
});

describe("splitMessage", () => {
  it("turns visualize directives and images into media, and never leaves the directive text", () => {
    const text = 'Here you go.\n\uE200visualize\uE202{"path":"/v/a.html","title":"Sales","mode":"wide"}\uE201\nTakeaway.\n![shot](/tmp/s.png)\nvisualize{"path":"/v/b.html"}\nvisualize{"path": broken';
    expect(splitMessage(text)).toEqual([
      { kind: "text", text: "Here you go." },
      { kind: "visual", path: "/v/a.html", title: "Sales", mode: "wide" },
      { kind: "text", text: "Takeaway." },
      { kind: "image", url: "/tmp/s.png", alt: "shot" },
      { kind: "visual", path: "/v/b.html", title: "Visualization", mode: "default" },
    ]);
  });

  it("pulls a directive out of the middle of a sentence", () => {
    const parts = splitMessage('See visualize{"path":"/v/c.html","title":"C"} below');
    expect(parts.map((part) => part.kind)).toEqual(["text", "visual", "text"]);
    expect(JSON.stringify(parts)).not.toContain("visualize");
  });

  it("leaves fenced code alone", () => {
    const text = "```\n![x](/a.png)\n```";
    expect(splitMessage(text)).toEqual([{ kind: "text", text }]);
  });

  it("knows where images come from", () => {
    expect(imageSource("https://x/y.png")).toEqual({ kind: "uri", uri: "https://x/y.png" });
    expect(imageSource("file:///tmp/a%20b.png")).toEqual({ kind: "file", path: "/tmp/a b.png" });
    expect(imageSource("relative.png")).toBeNull();
  });
});
