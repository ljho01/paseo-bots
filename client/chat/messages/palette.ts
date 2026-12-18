import type { PluginTheme } from "@getpaseo/plugin";
import { nativeTokens } from "../../native";

type Colors = PluginTheme["colors"];

/** Messages' own colours: blue outgoing, grey incoming, on white or black. */
export interface MessagePalette {
  dark: boolean;
  background: string;
  outgoing: string;
  outgoingText: string;
  incoming: string;
  incomingText: string;
  meta: string;
  hairline: string;
  card: string;
  field: string;
  fieldBorder: string;
  dots: string;
}

const LIGHT: MessagePalette = {
  dark: false,
  background: "#FFFFFF",
  outgoing: "#007AFF",
  outgoingText: "#FFFFFF",
  incoming: "#E9E9EB",
  incomingText: "#000000",
  meta: "#8E8E93",
  hairline: "rgba(60, 60, 67, 0.18)",
  card: "#FFFFFF",
  field: "#FFFFFF",
  fieldBorder: "#C7C7CC",
  dots: "#8E8E93",
};

const DARK: MessagePalette = {
  dark: true,
  background: "#000000",
  outgoing: "#0A84FF",
  outgoingText: "#FFFFFF",
  incoming: "#262629",
  incomingText: "#FFFFFF",
  meta: "#8E8E93",
  hairline: "rgba(84, 84, 88, 0.6)",
  card: "#1C1C1E",
  field: "#000000",
  fieldBorder: "#3A3A3C",
  dots: "#8E8E93",
};

export function messagePalette(colors: Colors): MessagePalette {
  return nativeTokens(colors).dark ? DARK : LIGHT;
}

