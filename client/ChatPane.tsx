import type { PluginTheme } from "@getpaseo/plugin";
import { AgentChat, Icon, useToast } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef, useState } from "react";
import { Modal, Pressable, Text, View, type LayoutRectangle } from "react-native";
import type { toWire } from "../shared/attachments";
import type { Bot } from "../shared/bot";
import { displayTitle } from "../shared/chat";
import { quoteMessage, type MessageBookmark } from "../shared/bookmarks";
import { Avatar } from "./Avatar";
import { Composer } from "./chat/Composer";
import { DriftNotice, type ChatDriftNotice } from "./chat/DriftNotice";
import { ChatStream } from "./chat/Stream";
import { messagePalette, type MessagePalette } from "./chat/messages/palette";
import { chatStrings } from "./i18n/chat";
import { homeIndicatorInset } from "./keyboard";
import { SubagentsTrack } from "./chat/SubagentsTrack";
import { useAgentStepsLevel } from "./chat/stream/steps-preference";
import { BookmarksSheet, useMessageBookmarks } from "./chat/Bookmarks";
import { pendingBookmarkReveal, requestBookmarkReveal, takeBookmarkReveal } from "./chat/bookmark-reveal";
import { insertDraftText, useDraftStore } from "./chat/composer/drafts";
import type { ChatConfigPatch, ChatControlOverride, ProviderCatalogEntry } from "./chat/composer/controls-logic";
import { composerDraftKey, type ClientSlashCommandKind } from "./chat/composer/logic";
import { useChatSubagents, type BotHost } from "./data";
import { errorText, nativeTokens } from "./native";
import { ui } from "./typography";
import { measureAnchor, useMenu } from "./ui/Menu";
import { listenForFind } from "./web";
import type { ChatState } from "./useChat";
import { HeaderButton } from "./ui/HeaderButton";
import { useStrings } from "./i18n";
import { surfaceStrings } from "./i18n/surface";

type Colors = PluginTheme["colors"];

export interface ChatPaneProps {
  colors: Colors;
  /** The full theme, for renderers that need more than colors (genui cards). */
  theme: PluginTheme;
  /** Plays a genui card's audio; null when the client hasn't captured one. */
  playAudio?: ((dataUrl: string) => Promise<void>) | null;
  bot: Bot;
  host: BotHost;
  chat: ChatState;
  chatId: string | null;
  panelOpen: boolean;
  hostHeader?: boolean;
  layout: { compact: boolean; platform: "ios" | "android" | "web" };
  keyboardOpen: boolean;
  /** Bumps when Paseo's font sizes change, so list rows re-render. */
  typeVersion: number;
  onBack?(): void;
  /** Opens the bot menu anchored to the header's "···" button. */
  onBotMenu(anchor: LayoutRectangle | null): void;
  onTogglePanel(): void;
  /** Creates the chat with its first message. */
  onStart(message: OutgoingMessage): Promise<void>;
  onOpenDictation?(): Promise<void>;
  /** Provider catalog entry for this chat's provider (models, thinking options, modes). */
  providerEntry?: ProviderCatalogEntry | null;
  /** Unsent per-draft overrides when `chatId === null`. */
  draftOverride?: ChatControlOverride;
  onDraftOverride?(patch: ChatControlOverride): void;
  /** Updates model, thinking level or approval mode on a live local bot chat. */
  onConfigureChat?(patch: ChatConfigPatch): Promise<void>;
  /** Executes a built-in Paseo client slash command (e.g. /clear, /exit). */
  forkId?: string;
  onFork?(row: import("./chat/stream/fork").ForkRow): void;
  nativeChat?: boolean;
  onClientCommand?(kind: ClientSlashCommandKind): void | Promise<void>;
  /** Shows another chat of this bot (a routine run's own chat). */
  onOpenChat(chatId: string): void;
  onOpenBotChat?(botId: string, chatId: string): void;
  /** Opens this chat in Paseo's own chat view (other plugins' cards are interactive there). */
  onOpenInPaseo?(): void;
  /** How this open chat differs from the bot's current settings, which only new chats pick up. */
  drift?: ChatDriftNotice | null;
  /** Opens a new chat draft for this bot. */
  onNewChat?(): void;
  /** Opens a specific agent (such as a delegated subagent) in Paseo's chat view. */
  onOpenAgentInPaseo?(agentId: string): void;
}


export type { ChatDriftNotice };

export interface OutgoingMessage {
  text: string;
  messageId: string;
  images: { data: string; mimeType: string }[];
  attachments: ReturnType<typeof toWire>["attachments"];
}

/** The bot whose new chat should open dictation once it exists. */
let pendingDictation: string | null = null;

/** Paseo's composer for this chat in a bottom sheet, for its microphone and transcription. */
function DictationSheet({ palette, agentId, hostId, compact, onClose }: { palette: MessagePalette; agentId: string; hostId: string; compact: boolean; onClose(): void }) {
  const m = useStrings(chatStrings);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessibilityLabel={m("messages.close")} onPress={onClose} style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.25)" }} />
      <View testID="dictation-sheet" style={{ height: compact ? 300 : 290, width: "100%", maxWidth: 760, alignSelf: "center", borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: "hidden", backgroundColor: palette.background, paddingBottom: compact ? homeIndicatorInset() : 0 }}>
        <View style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 16, paddingTop: 10, paddingBottom: 6, gap: 8 }}>
          <Icon name="Mic" size={15} color={palette.outgoing} />
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: ui(14), fontWeight: "600", color: palette.dark ? "#FFFFFF" : "#000000" }}>{m("messages.dictation")}</Text>
            <Text style={{ fontSize: ui(12), color: palette.meta }}>{m("messages.dictationHint")}</Text>
          </View>
          <Pressable accessibilityRole="button" accessibilityLabel={m("messages.close")} onPress={onClose} style={{ width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center", backgroundColor: palette.incoming }}>
            <Icon name="X" size={15} color={palette.meta} />
          </Pressable>
        </View>
        {/* Paseo's chat fills its parent; a tall chat anchored to the bottom of a short window shows its composer. */}
        <View style={{ flex: 1, overflow: "hidden" }}>
          <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 720 }}>
            <AgentChat testID="bots-dictation-chat" agentId={agentId} hostId={hostId} composer={{ controls: "all" }} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

export function ChatPane({ colors, theme, playAudio, bot, host, chat, chatId, panelOpen, layout, keyboardOpen, typeVersion, hostHeader = false, onBack, onBotMenu, onTogglePanel, onStart, onOpenDictation, providerEntry, draftOverride, onDraftOverride, onConfigureChat, forkId, onFork, nativeChat, onClientCommand, onOpenChat, onOpenBotChat, onOpenInPaseo, drift, onNewChat, onOpenAgentInPaseo }: ChatPaneProps) {
  const t = useStrings(surfaceStrings);
  const subagents = useChatSubagents(host, chatId);
  const running = chat.agent?.status === "running" || chat.agent?.status === "initializing";
  const empty = chat.entries.length === 0 && !chat.loading && !chat.error && (chat.agent?.pendingPermissions.length ?? 0) === 0;
  const title = chatId ? displayTitle(chat.agent?.title) : t("chat.newChat");
  const nativeAvailable = nativeChat && host.online && typeof AgentChat === "function";
  const useNative = nativeAvailable && !!chatId;
  const canFind = !useNative && chatId !== null && !empty;
  const toast = useToast();
  const saved = useMessageBookmarks(bot.id, host.key, chatId);
  const [bookmarksOpen, setBookmarksOpen] = useState(false);
  const [revealBookmark, setRevealBookmark] = useState(() => pendingBookmarkReveal(host.key, bot.id, chatId));
  useEffect(() => { takeBookmarkReveal(host.key, bot.id, chatId); }, [host.key, bot.id, chatId]);
  const [findOpen, setFindOpen] = useState(false);
  const draftStore = useDraftStore();
  const [stepsLevel] = useAgentStepsLevel();
  useEffect(() => setFindOpen(false), [chatId]);
  // ⌘F / Ctrl+F finds in the open chat on the desktop.
  useEffect(() => (canFind ? listenForFind(() => setFindOpen(true)) : undefined), [canFind]);
  const useDraft = async (text: string) => {
    try { await insertDraftText(draftStore, composerDraftKey(host.key, bot.id, chatId), text); }
    catch (error) { toast.error(errorText(error)); }
  };
  const openBookmark = (bookmark: MessageBookmark) => {
    setBookmarksOpen(false);
    setFindOpen(false);
    if (bookmark.chatId === chatId) setRevealBookmark(bookmark);
    else { requestBookmarkReveal(bookmark); onOpenChat(bookmark.chatId); }
  };

  // Bot chats read like a messenger; Paseo's own chat view (menu option) keeps every step.
  const palette = messagePalette(colors);
  // Dictation is Paseo's own (its composer's microphone, e807a9e): a sheet with Paseo's
  // composer for this chat. A draft first becomes a chat without a message, then the sheet opens.
  const dictationAvailable = host.online && typeof AgentChat === "function";
  const [dictating, setDictating] = useState(false);
  const dictateDraft = async () => {
    pendingDictation = bot.id;
    try { await onOpenDictation?.(); } catch (error) { pendingDictation = null; throw error; }
  };
  useEffect(() => {
    if (chatId && pendingDictation === bot.id) {
      pendingDictation = null;
      setDictating(true);
    }
  }, [chatId, bot.id]);
  // Sending from the sheet starts a turn: the sheet steps aside for the reply.
  const wasRunning = useRef(running);
  useEffect(() => {
    if (running && !wasRunning.current) setDictating(false);
    wasRunning.current = running;
  }, [running]);
  return (
    <View style={{ flex: 1, position: "relative", backgroundColor: useNative ? colors.surface0 : palette.background }}>
      <Header
        colors={colors}
        palette={palette}
        hostHeader={hostHeader}
        title={title}
        subtitle={bot.name}
        avatar={bot.avatar}
        hostBadge={host.isLocal ? null : host.label}
        compact={layout.compact}
        panelOpen={panelOpen}
        onBack={onBack}
        onMenu={onBotMenu}
        onTogglePanel={onTogglePanel}
        onFind={canFind ? () => setFindOpen((open) => !open) : undefined}
        onBookmarks={useNative ? undefined : () => setBookmarksOpen(true)}
      />
      {useNative ? <AgentChat testID="bots-paseo-chat" key={chatId} agentId={chatId} hostId={host.key} composer={{ controls: "all" }} /> : <>
      {chatId === null || (empty && !revealBookmark) ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center", gap: 12, padding: 24 }}>
          <Avatar avatar={bot.avatar} size={56} />
          <Text style={{ color: colors.foreground, fontSize: ui(18), fontWeight: "500" }}>{bot.name}</Text>
          {bot.description ? (
            <Text style={{ color: colors.foregroundMuted, fontSize: ui(14), textAlign: "center", maxWidth: 420 }}>{bot.description}</Text>
          ) : null}
        </View>
      ) : (
        <ChatStream key={chatId} colors={colors} theme={theme} chat={chat} api={host.api} agentId={chatId} compact={layout.compact} platform={layout.platform} typeVersion={typeVersion} playAudio={playAudio} onOpenChat={onOpenChat} onOpenBotChat={onOpenBotChat} onOpenInPaseo={onOpenInPaseo} voice={bot.voice} findOpen={findOpen} onCloseFind={() => setFindOpen(false)} onUseDraft={(text) => void useDraft(text)}
          onFork={onFork}
          onQuote={(row) => { try { void useDraft(quoteMessage(row.text, row.kind)); } catch (error) { toast.error(errorText(error)); } }}
          bookmarkedRows={saved.savedRows}
          onBookmark={saved.ready ? (row, keep) => void saved.change({ botId: bot.id, hostId: host.key, chatId, rowKey: row.key, role: row.kind, chatTitle: title.slice(0, 200), messageAt: row.timestamp, createdAt: new Date().toISOString() }, keep) : undefined}
          revealBookmark={revealBookmark} onRevealComplete={() => setRevealBookmark(null)}
          stepsLevel={stepsLevel}
          variant="messages"
          botName={bot.name}
          {...(host.isLocal ? { botId: bot.id } : {})} />
      )}
      {chatId !== null ? (
        <SubagentsTrack
          colors={colors}
          host={host}
          chatId={chatId}
          subagents={subagents.data ?? []}
          compact={layout.compact}
          onOpenAgentInPaseo={onOpenAgentInPaseo}
        />
      ) : null}
      {drift && chatId ? <DriftNotice key={`${chatId}:${drift.provider}:${drift.setup}`} colors={colors} drift={drift} onNewChat={onNewChat} /> : null}
      <Composer
        colors={colors}
        bot={bot}
        host={host}
        agentId={chatId}
        agent={chat.agent}
        providerEntry={providerEntry}
        draftOverride={draftOverride}
        onDraftOverride={onDraftOverride}
        onConfigureChat={onConfigureChat}
        variant="messages"
        running={running}
        layout={layout}
        keyboardOpen={keyboardOpen}
        onStart={onStart}
        onOpenDictation={dictationAvailable && !chatId && onOpenDictation ? dictateDraft : undefined}
        onDictate={dictationAvailable && chatId ? () => setDictating(true) : undefined}
        forkId={forkId}
        onOpenInPaseo={onOpenInPaseo}
        onClientCommand={onClientCommand}
      />
      </>}
      {dictating && chatId && !useNative ? <DictationSheet palette={palette} agentId={chatId} hostId={host.key} compact={layout.compact} onClose={() => setDictating(false)} /> : null}
      {bookmarksOpen ? <BookmarksSheet colors={colors} botName={bot.name} bookmarks={saved.bookmarks} onOpen={openBookmark} onRemove={(bookmark) => void saved.change(bookmark, false)} onClose={() => setBookmarksOpen(false)} /> : null}
    </View>
  );
}

// ---------------------------------------------------------------- header

interface HeaderProps {
  colors: Colors;
  palette: MessagePalette;
  title: string;
  subtitle: string;
  /** Host label when the bot runs on another host. */
  hostBadge: string | null;
  compact: boolean;
  panelOpen: boolean;
  hostHeader?: boolean;
  avatar?: Bot["avatar"];
  onBack?(): void;
  onMenu(anchor: LayoutRectangle | null): void;
  onTogglePanel(): void;
  /** Opens or closes find in chat; absent while there's nothing to find. */
  onFind?: () => void;
  onBookmarks?(): void;
}

/**
 * One header, like Messages: back on the left, the bot's picture and name in the middle
 * (opening its settings, like a contact card), the few actions on the right. On phones
 * Paseo's own header already leads back and names the chat, so the bot sits there as a
 * single floating picture that opens the chat's options instead of a second bar.
 */
function Header({ colors, palette, title, subtitle, hostBadge, compact, panelOpen, onBack, onMenu, onTogglePanel, onFind, onBookmarks, hostHeader, avatar }: HeaderProps) {
  const t = useStrings(surfaceStrings);
  const m = useStrings(chatStrings);
  const menu = useMenu();
  const menuButton = useRef<View>(null);
  const openMenu = () => void measureAnchor(menuButton).then(onMenu);
  const ink = palette.dark ? "#FFFFFF" : "#000000";
  if (compact && hostHeader) {
    const openOptions = () => void measureAnchor(menuButton).then((anchor) => {
      if (!menu.provided || !anchor) return onTogglePanel();
      menu.open({
        anchor,
        align: "end",
        width: 220,
        title: m("messages.botMenu"),
        entries: [
          { label: m("messages.settings"), icon: "UserRound", onSelect: onTogglePanel },
          ...(onFind ? [{ label: m("messages.find"), icon: "Search", onSelect: onFind }] : []),
          ...(onBookmarks ? [{ label: m("messages.saved"), icon: "Bookmark", onSelect: onBookmarks }] : []),
          { label: m("messages.more"), icon: "Ellipsis", onSelect: () => onMenu(anchor) },
        ],
      });
    });
    return (
      <View pointerEvents="box-none" style={{ position: "absolute", top: 8, right: 10, zIndex: 30 }}>
        <View ref={menuButton} collapsable={false}>
          <Pressable
            testID="chat-contact"
            accessibilityRole="button"
            accessibilityLabel={`${subtitle}, ${m("messages.botMenu")}`}
            onPress={openOptions}
            style={({ pressed }) => ({ width: 40, height: 40, borderRadius: 20, alignItems: "center", justifyContent: "center", backgroundColor: palette.dark ? "rgba(38,38,41,0.92)" : "rgba(255,255,255,0.92)", borderWidth: 1, borderColor: palette.hairline, opacity: pressed ? 0.7 : 1, shadowColor: "#000", shadowOpacity: 0.12, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 3 })}
          >
            {avatar ? <Avatar avatar={avatar} size={30} /> : <Icon name="UserRound" size={18} color={palette.meta} />}
          </Pressable>
        </View>
      </View>
    );
  }
  return (
    <View testID="chat-header" style={{ height: compact ? 58 : 54, flexDirection: "row", alignItems: "center", paddingHorizontal: compact ? 4 : 10, borderBottomWidth: 1, borderBottomColor: palette.hairline, backgroundColor: palette.background }}>
      {/* The contact sits in the middle of the whole bar, whatever the sides hold. */}
      <View pointerEvents="box-none" style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, alignItems: "center", justifyContent: "center" }}>
        <Pressable
          testID="chat-contact"
          accessibilityRole="button"
          accessibilityLabel={`${subtitle}, ${t("chat.showSettings")}`}
          accessibilityHint={title}
          onPress={onTogglePanel}
          style={({ pressed }) => ({ alignItems: "center", gap: 2, paddingHorizontal: 10, paddingVertical: 2, borderRadius: 10, opacity: pressed ? 0.6 : 1, maxWidth: "46%" })}
        >
          {avatar ? <Avatar avatar={avatar} size={compact ? 30 : 28} /> : null}
          <View style={{ flexDirection: "row", alignItems: "center", gap: 2, maxWidth: "100%" }}>
            <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: ui(11.5), fontWeight: "500", color: ink }}>
              {subtitle}
              {hostBadge ? <Text style={{ color: palette.meta }}>{` · ${hostBadge}`}</Text> : null}
            </Text>
            <Icon name="ChevronRight" size={11} color={palette.meta} />
          </View>
        </Pressable>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        {onBack && !hostHeader ? <HeaderButton colors={colors} compact={compact} touch={compact} icon="ChevronLeft" label={t("chat.backToBots")} onPress={onBack} /> : null}
      </View>
      <View style={{ flex: 1 }} pointerEvents="none" />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "flex-end" }}>
        {onFind ? <HeaderButton colors={colors} compact={compact} touch={compact} icon="Search" label={t("chat.find")} onPress={onFind} /> : null}
        {onBookmarks && !compact ? <HeaderButton colors={colors} compact={compact} icon="Bookmark" label={t("chat.saved")} onPress={onBookmarks} /> : null}
        <View ref={menuButton} collapsable={false}>
          <HeaderButton colors={colors} compact={compact} touch={compact} icon="Ellipsis" label={t("chat.botActions")} onPress={openMenu} />
        </View>
        {!compact && !panelOpen ? <HeaderButton colors={colors} compact={false} icon="PanelRight" label={t("chat.showSettings")} expanded={panelOpen} onPress={onTogglePanel} /> : null}
      </View>
    </View>
  );
}
