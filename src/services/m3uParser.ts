import type {
  CategoryItem,
  LiveChannel,
  LoadedCatalog,
  SeriesEpisode,
  SeriesItem,
  VodItem,
} from '../types/iptv';

function extractAttr(line: string, attr: string): string {
  const regex = new RegExp(`${attr}="([^"]*)"`, 'i');
  const match = line.match(regex);
  return match ? match[1].trim() : '';
}

function isAdultCategory(name: string): boolean {
  const lower = name.toLowerCase();
  return (
    lower.includes('adult') ||
    lower.includes('xxx') ||
    lower.includes('+18') ||
    lower.includes('18+') ||
    lower.includes('yetişkin')
  );
}

const SERIES_EPISODE_REGEX = /^(.*?)\s*[.\-_\s]+(?:S(\d{1,2})\s*E(\d{1,3})|(\d{1,2})x(\d{1,3}))\b/i;

export function parseM3uPlaylist(rawText: string): LoadedCatalog {
  const lines = rawText.split(/\r?\n/);

  const liveCategoriesMap = new Map<string, CategoryItem>();
  const vodCategoriesMap = new Map<string, CategoryItem>();
  const seriesCategoriesMap = new Map<string, CategoryItem>();

  const liveChannels: LiveChannel[] = [];
  const vodItems: VodItem[] = [];
  const seriesMap = new Map<string, SeriesItem>();

  let currentExtInf: string | null = null;
  let currentGroupOverride = '';
  let liveCounter = 1;
  let itemCounter = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXTINF:')) {
      currentExtInf = line;
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      currentGroupOverride = line.slice(8).trim();
      continue;
    }

    if (line.startsWith('#')) {
      continue;
    }

    // Stream URL line
    if (/^https?:\/\//i.test(line) && currentExtInf) {
      const url = line;
      const commaIdx = currentExtInf.lastIndexOf(',');
      const rawTitle = commaIdx !== -1 ? currentExtInf.slice(commaIdx + 1).trim() : `Channel ${itemCounter}`;
      const tvgName = extractAttr(currentExtInf, 'tvg-name');
      const title = rawTitle || tvgName || `Channel ${itemCounter}`;
      const logo = extractAttr(currentExtInf, 'tvg-logo');
      const tvgId = extractAttr(currentExtInf, 'tvg-id');
      const groupTitle =
        extractAttr(currentExtInf, 'group-title') || currentGroupOverride || 'Genel';
      const catchup = extractAttr(currentExtInf, 'catchup');
      const catchupDays = Number(extractAttr(currentExtInf, 'catchup-days') || '0');

      const lowerUrl = url.toLowerCase();
      const lowerGroup = groupTitle.toLowerCase();
      const isVideoFile = /\.(mp4|mkv|avi|mov|wmv|flv|webm)(\?|$)/i.test(lowerUrl);
      const seriesMatch = title.match(SERIES_EPISODE_REGEX);

      if (seriesMatch || lowerGroup.includes('series') || lowerGroup.includes('dizi')) {
        const showName = seriesMatch ? seriesMatch[1].trim() : title;
        const seasonNum = seriesMatch ? Number(seriesMatch[2] || seriesMatch[4] || 1) : 1;
        const episodeNum = seriesMatch ? Number(seriesMatch[3] || seriesMatch[5] || 1) : 1;
        const catId = `ser_${groupTitle.toLowerCase()}`;

        if (!seriesCategoriesMap.has(catId)) {
          seriesCategoriesMap.set(catId, {
            categoryId: catId,
            categoryName: groupTitle,
            isAdult: isAdultCategory(groupTitle),
          });
        }

        let seriesEntry = seriesMap.get(showName.toLowerCase());
        if (!seriesEntry) {
          seriesEntry = {
            id: `series_${itemCounter}`,
            name: showName,
            poster: logo || undefined,
            categoryId: catId,
            categoryName: groupTitle,
            seasons: {},
          };
          seriesMap.set(showName.toLowerCase(), seriesEntry);
        }

        const seasonKey = String(seasonNum);
        if (!seriesEntry.seasons) seriesEntry.seasons = {};
        if (!seriesEntry.seasons[seasonKey]) seriesEntry.seasons[seasonKey] = [];

        const episode: SeriesEpisode = {
          id: `ep_${itemCounter}`,
          episodeNum,
          seasonNum,
          title,
          streamUrl: url,
          stillUrl: logo || undefined,
        };
        seriesEntry.seasons[seasonKey].push(episode);
      } else if (isVideoFile || lowerGroup.includes('movie') || lowerGroup.includes('vod') || lowerGroup.includes('film') || lowerUrl.includes('/movie/')) {
        const catId = `vod_${groupTitle.toLowerCase()}`;
        if (!vodCategoriesMap.has(catId)) {
          vodCategoriesMap.set(catId, {
            categoryId: catId,
            categoryName: groupTitle,
            isAdult: isAdultCategory(groupTitle),
          });
        }

        const yearMatch = title.match(/\((\d{4})\)/);
        vodItems.push({
          id: `vod_${itemCounter}`,
          name: title,
          streamUrl: url,
          poster: logo || undefined,
          categoryId: catId,
          categoryName: groupTitle,
          year: yearMatch ? yearMatch[1] : undefined,
        });
      } else {
        const catId = `live_${groupTitle.toLowerCase()}`;
        if (!liveCategoriesMap.has(catId)) {
          liveCategoriesMap.set(catId, {
            categoryId: catId,
            categoryName: groupTitle,
            isAdult: isAdultCategory(groupTitle),
          });
        }

        liveChannels.push({
          id: `live_${itemCounter}`,
          num: liveCounter++,
          name: title,
          streamUrl: url,
          logo: logo || undefined,
          categoryId: catId,
          categoryName: groupTitle,
          epgChannelId: tvgId || undefined,
          tvArchive: Boolean(catchup) || catchupDays > 0,
          tvArchiveDuration: catchupDays || undefined,
        });
      }

      itemCounter++;
      currentExtInf = null;
      currentGroupOverride = '';
    }
  }

  return {
    liveCategories: Array.from(liveCategoriesMap.values()),
    liveChannels,
    vodCategories: Array.from(vodCategoriesMap.values()),
    vodItems,
    seriesCategories: Array.from(seriesCategoriesMap.values()),
    seriesItems: Array.from(seriesMap.values()),
    epgByChannel: {},
  };
}
