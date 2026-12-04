import {CalendarClock, Play, Search} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {MediaPoster} from './MediaPoster';
import {TvSafeInput} from './TvSafeInput';

export function EpgScreen() {
  const {catalog, loadShortEpgForChannel, openPlayer, t} = useSmarters();
  const [searchQuery, setSearchQuery] = useState('');

  const channels = useMemo(() => {
    const base = catalog.liveChannels.slice(0, 60);
    if (!searchQuery.trim()) return base;
    const q = searchQuery.toLowerCase();
    return catalog.liveChannels.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 60);
  }, [catalog.liveChannels, searchQuery]);

  // Preload EPG for first 10 visible Xtream channels
  useEffect(() => {
    channels.slice(0, 10).forEach((ch) => {
      void loadShortEpgForChannel(ch);
    });
  }, [channels, loadShortEpgForChannel]);

  const nowMs = Date.now();
  const windowStart = Math.floor(nowMs / 3600000) * 3600000 - 3600000;
  const slots = Array.from({length: 6}, (_, idx) => windowStart + idx * 3600000);

  const formatHour = (ms: number) =>
    new Date(ms).toLocaleTimeString('tr-TR', {hour: '2-digit', minute: '2-digit'});

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col bg-black overflow-hidden">
      <div className="px-6 py-4 border-b border-white/10 bg-black flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <CalendarClock className="w-5 h-5 text-[#D4B47C]" />
          <h1 className="font-display text-lg font-bold text-white">{t('epgGuide')}</h1>
        </div>
        <div className="relative w-full sm:w-72">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <TvSafeInput
            type="text"
            activeInputMode="search"
            blurOnEnter
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0D0D0D] border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D4B47C]"
          />
        </div>
      </div>

      <div className="flex-1 overflow-auto bg-black">
        <div className="min-w-[960px]">
          {/* Time Header */}
          <div className="sticky top-0 z-10 grid grid-cols-12 bg-[#0A0A0A] border-b border-white/10 text-xs font-mono tabular-nums text-slate-300">
            <div className="col-span-3 px-4 py-3 border-r border-slate-800 font-sans font-semibold text-slate-400">
              Kanal
            </div>
            <div className="col-span-9 grid grid-cols-6">
              {slots.map((slot) => {
                const isCurrent = nowMs >= slot && nowMs < slot + 3600000;
                return (
                  <div
                    key={slot}
                    className={`px-3 py-3 border-r border-slate-800/70 ${
                      isCurrent ? 'text-[#E5CDA0] font-semibold bg-[#1B4957]/35' : ''
                    }`}
                  >
                    {formatHour(slot)}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Channel Rows */}
          <div className="divide-y divide-slate-800/70">
            {channels.map((ch) => {
              const programs =
                catalog.epgByChannel[ch.id] ||
                catalog.epgByChannel[ch.epgChannelId || ''] ||
                [];

              return (
                <div
                  key={ch.id}
                  className="grid grid-cols-12 hover:bg-slate-900/40 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() =>
                      openPlayer({
                        kind: 'live',
                        id: ch.id,
                        title: ch.name,
                        subtitle: ch.categoryName,
                        streamUrl: ch.streamUrl,
                        poster: ch.logo,
                        channelList: catalog.liveChannels,
                      })
                    }
                    className="col-span-3 flex items-center gap-3 px-4 py-3 border-r border-slate-800 text-left hover:bg-slate-800/50 cursor-pointer"
                  >
                    <span className="w-7 text-xs font-mono tabular-nums text-slate-500">
                      {ch.num}
                    </span>
                    <div className="w-9 h-7 rounded bg-slate-900 border border-slate-800 overflow-hidden shrink-0">
                      <MediaPoster
                        src={ch.logo}
                        alt={ch.name}
                        variant="channel"
                        className="w-full h-full object-contain"
                      />
                    </div>
                    <span className="text-xs font-semibold text-slate-100 truncate flex-1">
                      {ch.name}
                    </span>
                    <Play className="w-3.5 h-3.5 text-[#D4B47C] shrink-0" />
                  </button>

                  <div className="col-span-9 grid grid-cols-6">
                    {slots.map((slot) => {
                      const prog = programs.find(
                        (p) => p.start < slot + 3600000 && p.end > slot
                      );
                      const isLiveSlot =
                        prog && nowMs >= prog.start && nowMs <= prog.end;

                      return (
                        <div
                          key={slot}
                          className={`px-3 py-3 border-r border-slate-800/50 text-xs flex flex-col justify-center ${
                            isLiveSlot ? 'bg-[#1B4957]/30' : ''
                          }`}
                        >
                          {prog ? (
                            <>
                              <span
                                className={`font-medium truncate ${
                                  isLiveSlot ? 'text-[#E5CDA0]' : 'text-slate-200'
                                }`}
                              >
                                {prog.title}
                              </span>
                              <span className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                                {formatHour(prog.start)}
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-600">—</span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
