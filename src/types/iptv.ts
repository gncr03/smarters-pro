export type PlaylistType = 'xtream' | 'm3u_url' | 'm3u_file' | 'open_test';

export type StreamFormat = 'm3u8' | 'ts';

export type AppLanguage = 'tr' | 'en';

export type AppScreen =
  | 'login'
  | 'mac_panel'
  | 'dashboard'
  | 'live'
  | 'movies'
  | 'series'
  | 'epg'
  | 'multiscreen'
  | 'catchup'
  | 'account'
  | 'settings';

export interface XtreamAccountInfo {
  username: string;
  status: string;
  expDate: string | null;
  isTrial: string;
  activeCons: string;
  maxConnections: string;
  createdAt: string | null;
  allowedOutputFormats: string[];
}

export interface PlaylistProfile {
  id: string;
  name: string;
  type: PlaylistType;
  serverUrl?: string;
  username?: string;
  password?: string;
  m3uUrl?: string;
  m3uContent?: string;
  accountInfo?: XtreamAccountInfo;
  lastSyncedAt?: number;
  source?: 'local' | 'mac';
  macId?: string;
  macPlaylistId?: string;
}

export interface CategoryItem {
  categoryId: string;
  categoryName: string;
  isAdult?: boolean;
}

export interface LiveChannel {
  id: string;
  num: number;
  name: string;
  streamUrl: string;
  logo?: string;
  categoryId: string;
  categoryName: string;
  epgChannelId?: string;
  tvArchive?: boolean;
  tvArchiveDuration?: number;
}

export interface VodItem {
  id: string;
  name: string;
  streamUrl: string;
  poster?: string;
  backdrop?: string;
  categoryId: string;
  categoryName: string;
  rating?: string;
  year?: string;
  duration?: string;
  genre?: string;
  plot?: string;
  director?: string;
  cast?: string;
  containerExtension?: string;
}

export interface SeriesEpisode {
  id: string;
  episodeNum: number;
  title: string;
  streamUrl: string;
  duration?: string;
  overview?: string;
  stillUrl?: string;
  seasonNum: number;
}

export interface SeriesItem {
  id: string;
  name: string;
  poster?: string;
  backdrop?: string;
  categoryId: string;
  categoryName: string;
  rating?: string;
  year?: string;
  genre?: string;
  plot?: string;
  cast?: string;
  seasons?: Record<string, SeriesEpisode[]>;
}

export interface EpgProgram {
  id: string;
  channelId: string;
  title: string;
  description: string;
  start: number; // epoch ms
  end: number;   // epoch ms
  hasArchive?: boolean;
}

export interface WatchHistoryItem {
  id: string;
  kind: 'live' | 'vod' | 'series';
  title: string;
  subtitle?: string;
  poster?: string;
  streamUrl: string;
  positionSec?: number;
  durationSec?: number;
  updatedAt: number;
  metaId?: string;
}

export interface AppSettings {
  language: AppLanguage;
  streamFormat: StreamFormat;
  useProxyForStreams: boolean;
  autoPlayLive: boolean;
  defaultAspectRatio: 'fill' | 'contain' | 'cover' | '16:9' | '4:3';
  parentalPin: string;
  parentalEnabled: boolean;
}

export interface LoadedCatalog {
  liveCategories: CategoryItem[];
  liveChannels: LiveChannel[];
  vodCategories: CategoryItem[];
  vodItems: VodItem[];
  seriesCategories: CategoryItem[];
  seriesItems: SeriesItem[];
  epgByChannel: Record<string, EpgProgram[]>;
}

export interface ActivePlayerMedia {
  kind: 'live' | 'vod' | 'series' | 'catchup';
  id: string;
  title: string;
  subtitle?: string;
  streamUrl: string;
  poster?: string;
  initialTimeSec?: number;
  channelList?: LiveChannel[];
}
