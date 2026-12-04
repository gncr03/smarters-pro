import {History, Play} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import {buildCatchUpStreamUrl} from '../services/xtreamClient';
import type {EpgProgram, LiveChannel} from '../types/iptv';
import {MediaPoster} from './MediaPoster';

export function CatchUpScreen() {
  const {activeProfile, catalog, loadShortEpgForChannel, openPlayer, t} = useSmarters();

  const catchUpChannels = useMemo(
    () => catalog.liveChannels.filter((ch) => ch.tvArchive),
    [catalog.liveChannels]
  );

  const [selectedChannel, setSelectedChannel] = useState<LiveChannel | null>(
    () => catchUpChannels[0] || null
  );
  const [programs, setPrograms] = useState<EpgProgram[]>([]);

  useEffect(() => {
    if (!selectedChannel) return;
    const cached = catalog.epgByChannel[selectedChannel.id];
    if (cached && cached.length > 0) {
      setPrograms(cached);
    } else {
      void loadShortEpgForChannel(selectedChannel).then(setPrograms);
    }
  }, [selectedChannel, catalog.epgByChannel, loadShortEpgForChannel]);

  const formatTime = (ms: number) =>
    new Date(ms).toLocaleTimeString('tr-TR', {hour: '2-digit', minute: '2-digit'});

  const formatDate = (ms: number) =>
    new Date(ms).toLocaleDateString('tr-TR', {day: '2-digit', month: 'short'});

  const playArchive = (ch: LiveChannel, prog: EpgProgram) => {
    const durationMin = Math.max(15, Math.round((prog.end - prog.start) / 60000));
    const url =
      activeProfile?.type === 'xtream'
        ? buildCatchUpStreamUrl(activeProfile, ch.id, prog.start, durationMin)
        : ch.streamUrl;

    openPlayer({
      kind: 'catchup',
      id: `${ch.id}_${prog.id}`,
      title: `${ch.name} — ${prog.title}`,
      subtitle: `${formatDate(prog.start)} · ${formatTime(prog.start)}`,
      streamUrl: url || ch.streamUrl,
      poster: ch.logo,
    });
  };

  if (catchUpChannels.length === 0) {
    return (
      <div className="min-h-[calc(100vh-4rem)] flex flex-col items-center justify-center p-8 text-center gap-4">
        <History className="w-12 h-12 text-[#D4B47C]/80" />
        <h2 className="font-display text-xl font-bold text-white">{t('catchUp')}</h2>
        <p className="text-sm text-slate-400 max-w-md leading-relaxed">
          {t('catchUpEmpty')}
        </p>
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-4rem)] flex flex-col lg:flex-row bg-black overflow-hidden">
      <aside className="w-full lg:w-80 shrink-0 border-b lg:border-b-0 lg:border-r border-white/10 bg-black flex flex-col max-h-60 lg:max-h-full">
        <div className="px-4 py-3 border-b border-white/10 flex items-center gap-2 text-xs font-semibold text-[#D4B47C]">
          <History className="w-4 h-4" />
          <span>{t('catchUp')} ({catchUpChannels.length})</span>
        </div>
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {catchUpChannels.map((ch) => {
            const active = selectedChannel?.id === ch.id;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => setSelectedChannel(ch)}
                className={`w-full flex items-center gap-3 p-2.5 rounded-lg text-left transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1B4957]/40 border border-[#D4B47C]/50 text-white'
                    : 'hover:bg-slate-800/60 text-slate-300'
                }`}
              >
                <div className="w-10 h-8 rounded bg-slate-900 border border-slate-800 overflow-hidden shrink-0">
                  <MediaPoster
                    src={ch.logo}
                    alt={ch.name}
                    variant="channel"
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{ch.name}</div>
                  <div className="text-[11px] text-slate-400">
                    {ch.tvArchiveDuration || 3} gün arşiv
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto p-6">
        {selectedChannel && (
          <div className="max-w-4xl space-y-4">
            <h2 className="font-display text-xl font-bold text-white">
              {selectedChannel.name} — Arşiv Programları
            </h2>

            {programs.length === 0 ? (
              <p className="text-sm text-slate-400">{t('noEpgData')}</p>
            ) : (
              <div className="divide-y divide-slate-800 rounded-xl border border-slate-800 bg-slate-900/60">
                {programs.map((prog) => (
                  <div
                    key={prog.id}
                    className="flex items-center justify-between gap-4 p-4 hover:bg-slate-800/40"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-mono tabular-nums text-[#D4B47C]">
                        {formatDate(prog.start)} · {formatTime(prog.start)} – {formatTime(prog.end)}
                      </div>
                      <div className="text-sm font-semibold text-white mt-0.5 truncate">
                        {prog.title}
                      </div>
                      {prog.description && (
                        <p className="text-xs text-slate-400 mt-1 line-clamp-1">
                          {prog.description}
                        </p>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => playArchive(selectedChannel, prog)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/45 text-white text-xs font-semibold shrink-0 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 text-[#E5CDA0] fill-current" />
                      İzle
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}
