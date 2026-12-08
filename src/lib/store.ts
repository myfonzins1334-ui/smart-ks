import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { DeviceRecord, PlaylistConfig } from "./types";

const globalForStore = globalThis as unknown as {
  __smartKsDevices?: Map<string, DeviceRecord>;
  __smartKsCodeIndex?: Map<string, string>;
  __smartKsMacIndex?: Map<string, string>;
};

const devices: Map<string, DeviceRecord> =
  globalForStore.__smartKsDevices ?? new Map<string, DeviceRecord>();
const codeIndex: Map<string, string> =
  globalForStore.__smartKsCodeIndex ?? new Map<string, string>();
const macIndex: Map<string, string> =
  globalForStore.__smartKsMacIndex ?? new Map<string, string>();

globalForStore.__smartKsDevices = devices;
globalForStore.__smartKsCodeIndex = codeIndex;
globalForStore.__smartKsMacIndex = macIndex;

function getDataFilePath(): string {
  const localDir = path.join(process.cwd(), ".smartks-data");
  try {
    if (!fs.existsSync(localDir)) {
      fs.mkdirSync(localDir, { recursive: true });
    }
    const testFile = path.join(localDir, ".write-test");
    fs.writeFileSync(testFile, "ok");
    fs.unlinkSync(testFile);
    return path.join(localDir, "devices.json");
  } catch {
    return path.join("/tmp", "smartks-devices.json");
  }
}

export function normalizeMac(input: string): string {
  const hex = input.toLowerCase().replace(/[^a-f0-9]/g, "");
  if (hex.length === 12) {
    return hex.match(/.{1,2}/g)!.join(":");
  }
  return input.trim().toLowerCase();
}

function isMacLike(input: string): boolean {
  return input.replace(/[^a-fA-F0-9]/g, "").length === 12;
}

function generateMacAddress(): string {
  const b1 = crypto.randomInt(0, 256).toString(16).padStart(2, "0");
  const b2 = crypto.randomInt(0, 256).toString(16).padStart(2, "0");
  const b3 = crypto.randomInt(0, 256).toString(16).padStart(2, "0");
  return `54:4b:53:${b1}:${b2}:${b3}`;
}

function generatePairingCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[crypto.randomInt(0, chars.length)];
  }
  return code;
}

let lastLoadedMtime = 0;

function ensureLoaded(): void {
  try {
    const filePath = getDataFilePath();
    if (!fs.existsSync(filePath)) return;
    const stat = fs.statSync(filePath);
    if (stat.mtimeMs <= lastLoadedMtime) return;
    lastLoadedMtime = stat.mtimeMs;

    const raw = fs.readFileSync(filePath, "utf-8");
    const parsed = JSON.parse(raw) as DeviceRecord[];
    for (const rec of parsed) {
      if (!rec.macAddress) {
        rec.macAddress = isMacLike(rec.deviceId)
          ? normalizeMac(rec.deviceId)
          : generateMacAddress();
      }
      devices.set(rec.deviceId, rec);
      codeIndex.set(rec.pairingCode.toUpperCase(), rec.deviceId);
      macIndex.set(normalizeMac(rec.macAddress), rec.deviceId);
    }
  } catch {
    // Ignore read errors on cold start
  }
}

function persistToDisk(): void {
  try {
    const filePath = getDataFilePath();
    fs.writeFileSync(filePath, JSON.stringify(Array.from(devices.values()), null, 2));
    lastLoadedMtime = fs.statSync(filePath).mtimeMs;
  } catch {
    // Serverless read-only fallback
  }
}

export function hashPin(pin: string): string {
  return crypto.createHash("sha256").update(pin.trim()).digest("hex");
}

export function createOrGetDevice(macOrId?: string): DeviceRecord {
  ensureLoaded();
  const trimmed = macOrId?.trim();

  if (trimmed) {
    const existing = getDeviceByCodeOrId(trimmed);
    if (existing) return existing;
  }

  let mac = trimmed && isMacLike(trimmed) ? normalizeMac(trimmed) : generateMacAddress();
  while (macIndex.has(mac) && !(trimmed && isMacLike(trimmed))) {
    mac = generateMacAddress();
  }

  const id = trimmed || mac;
  let code = generatePairingCode();
  while (codeIndex.has(code)) {
    code = generatePairingCode();
  }

  const now = new Date().toISOString();
  const record: DeviceRecord = {
    deviceId: id,
    macAddress: mac,
    pairingCode: code,
    playlists: [],
    favorites: [],
    createdAt: now,
    updatedAt: now,
  };

  devices.set(id, record);
  codeIndex.set(code, id);
  macIndex.set(normalizeMac(mac), id);
  persistToDisk();
  return record;
}

export function getDeviceByCodeOrId(lookup: string): DeviceRecord | undefined {
  ensureLoaded();
  const raw = lookup.trim();
  if (!raw) return undefined;

  const byDirectId = devices.get(raw);
  if (byDirectId) return byDirectId;

  const normMac = normalizeMac(raw);
  const byMacId = macIndex.get(normMac);
  if (byMacId) return devices.get(byMacId);

  const upper = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const mappedCodeId = codeIndex.get(upper);
  if (mappedCodeId) return devices.get(mappedCodeId);

  return undefined;
}

export function savePlaylistForDevice(
  target: string,
  playlist: Omit<PlaylistConfig, "id" | "updatedAt">,
  pin?: string
): { ok: true; device: DeviceRecord } | { ok: false; error: string; status: number } {
  ensureLoaded();
  let device = getDeviceByCodeOrId(target);
  if (!device) {
    device = createOrGetDevice(target);
  }

  if (device.pinHash) {
    if (!pin || hashPin(pin) !== device.pinHash) {
      return { ok: false, error: "Invalid or missing PIN for this MAC address.", status: 403 };
    }
  } else if (pin && pin.trim().length >= 4) {
    device.pinHash = hashPin(pin);
  }

  const newPlaylist: PlaylistConfig = {
    ...playlist,
    id: crypto.randomUUID().slice(0, 8),
    updatedAt: new Date().toISOString(),
  };

  device.playlists = [newPlaylist, ...device.playlists.filter((p) => p.name !== playlist.name)];
  device.updatedAt = new Date().toISOString();
  devices.set(device.deviceId, device);
  persistToDisk();

  return { ok: true, device };
}

export function deletePlaylistsForDevice(
  target: string,
  pin?: string
): { ok: true } | { ok: false; error: string; status: number } {
  ensureLoaded();
  const device = getDeviceByCodeOrId(target);
  if (!device) {
    return { ok: false, error: "MAC address / device not found.", status: 404 };
  }
  if (device.pinHash && (!pin || hashPin(pin) !== device.pinHash)) {
    return { ok: false, error: "Invalid PIN.", status: 403 };
  }
  device.playlists = [];
  device.updatedAt = new Date().toISOString();
  devices.set(device.deviceId, device);
  persistToDisk();
  return { ok: true };
}
