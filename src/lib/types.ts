export type PlaylistSourceType = "m3u_url" | "m3u_text" | "xtream";

export type ContentKind = "live" | "movie" | "series";

export interface Channel {
  id: string;
  name: string;
  url: string;
  backupUrls?: string[];
  logo?: string;
  group: string;
  tvgId?: string;
  channelNumber?: string;
  catchup?: string;
  catchupDays?: string;
  userAgent?: string;
  referer?: string;
  kind: ContentKind;
}

export interface PlaylistConfig {
  id: string;
  name: string;
  sourceType: PlaylistSourceType;
  m3uUrl?: string;
  m3uText?: string;
  xtreamHost?: string;
  xtreamUser?: string;
  xtreamPass?: string;
  epgUrl?: string;
  saveOnline?: boolean;
  detectEpg?: boolean;
  updatedAt: string;
}

export interface DeviceRecord {
  deviceId: string;
  macAddress: string;
  pairingCode: string;
  pinHash?: string;
  playlists: PlaylistConfig[];
  favorites: string[];
  createdAt: string;
  updatedAt: string;
}

export interface ParsedPlaylistResponse {
  channels: Channel[];
  groups: string[];
  detectedEpgUrl?: string;
  format: "m3u" | "m3u_plus";
  stats: {
    total: number;
    live: number;
    movies: number;
    series: number;
  };
}
