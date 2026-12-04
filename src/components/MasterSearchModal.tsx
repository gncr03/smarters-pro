import {Film, Layers, Play, Search, Tv, X} from 'lucide-react';
import {useMemo, useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {useTvBackHandler} from '../hooks/useTvRemoteNavigation';
import {MediaPoster} from './MediaPoster';
import {TvSafeInput} from './TvSafeInput';

export function MasterSearchModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const {catalog, openPlayer, setScreen} = useSmarters();
  const [query, setQuery] = useState('');

  useTvBackHandler(() => {
    onClose();
    return true;
  }, open);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      return {
        live: catalog.liveChannels.slice(0, 6),
        vod: catalog.vodItems.slice(0, 6),
        series: catalog.seriesItems.slice(0, 4),
      };
    }
    return {
      live: catalog.liveChannels
        .filter((c) => c.name.toLowerCase().includes(q) || c.categoryName.toLowerCase().includes(q))
        .slice(0, 12),
      vod: catalog.vodItems
        .filter((m) => m.name.toLowerCase().includes(q) || m.categoryName.toLowerCase().includes(q))
        .slice(0, 12),
      series: catalog.seriesItems
        .filter((s) => s.name.toLowerCase().includes(q) || s.categoryName.toLowerCase().includes(q))
        .slice(0, 8),
    };
  }, [query, catalog]);

  if (!open) return null;

  const totalCount = results.live.length + results.vod.length + results.series.length;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-start justify-center p-4 sm:p-8 pt-10 sm:pt-16"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl rounded-2xl bg-[#0A0A0A] border border-white/15 shadow-2xl overflow-hidden flex flex-col max-h-[82vh]"
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-3 px-5 py-4 border-b border-white/10 bg-black">
          <Search className="w-5 h-5 text-[#D4B47C] shrink-0" />
          <TvSafeInput
            type="text"
            activeInputMode="search"
            blurOnEnter
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ana Arama: Canlı TV kanalı, film veya dizi adı yazın..."
            className="flex-1 bg-transparent text-base text-white placeholder-slate-400 focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="text-xs text-slate-400 hover:text-white px-2 py-1 cursor-pointer"
            >
              Temizle
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Kapat"
            className="p-2 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {totalCount === 0 ? (
            <div className="py-12 text-center text-sm text-slate-400">
              “{query}” için eşleşen kanal, film veya dizi bulunamadı.
            </div>
          ) : (
            <>
              {/* Live TV Matches */}
              {results.live.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#6FA9B8]">
                    <Tv className="w-4 h-4" />
                    <span>CANLI TV ({results.live.length})</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
                    {results.live.map((ch) => (
                      <button
                        key={ch.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          openPlayer({
                            kind: 'live',
                            id: ch.id,
                            title: ch.name,
                            subtitle: ch.categoryName,
                            streamUrl: ch.streamUrl,
                            poster: ch.logo,
                            channelList: catalog.liveChannels,
                          });
                        }}
                        className="group flex items-center gap-3 p-2.5 rounded-xl bg-slate-900/90 hover:bg-[#1B4957]/40 border border-slate-800 hover:border-[#5C9BA9]/60 text-left transition-colors cursor-pointer"
                      >
                        <div className="w-11 h-11 rounded-xl bg-white p-1 shrink-0 overflow-hidden flex items-center justify-center">
                          <MediaPoster
                            src={ch.logo}
                            alt={ch.name}
                            variant="channel"
                            className="w-full h-full object-contain"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-white truncate">
                            {ch.name}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">
                            {ch.categoryName}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* VOD Matches */}
              {results.vod.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#D4B47C]">
                    <Film className="w-4 h-4" />
                    <span>SEÇ İZLE — FİLMLER ({results.vod.length})</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
                    {results.vod.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          openPlayer({
                            kind: 'vod',
                            id: m.id,
                            title: m.name,
                            subtitle: m.categoryName,
                            streamUrl: m.streamUrl,
                            poster: m.poster,
                          });
                        }}
                        className="group relative aspect-[2/3] rounded-lg overflow-hidden bg-slate-950 border border-slate-800 hover:border-[#D4B47C] text-left cursor-pointer"
                      >
                        <MediaPoster
                          src={m.poster}
                          alt={m.name}
                          variant="poster"
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                        />
                        {m.rating && (
                          <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-[#163640]/95 border border-[#D4B47C]/50 text-[11px] font-bold font-mono tabular-nums text-[#F4E6C8] shadow">
                            {m.rating}
                          </span>
                        )}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black via-black/75 to-transparent p-2 pt-6">
                          <div className="text-xs font-semibold text-white line-clamp-2 text-center">
                            {m.name}
                          </div>
                        </div>
                        <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <span className="w-9 h-9 rounded-full bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/50 text-[#FAF6EE] flex items-center justify-center">
                            <Play className="w-4 h-4 fill-current ml-0.5" />
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}

              {/* Series Matches */}
              {results.series.length > 0 && (
                <section className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#8EB3C7]">
                    <Layers className="w-4 h-4" />
                    <span>SERİLER ({results.series.length})</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    {results.series.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          onClose();
                          setScreen('series');
                        }}
                        className="group flex items-center gap-3 p-2.5 rounded-xl bg-slate-900/90 hover:bg-[#1E3344]/50 border border-slate-800 hover:border-[#D4B47C]/55 text-left transition-colors cursor-pointer"
                      >
                        <div className="w-10 h-14 rounded overflow-hidden bg-slate-950 shrink-0">
                          <MediaPoster
                            src={s.poster}
                            alt={s.name}
                            variant="poster"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-white truncate">
                            {s.name}
                          </div>
                          <div className="text-[11px] text-slate-400 truncate mt-0.5">
                            {s.categoryName}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
