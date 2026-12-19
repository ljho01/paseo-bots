import type { PluginTheme } from "@getpaseo/plugin";
import { useRpc } from "@getpaseo/plugin/client";
import { copyText, HtmlFrame, Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActivityIndicator, Animated, Image, Modal, Platform, Pressable, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { chatImageRpc, chatVisualRpc } from "../../../shared/rpc";
import type { ComposerAttachment } from "../../../shared/attachments";
import { Markdown } from "../../Markdown";
import { content, contentLine, ui } from "../../typography";
import { useStrings } from "../../i18n";
import { chatStrings } from "../../i18n/chat";
import { scrollIntoView } from "../../web";
import { useMenu } from "../../ui/Menu";
import { GenuiBlock } from "../stream/GenuiBlock";
import { RowContent, type RowContext } from "../stream/rows";
import type { StreamLayoutItem, StreamRow } from "../stream/model";
import { imageSource, separatorLabel, splitMessage, type BubbleMeta, type MessagePart } from "./model";
import { messagePalette, type MessagePalette } from "./palette";
import { Entrance, useReducedMotion } from "./motion";

export { messagePalette, type MessagePalette };

type Colors = PluginTheme["colors"];
const isWeb = Platform.OS === "web";
const noopSend = async (_text: string): Promise<void> => {};

// ---------------------------------------------------------------- rows

export interface MessageRowProps {
  item: StreamLayoutItem;
  context: RowContext;
  palette: MessagePalette;
}

type ImageAttachment = Extract<ComposerAttachment, { kind: "image" }>;

/** One message: an optional time stamp, its bubbles, and the receipt under the newest sent message. */
export const MessageRow = memo(function MessageRow({ item, context, palette }: MessageRowProps) {
  const t = useStrings(chatStrings);
  const ref = useRef<View>(null);
  const bubble = item.bubble ?? { side: "center", first: true, last: true, separator: null, receipt: null } satisfies BubbleMeta;
  const highlighted = context.highlightKey === item.row.key;
  useEffect(() => {
    if (highlighted) scrollIntoView(ref.current);
  }, [highlighted]);
  return (
    <View ref={ref} style={{ width: "100%", maxWidth: 980, alignSelf: "center", paddingHorizontal: context.compact ? 4 : 12, marginBottom: item.gapBelow, opacity: 1 }}>
      {bubble.separator !== null ? <TimeSeparator at={bubble.separator} palette={palette} /> : null}
      <View style={highlighted ? { borderRadius: 20, backgroundColor: context.colors.surface2 } : undefined}>
        <Entrance
          kind={item.row.kind === "user" ? "send" : "reply"}
          active={bubble.side !== "center" && (context.isNew?.(item.row.key, item.row.timestamp) ?? false)}
          flipped={context.platform !== "web"}
          origin={bubble.side === "out" ? "right" : "left"}
        >
          <RowBody row={item.row} bubble={bubble} context={context} palette={palette} />
        </Entrance>
      </View>
      {bubble.receipt ? (
        <Text style={{ alignSelf: "flex-end", marginTop: 3, marginRight: 6, fontSize: ui(11), color: palette.meta }}>
          <Text style={{ fontWeight: "600" }}>{bubble.receipt.state === "delivered" ? t("messages.delivered") : t("messages.read")}</Text>
          {bubble.receipt.state === "read" && bubble.receipt.at ? ` ${new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(bubble.receipt.at))}` : ""}
        </Text>
      ) : null}
    </View>
  );
});

function RowBody({ row, bubble, context, palette }: { row: StreamRow; bubble: BubbleMeta; context: RowContext; palette: MessagePalette }) {
  if (row.kind === "user") {
    const attachments = context.attachmentsFor(row);
    const images = attachments.filter((attachment): attachment is ImageAttachment => attachment.kind === "image");
    const files = attachments.filter((attachment) => attachment.kind !== "image");
    const text = row.cardReply ?? row.text;
    const parts: ReactNode[] = [];
    images.forEach((image) => parts.push(<ImageBubble key={image.id} side="out" palette={palette} compact={context.compact} source={{ uri: `data:${image.mimeType};base64,${image.data}` }} alt={image.name} />));
    files.forEach((file) => parts.push(<TextBubble key={file.id} side="out" palette={palette} tail={false} row={row} context={context}><Text style={{ color: palette.outgoingText, fontSize: content() }}>📎 {file.name}</Text></TextBubble>));
    if (text.trim()) parts.push(
      <TextBubble key="text" side="out" palette={palette} tail={bubble.last} row={row} context={context}>
        <Text selectable style={{ color: palette.outgoingText, fontSize: content(), lineHeight: contentLine(), ...(isWeb ? ({ overflowWrap: "anywhere" } as object) : {}) }}>{text}</Text>
      </TextBubble>,
    );
    return <View style={{ alignItems: "flex-end", gap: 2 }}>{parts}</View>;
  }
  if (row.kind === "assistant") return <ReplyBubbles row={row} bubble={bubble} context={context} palette={palette} />;
  if (row.kind === "genui") {
    return (
      <View style={{ alignItems: "flex-start" }}>
        <View style={{ width: "100%", maxWidth: context.compact ? "100%" : 720, borderRadius: 18, overflow: "hidden", borderWidth: 1, borderColor: palette.hairline, backgroundColor: palette.card, padding: 8 }}>
          <GenuiBlock row={row} theme={context.theme} compact={context.compact} platform={context.platform} agentId={context.agentId} send={context.sendToAgent ?? noopSend} playAudio={context.playAudio ?? null} />
        </View>
      </View>
    );
  }
  // Cards that need the user, centred like a system message.
  return (
    <View style={{ width: "100%", maxWidth: 640, alignSelf: "center", paddingVertical: 4 }}>
      <RowContent row={row} context={context} compactBottom={false} />
    </View>
  );
}

function ReplyBubbles({ row, bubble, context, palette }: { row: Extract<StreamRow, { kind: "assistant" }>; bubble: BubbleMeta; context: RowContext; palette: MessagePalette }) {
  const parts = useMemo(() => splitMessage(row.text), [row.text]);
  const lastText = parts.map((part) => part.kind).lastIndexOf("text");
  return (
    <View style={{ alignItems: "flex-start", gap: 2 }}>
      {parts.map((part, index) => <ReplyPart key={index} part={part} tail={bubble.last && index === parts.length - 1 && index === lastText} row={row} context={context} palette={palette} />)}
    </View>
  );
}

function ReplyPart({ part, tail, row, context, palette }: { part: MessagePart; tail: boolean; row: Extract<StreamRow, { kind: "assistant" }>; context: RowContext; palette: MessagePalette }) {
  if (part.kind === "text") {
    return (
      <TextBubble side="in" palette={palette} tail={tail} row={row} context={context} copy={part.text}>
        <View style={{ marginVertical: -4, ...(isWeb ? ({ userSelect: "text" } as object) : {}) }}>
          <Markdown colors={context.colors} text={part.text} />
        </View>
      </TextBubble>
    );
  }
  if (part.kind === "image") return <ReplyImage url={part.url} alt={part.alt} context={context} palette={palette} />;
  return <VisualBubble path={part.path} title={part.title} wide={part.mode === "wide"} context={context} palette={palette} />;
}

// ---------------------------------------------------------------- text bubble

const BUBBLE_RADIUS = 18;

/** A text bubble with Messages' tail (the classic two-layer curve) on the last of a run. */
function TextBubble({ side, palette, tail, row, context, copy, children }: { side: "in" | "out"; palette: MessagePalette; tail: boolean; row: Extract<StreamRow, { kind: "user" | "assistant" }>; context: RowContext; copy?: string; children: ReactNode }) {
  const menu = useMenu();
  const toast = useToast();
  const t = useStrings(chatStrings);
  const color = side === "out" ? palette.outgoing : palette.incoming;
  const openMenu = (event: GestureResponderEvent) => {
    const text = copy ?? row.text;
    const { pageX, pageY } = event.nativeEvent;
    const copyEntry = { label: t("messages.copy"), icon: "Copy", onSelect: () => void copyText(text).then(() => toast.show(t("rows.copied"))) };
    if (!menu.provided) return void copyEntry.onSelect();
    const saved = context.bookmarkedRows?.has(row.key) ?? false;
    menu.open({
      anchor: { x: pageX ?? 0, y: pageY ?? 0, width: 0, height: 0 },
      width: 220,
      title: t("messages.message"),
      entries: [
        copyEntry,
        ...(context.quoteMessage ? [{ label: t("rows.quote"), icon: "Reply", onSelect: () => context.quoteMessage?.(row) }] : []),
        ...(context.forkMessage ? [{ label: t("rows.fork"), icon: "GitFork", onSelect: () => context.forkMessage?.(row) }] : []),
        ...(context.bookmarkMessage ? [{ label: saved ? t("rows.removeBookmark") : t("rows.saveMessage"), icon: saved ? "BookmarkCheck" : "Bookmark", onSelect: () => context.bookmarkMessage?.(row, !saved) }] : []),
      ],
    });
  };
  const webMenu = isWeb ? { onContextMenu: (event: GestureResponderEvent & { preventDefault?(): void }) => { event.preventDefault?.(); openMenu(event); } } : {};
  return (
    <View style={{ maxWidth: context.compact ? "82%" : "72%", flexShrink: 1, marginHorizontal: 8 }}>
      {tail ? (
        <>
          <View pointerEvents="none" style={{ position: "absolute", bottom: 0, height: 22, width: 20, backgroundColor: color, ...(side === "out" ? { right: -7, borderBottomLeftRadius: 16 } : { left: -7, borderBottomRightRadius: 16 }) }} />
          <View pointerEvents="none" style={{ position: "absolute", bottom: 0, height: 22, width: 26, backgroundColor: palette.background, ...(side === "out" ? { right: -26, borderBottomLeftRadius: 10 } : { left: -26, borderBottomRightRadius: 10 }) }} />
        </>
      ) : null}
      <Pressable
        testID={side === "out" ? "bubble-out" : "bubble-in"}
        onLongPress={openMenu}
        delayLongPress={350}
        {...(webMenu as object)}
        style={{ backgroundColor: color, borderRadius: BUBBLE_RADIUS, paddingHorizontal: 13, paddingVertical: 8, minWidth: 36, cursor: "auto" } as object}
      >
        {children}
      </Pressable>
    </View>
  );
}

// ---------------------------------------------------------------- separator & typing

function TimeSeparator({ at, palette }: { at: number; palette: MessagePalette }) {
  const t = useStrings(chatStrings);
  const label = separatorLabel(at, { today: t("messages.today"), yesterday: t("messages.yesterday") });
  return (
    <Text style={{ textAlign: "center", marginTop: 14, marginBottom: 8, fontSize: ui(11), color: palette.meta }}>
      <Text style={{ fontWeight: "600" }}>{label.day}</Text> {label.time}
    </Text>
  );
}

/** Messages' typing indicator: three pulsing dots in a grey bubble with the small trailing circles. */
export function TypingBubble({ palette, name, compact, flipped = false }: { palette: MessagePalette; name: string; compact: boolean; flipped?: boolean }) {
  const t = useStrings(chatStrings);
  const reduced = useReducedMotion();
  const phase = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (reduced) return;
    const loop = Animated.loop(Animated.timing(phase, { toValue: 3, duration: 1350, useNativeDriver: Platform.OS !== "web" }));
    loop.start();
    return () => loop.stop();
  }, [phase, reduced]);
  // Each dot in turn brightens and lifts a little, like Messages.
  const dot = (index: number) => {
    const range = { inputRange: [0, index, index + 0.5, index + 1, 3], extrapolate: "clamp" as const };
    const opacity = reduced ? 0.6 : phase.interpolate({ ...range, outputRange: [0.35, 0.35, 1, 0.35, 0.35] });
    const translateY = reduced ? 0 : phase.interpolate({ ...range, outputRange: [0, 0, -2.5, 0, 0] });
    const scale = reduced ? 1 : phase.interpolate({ ...range, outputRange: [1, 1, 1.15, 1, 1] });
    return <Animated.View key={index} style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: palette.dots, opacity, transform: [{ translateY }, { scale }] }} />;
  };
  return (
    <View accessibilityRole="text" accessibilityLabel={t("messages.typing", { name })} testID="typing-indicator" style={{ width: "100%", maxWidth: 980, alignSelf: "center", paddingHorizontal: compact ? 4 : 12, paddingTop: 10, paddingBottom: 14 }}>
      <Entrance kind="pop" active origin="left" flipped={flipped}>
      <View style={{ marginLeft: 8, alignSelf: "flex-start" }}>
        <View style={{ position: "absolute", left: -3, bottom: -3, width: 12, height: 12, borderRadius: 6, backgroundColor: palette.incoming }} />
        <View style={{ position: "absolute", left: -9, bottom: -9, width: 6, height: 6, borderRadius: 3, backgroundColor: palette.incoming }} />
        <View style={{ flexDirection: "row", gap: 5, alignItems: "center", height: 36, paddingHorizontal: 14, borderRadius: BUBBLE_RADIUS, backgroundColor: palette.incoming }}>
          {[0, 1, 2].map(dot)}
        </View>
      </View>
      </Entrance>
    </View>
  );
}

// ---------------------------------------------------------------- media

/** Width the row offers, measured, so media never spills out of a narrow pane. */
function useAvailable(): [number | null, (event: LayoutChangeEvent) => void] {
  const [width, setWidth] = useState<number | null>(null);
  return [width, (event) => setWidth(Math.round(event.nativeEvent.layout.width))];
}

function mediaWidth(available: number | null, compact: boolean, wide = false): number {
  const { width } = { width: available ?? (compact ? 320 : 440) };
  const room = Math.max(160, width - 16);
  if (compact) return Math.min(room, wide ? 720 : Math.round(room * 0.82));
  return Math.min(room, wide ? 760 : 460);
}

/** An image a reply points to: from the web, or a file on this host read through the plugin. */
function ReplyImage({ url, alt, context, palette }: { url: string; alt: string; context: RowContext; palette: MessagePalette }) {
  const source = useMemo(() => imageSource(url), [url]);
  const local = context.botId !== null;
  const read = useRpc(chatImageRpc);
  const file = useQuery({
    queryKey: ["paseo-bots", "chat-image", source?.kind === "file" ? source.path : ""],
    queryFn: () => read({ path: source?.kind === "file" ? source.path : "" }),
    enabled: source?.kind === "file" && local,
    staleTime: Infinity,
    retry: 1,
  });
  if (source?.kind === "uri") return <ImageBubble side="in" palette={palette} compact={context.compact} source={{ uri: source.uri }} alt={alt} />;
  if (source?.kind === "file" && local && file.data) return <ImageBubble side="in" palette={palette} compact={context.compact} source={{ uri: `data:${file.data.mimeType};base64,${file.data.data}` }} alt={alt} />;
  const failed = !source || !local || file.isError;
  return <MediaPlaceholder palette={palette} compact={context.compact} failed={failed} kind="image" />;
}

function MediaPlaceholder({ palette, compact, failed, kind, height = 180 }: { palette: MessagePalette; compact: boolean; failed: boolean; kind: "image" | "visual"; height?: number }) {
  const t = useStrings(chatStrings);
  const [available, onLayout] = useAvailable();
  const width = mediaWidth(available, compact);
  return (
    <View onLayout={onLayout} style={{ width: "100%" }}>
    <View style={{ marginHorizontal: 8, width, height, borderRadius: BUBBLE_RADIUS, backgroundColor: palette.incoming, alignItems: "center", justifyContent: "center", gap: 8 }}>
      {failed ? <Icon name={kind === "image" ? "ImageOff" : "ChartNoAxesCombined"} size={22} color={palette.meta} /> : <ActivityIndicator color={palette.meta} />}
      {failed ? <Text style={{ fontSize: ui(13), color: palette.meta }}>{kind === "image" ? t("messages.imageUnavailable") : t("messages.visualUnavailable")}</Text> : null}
    </View>
    </View>
  );
}

/** Messages' photo bubble: the picture itself, rounded, large; a tap opens it full screen. */
export function ImageBubble({ side, palette, compact, source, alt }: { side: "in" | "out"; palette: MessagePalette; compact: boolean; source: { uri: string }; alt: string }) {
  const t = useStrings(chatStrings);
  const [available, onLayout] = useAvailable();
  const maxWidth = mediaWidth(available, compact);
  const [ratio, setRatio] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    Image.getSize(source.uri, (width, height) => height > 0 && setRatio(width / height), () => setRatio(4 / 3));
  }, [source.uri]);
  const width = maxWidth;
  const height = ratio ? Math.min(width / ratio, compact ? 520 : 560) : width * 0.75;
  const fitted = ratio ? Math.min(width, height * ratio) : width;
  return (
    <View onLayout={onLayout} style={{ width: "100%" }}>
      <Pressable testID="image-bubble" accessibilityRole="imagebutton" accessibilityLabel={alt || t("messages.openImage")} onPress={() => setOpen(true)} style={{ marginHorizontal: 8, alignSelf: side === "out" ? "flex-end" : "flex-start" }}>
        <Image source={source} accessibilityIgnoresInvertColors resizeMode="cover" style={{ width: fitted, height, borderRadius: BUBBLE_RADIUS, backgroundColor: palette.incoming }} />
      </Pressable>
      {open ? (
        <FullScreen palette={palette} title={alt} onClose={() => setOpen(false)}>
          <Image source={source} resizeMode="contain" style={{ flex: 1, width: "100%" }} />
        </FullScreen>
      ) : null}
    </View>
  );
}

const SERIES_LIGHT = ["#007AFF", "#FF9500", "#34C759", "#FF2D55", "#AF52DE", "#FFCC00", "#5AC8FA", "#8E8E93"];
const SERIES_DARK = ["#0A84FF", "#FF9F0A", "#30D158", "#FF375F", "#BF5AF2", "#FFD60A", "#64D2FF", "#98989D"];

/** The fragment with the theme variables the visualize instructions promise. */
export function visualDocument(code: string, palette: MessagePalette, colors: Colors): string {
  const series = (palette.dark ? SERIES_DARK : SERIES_LIGHT).map((color, i) => `--viz-series-${i + 1}:${color};--pv-c${i + 1}:${color};`).join("");
  const css = `:root{color-scheme:${palette.dark ? "dark" : "light"};--background:${palette.card};--foreground:${palette.dark ? "#FFFFFF" : "#000000"};--border:${palette.hairline};--muted-foreground:${palette.meta};--pv-text:var(--foreground);--pv-muted:var(--muted-foreground);--pv-border:var(--border);--pv-surface:${palette.incoming};--pv-surface-2:${palette.incoming};--pv-accent:${palette.outgoing};--pv-accent-text:#fff;--pv-success:${colors.statusSuccess};--pv-warning:${colors.statusWarning};--pv-danger:${colors.statusDanger};${series}--pv-font:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI","Noto Sans KR",sans-serif;--pv-mono:ui-monospace,SFMono-Regular,Menlo,monospace;--pv-radius:10px}
*,*::before,*::after{box-sizing:border-box}html,body{margin:0;padding:0;background:var(--background);color:var(--foreground);font-family:var(--pv-font);font-size:15px;line-height:1.45;-webkit-font-smoothing:antialiased}body{padding:14px;overflow-x:hidden}svg,canvas,img{max-width:100%}svg{height:auto}button,select,input{font:inherit;color:inherit}button{background:var(--pv-surface);border:0;border-radius:999px;padding:6px 14px;cursor:pointer}input[type=range]{accent-color:var(--pv-accent)}a{color:var(--pv-accent)}`;
  return `<style>${css}</style>${code}`;
}

/** A visualize fragment inside a bubble-shaped card: sandboxed, sized to its content; expand for full screen. */
function VisualBubble({ path, title, wide, context, palette }: { path: string; title: string; wide: boolean; context: RowContext; palette: MessagePalette }) {
  const t = useStrings(chatStrings);
  const read = useRpc(chatVisualRpc);
  const [available, onLayout] = useAvailable();
  const cardWidth = Math.min(mediaWidth(available, context.compact, true), wide ? 760 : 620);
  const local = context.botId !== null && !!context.agentId;
  const query = useQuery({
    queryKey: ["paseo-bots", "chat-visual", context.agentId, path],
    queryFn: () => read({ agentId: context.agentId ?? "", path }),
    enabled: local,
    staleTime: Infinity,
    retry: 1,
  });
  const [open, setOpen] = useState(false);
  const html = useMemo(() => (query.data ? visualDocument(query.data.html, palette, context.colors) : ""), [query.data, palette, context.colors]);
  if (!html) return <MediaPlaceholder palette={palette} compact={context.compact} failed={!local || query.isError} kind="visual" height={200} />;
  return (
    <View onLayout={onLayout} style={{ width: "100%" }}>
    <View testID="visual-bubble" style={{ marginHorizontal: 8, width: cardWidth, maxWidth: "100%", borderRadius: BUBBLE_RADIUS, overflow: "hidden", borderWidth: 1, borderColor: palette.hairline, backgroundColor: palette.card }}>
      <View>
        <HtmlFrame html={html} autoHeight={{ min: 140, max: context.compact ? 560 : 820 }} testID="visual-frame" />
        {/* On phones the bubble is a preview, like Messages: a tap opens it full screen, where it is interactive. */}
        {context.compact ? <Pressable testID="visual-open" accessibilityRole="button" accessibilityLabel={t("messages.openVisual")} onPress={() => setOpen(true)} style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }} /> : null}
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={t("messages.openVisual")}
        onPress={() => setOpen(true)}
        style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: 1, borderTopColor: palette.hairline }}
      >
        <Icon name="ChartNoAxesCombined" size={15} color={palette.meta} />
        <Text numberOfLines={1} style={{ flex: 1, fontSize: ui(13), fontWeight: "600", color: palette.dark ? "#FFFFFF" : "#000000" }}>{title}</Text>
        <Icon name="Maximize2" size={15} color={palette.meta} />
      </Pressable>
      {open ? (
        <FullScreen palette={palette} title={title} onClose={() => setOpen(false)} light>
          <View style={{ flex: 1, width: "100%", maxWidth: 1200, alignSelf: "center", borderRadius: context.compact ? 0 : 14, overflow: "hidden", backgroundColor: palette.card }}>
            <HtmlFrame html={html} fill />
          </View>
        </FullScreen>
      ) : null}
    </View>
    </View>
  );
}

/** A full-screen viewer over everything, closed with ✕ or Escape (the Modal's request to close). */
function FullScreen({ palette, title, onClose, light = false, children }: { palette: MessagePalette; title: string; onClose(): void; light?: boolean; children: ReactNode }) {
  const t = useStrings(chatStrings);
  const background = light ? palette.background : "#000000";
  const foreground = light && !palette.dark ? "#000000" : "#FFFFFF";
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View testID="media-viewer" style={{ flex: 1, backgroundColor: background }}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingTop: Platform.OS === "ios" ? 52 : 12, paddingHorizontal: 12, paddingBottom: 8, gap: 8 }}>
          <Text numberOfLines={1} style={{ flex: 1, fontSize: ui(15), fontWeight: "600", color: foreground, textAlign: "center", marginLeft: 40 }}>{title}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t("messages.close")} onPress={onClose} style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: light ? palette.incoming : "rgba(255,255,255,0.16)" }}>
            <Icon name="X" size={18} color={foreground} />
          </Pressable>
        </View>
        <View style={{ flex: 1, padding: light ? 12 : 0, paddingBottom: Platform.OS === "ios" ? 34 : 12 }}>{children}</View>
      </View>
    </Modal>
  );
}
