import {
  LayoutGrid,
  Maximize2,
  Plus,
  RefreshCw,
  Search,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {useMemo, useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {useTvBackHandler} from '../hooks/useTvRemoteNavigation';
import type {LiveChannel} from '../types/iptv';
import {HlsVideoPlayer} from './HlsVideoPlayer';
import {MediaPoster} from './MediaPoster';
import {TvSafeInput} from './TvSafeInput';

type GridLayout = '1x1' | '2x1' | '2x2';

export function MultiScreenView() {
  const {catalog, openPlayer, t} = useSmarters();
  const [layout, setLayout] = useState<GridLayout>('2x2');
  const [slots, setSlots] = useState<Array<LiveChannel | null>>(() => [
    catalog.liveChannels[0] || null,
    catalog.liveChannels[1] || null,
    null,
    null,
  ]);
  const [audioSlot, setAudioSlot] = useState<number>(0);
  const [pickingSlot, setPickingSlot] = useState<number | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  useTvBackHandler(() => {
    setPickingSlot(null);
    return true;
  }, pickingSlot !== null);

  const slotCount = layout === '1x1' ? 1 : layout === '2x1' ? 2 : 4;

  const filteredChannels = useMemo(() => {
    if (!searchQuery.trim()) return catalog.liveChannels;
    const q = searchQuery.toLowerCase();
    return catalog.liveChannels.filter((c) => c.name.toLowerCase().includes(q));
  }, [catalog.liveChannels, searchQuery]);

  const assignChannel = (channel: LiveChannel) => {
    if (pickingSlot === null) return;
    setSlots((prev) => {
      const next = [...prev];
      next[pickingSlot] = channel;
      return next;
    });
    setAudioSlot(pickingSlot);
    setPickingSlot(null);
    setSearchQuery('');
  };

  const clearSlot = (idx: number) => {
    setSlots((prev) => {
      const next = [...prev];
      next[idx] = null;
      return next;
    });
  };

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col bg-black overflow-hidden">
      {/* Toolbar */}
      <div className="px-6 py-3 border-b border-white/10 bg-black flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <LayoutGrid className="w-5 h-5 text-[#D4B47C]" />
          <h1 className="font-display text-lg font-bold text-white">
            {t('multiScreen')}
          </h1>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0D0D0D] border border-white/10">
          {(['1x1', '2x1', '2x2'] as GridLayout[]).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setLayout(mode)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                layout === mode
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              {mode === '1x1'
                ? t('layout1x1')
                : mode === '2x1'
                  ? t('layout2x1')
                  : t('layout2x2')}
            </button>
          ))}
        </div>
      </div>

      {/* Screen Grid */}
      <div
        className={`flex-1 p-3 gap-3 grid min-h-0 ${
          layout === '1x1'
            ? 'grid-cols-1 grid-rows-1'
            : layout === '2x1'
              ? 'grid-cols-1 md:grid-cols-2 grid-rows-2 md:grid-rows-1'
              : 'grid-cols-1 md:grid-cols-2 grid-rows-4 md:grid-rows-2'
        }`}
      >
        {Array.from({length: slotCount}, (_, idx) => {
          const ch = slots[idx];
          const isAudioActive = audioSlot === idx;

          if (!ch) {
            return (
              <button
                key={idx}
                type="button"
                onClick={() => setPickingSlot(idx)}
                className="rounded-xl border border-dashed border-slate-700 hover:border-[#D4B47C]/70 bg-slate-900/40 hover:bg-slate-900/70 flex flex-col items-center justify-center gap-2 text-slate-400 hover:text-[#E5CDA0] transition-colors cursor-pointer"
              >
                <span className="w-12 h-12 rounded-full bg-slate-800/80 flex items-center justify-center">
                  <Plus className="w-6 h-6" />
                </span>
                <span className="text-sm font-medium">{t('selectChannelSlot')}</span>
              </button>
            );
          }

          return (
            <div
              key={`${idx}_${ch.id}`}
              className={`relative rounded-xl overflow-hidden bg-black border-2 transition-colors flex flex-col ${
                isAudioActive ? 'border-[#D4B47C]' : 'border-slate-800'
              }`}
            >
              <HlsVideoPlayer
                streamUrl={ch.streamUrl}
                title={ch.name}
                isLive={true}
                muted={!isAudioActive}
                compact={true}
                className="w-full h-full flex-1"
              />

              {/* Slot Top Bar */}
              <div className="absolute top-2.5 inset-x-2.5 flex items-center justify-between gap-2 pointer-events-none">
                <div className="pointer-events-auto px-2.5 py-1 rounded-md bg-black/75 backdrop-blur-sm text-xs font-semibold text-white truncate max-w-[60%]">
                  {ch.name}
                </div>

                <div className="pointer-events-auto flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAudioSlot(isAudioActive ? -1 : idx)}
                    className={`p-1.5 rounded-md backdrop-blur-sm cursor-pointer ${
                      isAudioActive
                        ? 'bg-[#286575] text-[#FAF6EE] border border-[#D4B47C]/50'
                        : 'bg-black/75 text-slate-200 hover:bg-slate-800'
                    }`}
                    title={isAudioActive ? t('mute') : t('unmute')}
                  >
                    {isAudioActive ? (
                      <Volume2 className="w-3.5 h-3.5" />
                    ) : (
                      <VolumeX className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => setPickingSlot(idx)}
                    className="p-1.5 rounded-md bg-black/75 hover:bg-slate-800 text-slate-200 cursor-pointer"
                    title={t('changeChannel')}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                  </button>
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
                    className="p-1.5 rounded-md bg-black/75 hover:bg-slate-800 text-slate-200 cursor-pointer"
                    title={t('fullscreen')}
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => clearSlot(idx)}
                    className="p-1.5 rounded-md bg-black/75 hover:bg-rose-600 text-slate-200 cursor-pointer"
                    title={t('close')}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Channel Picker Modal */}
      {pickingSlot !== null && (
        <div
          className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPickingSlot(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-[#0A0A0A] border border-white/15 overflow-hidden flex flex-col max-h-[80vh]"
          >
            <div className="p-4 border-b border-white/10 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-white">
                {t('selectChannelSlot')} #{pickingSlot + 1}
              </h3>
              <button
                type="button"
                onClick={() => setPickingSlot(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-white/10">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <TvSafeInput
                  type="text"
                  activeInputMode="search"
                  blurOnEnter
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t('searchPlaceholder')}
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-black border border-white/15 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#D4B47C]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {filteredChannels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => assignChannel(ch)}
                  className="w-full flex items-center gap-3 p-2.5 rounded-lg hover:bg-slate-800 text-left cursor-pointer"
                >
                  <span className="w-8 text-xs font-mono tabular-nums text-slate-500">
                    {ch.num}
                  </span>
                  <div className="w-9 h-7 rounded bg-slate-950 border border-slate-800 overflow-hidden shrink-0">
                    <MediaPoster
                      src={ch.logo}
                      alt={ch.name}
                      variant="channel"
                      className="w-full h-full object-contain"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-white truncate">
                      {ch.name}
                    </div>
                    <div className="text-xs text-slate-400 truncate">
                      {ch.categoryName}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
