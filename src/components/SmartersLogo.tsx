const APP_LOGO_SRC = '/assets/aistudio/logo-3d-thin-420_12815e56.webp';

export function SmartersLogo({compact = false}: {compact?: boolean}) {
  return (
    <div className="inline-flex items-center select-none whitespace-nowrap shrink-0">
      <img
        src={APP_LOGO_SRC}
        alt="IPTV Smarters Pro"
        draggable={false}
        className={`${
          compact ? 'h-10 sm:h-11' : 'h-12 sm:h-14'
        } w-auto object-contain drop-shadow-[0_2px_10px_rgba(168,85,247,0.35)]`}
      />
    </div>
  );
}
