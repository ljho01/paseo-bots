import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join } from "node:path";

// Media a bot's reply refers to by path. Images are read only when the path names an
// image file; visualizations only from the agent's own folder, as the visualize plugin does.

const IMAGE_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".svg": "image/svg+xml",
};
const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_VISUAL_BYTES = 1_000_000;

async function readRegular(path: string, limit: number): Promise<Buffer> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > limit) throw new Error("This file can't be shown in the chat.");
    return await file.readFile();
  } finally {
    await file.close();
  }
}

export async function readChatImage(path: string): Promise<{ data: string; mimeType: string }> {
  const mimeType = IMAGE_TYPES[extname(path).toLowerCase()];
  if (!isAbsolute(path) || !mimeType) throw new Error("Only image files can be shown in the chat.");
  const resolved = await realpath(path);
  if (IMAGE_TYPES[extname(resolved).toLowerCase()] !== mimeType) throw new Error("Only image files can be shown in the chat.");
  return { data: (await readRegular(resolved, MAX_IMAGE_BYTES)).toString("base64"), mimeType };
}

export const visualizationFolder = (agentId: string) => join(homedir(), ".paseo", "visualizations", agentId);

/** The agent's own folder under a Paseo home: ~/.paseo/visualizations/<agentId>/, or the daemon's PASEO_HOME. */
function inVisualizationFolder(agentId: string, path: string): boolean {
  const folder = dirname(path);
  const roots = [visualizationFolder(agentId), ...(process.env.PASEO_HOME ? [join(process.env.PASEO_HOME, "visualizations", agentId)] : [])];
  return roots.includes(folder) || /\/\.paseo\/visualizations\/[A-Za-z0-9_-]+$/.test(folder) && basename(folder) === agentId;
}

export async function readChatVisual(agentId: string, path: string): Promise<{ html: string }> {
  if (!isAbsolute(path) || !inVisualizationFolder(agentId, path) || !path.endsWith(".html") || (await realpath(path)) !== path) throw new Error("Use an HTML file in this chat's visualization folder.");
  const html = (await readRegular(path, MAX_VISUAL_BYTES)).toString("utf8");
  if (!html.trim()) throw new Error("The visualization is empty.");
  return { html };
}
