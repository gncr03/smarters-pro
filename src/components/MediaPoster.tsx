import {Film, Tv} from 'lucide-react';
import {useState} from 'react';

interface MediaPosterProps {
  src?: string;
  alt: string;
  variant?: 'channel' | 'poster';
  className?: string;
}

export function MediaPoster({
  src,
  alt,
  variant = 'poster',
  className = '',
}: MediaPosterProps) {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-slate-800 via-slate-900 to-slate-950 text-slate-400 select-none ${className}`}
      >
        {variant === 'channel' ? (
          <Tv className="w-5 h-5 text-sky-400/80" />
        ) : (
          <div className="flex flex-col items-center gap-2 px-3 text-center">
            <Film className="w-8 h-8 text-slate-500" />
            <span className="text-xs font-medium text-slate-400 line-clamp-2">{alt}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
      loading="lazy"
      decoding="async"
    />
  );
}
