export function SmartersLogo({compact = false}: {compact?: boolean}) {
  return (
    <div className="inline-flex items-center gap-2 select-none whitespace-nowrap shrink-0">
      {/* Classic IPTV TV-outline with antenna icon */}
      <svg
        width={compact ? 42 : 50}
        height={compact ? 30 : 36}
        viewBox="0 0 64 46"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="shrink-0"
        aria-hidden="true"
      >
        <path
          d="M21 3L30 12M41 3L32 12"
          stroke="white"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <circle cx="20.5" cy="3" r="1.8" fill="white" />
        <circle cx="41.5" cy="3" r="1.8" fill="white" />
        <path
          d="M11 13.5C11 12.1 12.1 11 13.5 11H48.5C52.6 11 56 14.4 56 18.5V34.5C56 38.6 52.6 42 48.5 42H35"
          stroke="white"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
        <text
          x="6"
          y="33"
          fill="white"
          fontFamily="Outfit, sans-serif"
          fontSize="19"
          fontWeight="600"
          letterSpacing="0.5"
        >
          IPTV
        </text>
      </svg>

      <div className="flex items-baseline gap-1 font-display leading-none">
        <span
          className={`${
            compact ? 'text-sm' : 'text-lg sm:text-xl'
          } font-extrabold tracking-wide text-white`}
        >
          SMARTERS
        </span>
        <span
          className={`${
            compact ? 'text-[11px]' : 'text-xs sm:text-sm'
          } font-semibold tracking-wider text-slate-200`}
        >
          PRO
        </span>
      </div>
    </div>
  );
}
