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

function getRedisConfig(): { url: string; token: string } | null {
  const env = process.env;
  let url =
    env["UPSTASH_REDIS_REST_URL"] ||
    env["KV_REST_API_URL"] ||
    env["REDIS_REST_URL"];
  let token =
    env["UPSTASH_REDIS_REST_TOKEN"] ||
    env["KV_REST_API_TOKEN"] ||
    env["REDIS_REST_TOKEN"];

  if (!url || !token) {
    for (const key of Object.keys(env)) {
      if (!url && /REST_API_URL$|REDIS_REST_URL$/i.test(key) && env[key]) {
        url = env[key];
      }
      if (!token && /REST_API_TOKEN$|REDIS_REST_TOKEN$/i.test(key) && !/READ_ONLY/i.test(key) && env[key]) {
        token = env[key];
      }
    }
  }
  if (url && token) {
    return { url: url.replace(/\/+$/, ""), token };
  }
  return null;
}

async function redisGet(key: string): Promise<string | null> {
  const cfg = getRedisConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(`${cfg.url}/get/${encodeURIComponent(key)}`, {
      headers: { Authorization: `Bearer ${cfg.token}` },
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: string | null };
    return typeof data.result === "string" ? data.result : null;
  } catch {
    return null;
  }
}

async function redisCommand<T = unknown>(args: (string | number)[]): Promise<T | null> {
  const cfg = getRedisConfig();
  if (!cfg) return null;
  try {
    const res = await fetch(cfg.url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(args),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { result?: T };
    return data.result ?? null;
  } catch {
    return null;
  }
}

async function redisSet(key: string, value: string): Promise<boolean> {
  const cfg = getRedisConfig();
  if (!cfg) return false;
  try {
    const res = await fetch(`${cfg.url}/set/${encodeURIComponent(key)}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        "Content-Type": "text/plain; charset=utf-8",
      },
      body: value,
      cache: "no-store",
    });
    return res.ok;
  } catch {
    return false;
  }
}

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

export function isValidMacInput(input: string): boolean {
  return isMacLike(input.trim());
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

function ensureLoadedLocal(): void {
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

function persistLocal(): void {
  try {
    const filePath = getDataFilePath();
    fs.writeFileSync(filePath, JSON.stringify(Array.from(devices.values()), null, 2));
    lastLoadedMtime = fs.statSync(filePath).mtimeMs;
  } catch {
    // Serverless read-only fallback
  }
}

async function persistDevice(record: DeviceRecord): Promise<boolean> {
  const normMac = normalizeMac(record.macAddress);
  devices.set(record.deviceId, record);
  codeIndex.set(record.pairingCode.toUpperCase(), record.deviceId);
  macIndex.set(normMac, record.deviceId);
  persistLocal();

  if (getRedisConfig()) {
    const serialized = JSON.stringify(record);
    const [okMac, okCode] = await Promise.all([
      redisSet(`smartks:mac:${normMac}`, serialized),
      redisSet(`smartks:code:${record.pairingCode.toUpperCase()}`, normMac),
    ]);
    return okMac && okCode;
  }
  return true;
}

export function isPersistentDbConfigured(): boolean {
  return Boolean(getRedisConfig());
}

export function hashPin(pin: string): string {
  return crypto.createHash("sha256").update(pin.trim()).digest("hex");
}

export async function getDeviceByCodeOrId(lookup: string): Promise<DeviceRecord | undefined> {
  const raw = lookup.trim();
  if (!raw) return undefined;

  const normMac = normalizeMac(raw);
  const upperCode = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");

  // 1. Check persistent Redis store first (consistent across all serverless containers!)
  if (getRedisConfig()) {
    const byMacRaw = await redisGet(`smartks:mac:${normMac}`);
    if (byMacRaw) {
      try {
        return JSON.parse(byMacRaw) as DeviceRecord;
      } catch {
        // fall through
      }
    }
    if (upperCode.length === 6) {
      const mappedMac = await redisGet(`smartks:code:${upperCode}`);
      if (mappedMac) {
        const mappedRaw = await redisGet(`smartks:mac:${mappedMac}`);
        if (mappedRaw) {
          try {
            return JSON.parse(mappedRaw) as DeviceRecord;
          } catch {
            // fall through
          }
        }
      }
    }
  }

  // 2. Fallback to local file / warm memory
  ensureLoadedLocal();
  const byDirectId = devices.get(raw);
  if (byDirectId) return byDirectId;

  const byMacId = macIndex.get(normMac);
  if (byMacId) return devices.get(byMacId);

  const mappedCodeId = codeIndex.get(upperCode);
  if (mappedCodeId) return devices.get(mappedCodeId);

  return undefined;
}

export async function createOrGetDevice(macOrId?: string): Promise<DeviceRecord> {
  const trimmed = macOrId?.trim();
  if (trimmed) {
    const existing = await getDeviceByCodeOrId(trimmed);
    if (existing) return existing;
  }

  ensureLoadedLocal();
  let mac = trimmed && isMacLike(trimmed) ? normalizeMac(trimmed) : generateMacAddress();
  while (macIndex.has(mac) && !(trimmed && isMacLike(trimmed))) {
    mac = generateMacAddress();
  }

  const id = trimmed && isMacLike(trimmed) ? mac : trimmed || mac;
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

  await persistDevice(record);
  return record;
}

export async function savePlaylistForDevice(
  target: string,
  playlist: Omit<PlaylistConfig, "id" | "updatedAt">,
  pin?: string
): Promise<{ ok: true; device: DeviceRecord } | { ok: false; error: string; status: number }> {
  const trimmedTarget = target.trim();
  let device = await getDeviceByCodeOrId(trimmedTarget);
  if (!device) {
    if (!isMacLike(trimmedTarget)) {
      return {
        ok: false,
        error: "Invalid MAC address. Enter all 12 hex characters (e.g. 54:4b:53:xx:xx:xx).",
        status: 400,
      };
    }
    device = await createOrGetDevice(trimmedTarget);
  }

  if (device.pinHash) {
    if (!pin || hashPin(pin) !== device.pinHash) {
      return { ok: false, error: "Invalid or missing PIN for this MAC address.", status: 403 };
    }
  } else if (pin && pin.trim().length >= 4) {
    device.pinHash = hashPin(pin);
  }

  const now = new Date().toISOString();
  const newPlaylist: PlaylistConfig = {
    ...playlist,
    id: crypto.randomUUID().slice(0, 8),
    updatedAt: now,
  };

  device.playlists = [newPlaylist, ...device.playlists.filter((p) => p.name !== playlist.name)];
  device.updatedAt = now;
  const saved = await persistDevice(device);
  if (!saved) {
    return {
      ok: false,
      error: "Database rejected playlist (file too large). Please send an M3U URL or Xtream Codes instead of uploading a huge file.",
      status: 413,
    };
  }

  return { ok: true, device };
}

export async function deletePlaylistsForDevice(
  target: string,
  pin?: string
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const device = await getDeviceByCodeOrId(target);
  if (!device) {
    return { ok: false, error: "MAC address / device not found.", status: 404 };
  }
  if (device.pinHash && (!pin || hashPin(pin) !== device.pinHash)) {
    return { ok: false, error: "Invalid PIN.", status: 403 };
  }
  device.playlists = [];
  device.updatedAt = new Date().toISOString();
  await persistDevice(device);
  return { ok: true };
}

export async function listAllDevices(): Promise<DeviceRecord[]> {
  const byMac = new Map<string, DeviceRecord>();

  ensureLoadedLocal();
  for (const rec of devices.values()) {
    byMac.set(normalizeMac(rec.macAddress), rec);
  }

  if (getRedisConfig()) {
    let cursor = "0";
    const keys: string[] = [];
    for (let page = 0; page < 15; page++) {
      const scanRes = await redisCommand<[string, string[]]>(["SCAN", cursor, "MATCH", "smartks:mac:*", "COUNT", "200"]);
      if (!Array.isArray(scanRes) || scanRes.length < 2) break;
      cursor = String(scanRes[0]);
      if (Array.isArray(scanRes[1])) {
        keys.push(...scanRes[1]);
      }
      if (cursor === "0" || keys.length >= 2000) break;
    }

    const uniqueKeys = Array.from(new Set(keys));
    for (let i = 0; i < uniqueKeys.length; i += 100) {
      const chunk = uniqueKeys.slice(i, i + 100);
      const rawList = await redisCommand<(string | null)[]>(["MGET", ...chunk]);
      if (!Array.isArray(rawList)) continue;
      for (const item of rawList) {
        if (typeof item !== "string" || !item) continue;
        try {
          const parsed = JSON.parse(item) as DeviceRecord;
          if (parsed?.macAddress) {
            byMac.set(normalizeMac(parsed.macAddress), parsed);
          }
        } catch {
          // skip corrupt entry
        }
      }
    }
  }

  return Array.from(byMac.values()).sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
  );
}

export async function adminUpsertDevicePlaylist(
  target: string,
  playlist: Omit<PlaylistConfig, "id" | "updatedAt">,
  pinAction?: { mode: "keep" | "clear" | "set"; pin?: string }
): Promise<{ ok: true; device: DeviceRecord } | { ok: false; error: string; status: number }> {
  const trimmedTarget = target.trim();
  let device = await getDeviceByCodeOrId(trimmedTarget);
  if (!device) {
    if (!isMacLike(trimmedTarget)) {
      return {
        ok: false,
        error: "Invalid MAC address. Enter all 12 hex characters (e.g. 54:4b:53:xx:xx:xx).",
        status: 400,
      };
    }
    device = await createOrGetDevice(trimmedTarget);
  }

  if (pinAction?.mode === "clear") {
    delete device.pinHash;
  } else if (pinAction?.mode === "set" && pinAction.pin && pinAction.pin.trim().length >= 4) {
    device.pinHash = hashPin(pinAction.pin);
  }

  const now = new Date().toISOString();
  const newPlaylist: PlaylistConfig = {
    ...playlist,
    id: crypto.randomUUID().slice(0, 8),
    updatedAt: now,
  };
  device.playlists = [newPlaylist, ...device.playlists.filter((p) => p.name !== playlist.name)];
  device.updatedAt = now;

  const saved = await persistDevice(device);
  if (!saved) {
    return {
      ok: false,
      error: "Database rejected playlist (payload too large).",
      status: 413,
    };
  }
  return { ok: true, device };
}

export async function adminClearPin(macOrCode: string): Promise<DeviceRecord | null> {
  const device = await getDeviceByCodeOrId(macOrCode);
  if (!device) return null;
  delete device.pinHash;
  device.updatedAt = new Date().toISOString();
  await persistDevice(device);
  return device;
}

export async function adminClearPlaylists(macOrCode: string): Promise<DeviceRecord | null> {
  const device = await getDeviceByCodeOrId(macOrCode);
  if (!device) return null;
  device.playlists = [];
  device.updatedAt = new Date().toISOString();
  await persistDevice(device);
  return device;
}

export async function adminDeleteDevice(macOrCode: string): Promise<boolean> {
  const device = await getDeviceByCodeOrId(macOrCode);
  if (!device) return false;
  const normMac = normalizeMac(device.macAddress);
  devices.delete(device.deviceId);
  macIndex.delete(normMac);
  codeIndex.delete(device.pairingCode.toUpperCase());
  persistLocal();

  if (getRedisConfig()) {
    await redisCommand(["DEL", `smartks:mac:${normMac}`, `smartks:code:${device.pairingCode.toUpperCase()}`]);
  }
  return true;
}
