interface Props {
  name: string;
  late?: boolean;
  leftEarly?: boolean;
  className?: string;
}

/**
 * Displays a player's name followed by compact superscript rectangular badges (`Muộn`, `Về sớm`)
 * positioned like an exponent at the top-right and styled strictly with active theme CSS variables.
 */
export function PlayerNameWithBadges({ name, late, leftEarly, className = '' }: Props) {
  return (
    <span className={`inline-flex items-start max-w-full ${className}`}>
      <span className="truncate">{name}</span>
      {late && (
        <sup className="ml-1 -mt-0.5 px-1.5 py-[2px] rounded-[4px] bg-accent-soft border border-accent-border text-accent text-[9px] font-semibold leading-none shrink-0 select-none">
          Muộn
        </sup>
      )}
      {leftEarly && (
        <sup className="ml-1 -mt-0.5 px-1.5 py-[2px] rounded-[4px] bg-status-full-bg border border-subtle text-status-full text-[9px] font-medium leading-none shrink-0 select-none">
          Về sớm
        </sup>
      )}
    </span>
  );
}
