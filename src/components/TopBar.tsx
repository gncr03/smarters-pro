import {ArrowLeft, Download, Settings, Users} from 'lucide-react';
import {useEffect, useState} from 'react';
import {useSmarters} from '../context/SmartersContext';
import type {AppScreen} from '../types/iptv';
import {triggerOtaUpdateModal} from './OtaUpdateModal';
import {SmartersLogo} from './SmartersLogo';

export function TopBar() {
  const {screen, setScreen, activeProfile, logoutToProfiles, settings, t} = useSmarters();
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const locale = settings.language === 'tr' ? 'tr-TR' : 'en-US';
  const timeStr = now.toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });
  const dateStr = now.toLocaleDateString(locale, {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
  });

  const navItems: Array<{id: AppScreen; label: string}> = [
    {id: 'dashboard', label: t('backHome')},
    {id: 'live', label: t('liveTv')},
    {id: 'movies', label: t('movies')},
    {id: 'series', label: t('series')},
    {id: 'epg', label: 'EPG'},
  ];

  return (
    <header className="h-16 px-6 flex items-center justify-between gap-6 border-b border-white/10 bg-black shrink-0 z-20">
      {/* Zone 1: Back + Authentic Logo */}
      <div className="flex items-center gap-3 shrink-0">
        {screen !== 'dashboard' && activeProfile && (
          <button
            type="button"
            onClick={() => setScreen('dashboard')}
            className="tv-focus p-2 rounded-lg bg-slate-800/70 hover:bg-slate-700 text-slate-200 transition-colors cursor-pointer"
            aria-label={t('backHome')}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
        )}
        <button
          type="button"
          onClick={() => activeProfile && setScreen('dashboard')}
          className="text-left cursor-pointer"
        >
          <SmartersLogo compact />
        </button>
      </div>

      {/* Zone 2: Clean Single-Line Nav Links */}
      {activeProfile && (
        <nav className="hidden lg:flex items-center gap-6 text-sm font-medium">
          {navItems.map((item) => {
            const active = screen === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setScreen(item.id)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer border-b-2 ${
                  active
                    ? 'text-[#D4B47C] border-[#D4B47C]'
                    : 'text-slate-400 hover:text-slate-100 border-transparent'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>
      )}

      {/* Zone 3: Clock, Update & Profile Switch */}
      <div className="flex items-center gap-3 shrink-0">
        <div className="hidden sm:flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
          <span className="text-slate-200 font-medium text-sm">{timeStr}</span>
          <span aria-hidden="true">·</span>
          <span>{dateStr}</span>
        </div>

        <button
          type="button"
          onClick={triggerOtaUpdateModal}
          aria-label="Güncelle"
          title="Uygulamayı Güncelle"
          className="tv-focus inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] hover:brightness-110 border border-[#D4B47C]/45 text-[#F6ECDA] text-xs font-semibold shadow-md transition-all whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-[#D4B47C] shrink-0" />
          <span>Güncelle</span>
        </button>

        {activeProfile && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setScreen('settings')}
              aria-label={t('settings')}
              className={`tv-focus p-2 rounded-lg transition-colors cursor-pointer ${
                screen === 'settings'
                  ? 'bg-gradient-to-r from-[#1B4957] via-[#286575] to-[#347888] border border-[#D4B47C]/45 text-white'
                  : 'bg-[#121619] hover:bg-[#1B2226] text-slate-300'
              }`}
            >
              <Settings className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={logoutToProfiles}
              className="tv-focus inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#121619] hover:bg-[#1B2226] border border-white/10 text-xs font-semibold text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Users className="w-3.5 h-3.5 text-[#D4B47C]" />
              <span className="max-w-[120px] truncate">
                {settings.language === 'tr' ? 'Hesaplar' : 'Accounts'}
              </span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}
