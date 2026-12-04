const APP_LOGO_SRC = '/assets/gncrtv-logo.png?v=2';

export function SmartersLogo({compact = false}: {compact?: boolean}) {
  return (
    <div className="inline-flex items-center select-none whitespace-nowrap shrink-0">
      <img
        src={APP_LOGO_SRC}
        alt="GncrTv"
        draggable={false}
        className={`${
          compact ? 'h-10 sm:h-11' : 'h-12 sm:h-14'
        } w-auto object-contain drop-shadow-[0_2px_10px_rgba(212,180,124,0.22)]`}
      />
    </div>
  );
}
