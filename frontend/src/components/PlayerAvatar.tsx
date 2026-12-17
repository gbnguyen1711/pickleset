/**
 * Deterministic circular initials avatar for players.
 * Extracts Vietnamese-friendly initials (middle + given name) and hashes the player's
 * name into a stable translucent color palette that reads cleanly on both light and dark themes.
 */
interface Props {
  name: string;
}

const AVATAR_TONES = [
  { bg: 'rgba(21, 128, 61, 0.14)', border: 'rgba(21, 128, 61, 0.28)', text: '#22A055' },
  { bg: 'rgba(37, 99, 235, 0.14)', border: 'rgba(37, 99, 235, 0.28)', text: '#4F8DF7' },
  { bg: 'rgba(212, 93, 72, 0.14)', border: 'rgba(212, 93, 72, 0.28)', text: '#DF6D58' },
  { bg: 'rgba(180, 105, 14, 0.14)', border: 'rgba(180, 105, 14, 0.28)', text: '#D99126' },
  { bg: 'rgba(124, 58, 237, 0.14)', border: 'rgba(124, 58, 237, 0.28)', text: '#9A6BF5' },
  { bg: 'rgba(13, 148, 136, 0.14)', border: 'rgba(13, 148, 136, 0.28)', text: '#2BB5A8' },
  { bg: 'rgba(190, 24, 93, 0.14)', border: 'rgba(190, 24, 93, 0.28)', text: '#DE5B8E' },
  { bg: 'rgba(71, 85, 105, 0.16)', border: 'rgba(100, 116, 139, 0.30)', text: '#8796AB' },
] as const;

/**
 * Extracts 1–2 uppercase initials tailored for Vietnamese names.
 * Uses the last two words (middle + given name) instead of the first word because
 * Vietnamese family names (Nguyễn, Trần, Lê...) are heavily shared across a club roster.
 */
export function getVietnameseInitials(fullName: string): string {
  const parts = fullName
    .trim()
    .split(/\s+/)
    // Strip leading punctuation/emoji before picking the first Unicode grapheme.
    .map((p) => p.replace(/^[^\p{L}\p{N}]+/u, ''))
    .filter(Boolean);

  if (parts.length === 0) return '?';
  if (parts.length === 1) {
    return Array.from(parts[0])[0].toLocaleUpperCase('vi-VN');
  }
  const secondLast = Array.from(parts[parts.length - 2])[0];
  const last = Array.from(parts[parts.length - 1])[0];
  return `${secondLast}${last}`.toLocaleUpperCase('vi-VN');
}

/** Simple 32-bit polynomial string hash for deterministic avatar color assignment. */
function hashName(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function PlayerAvatar({ name }: Props) {
  const initials = getVietnameseInitials(name);
  const tone = AVATAR_TONES[hashName(name.trim().toLowerCase()) % AVATAR_TONES.length];

  return (
    <span
      aria-hidden="true"
      className="w-9 h-9 rounded-full inline-flex items-center justify-center text-xs font-semibold tracking-tight shrink-0 select-none"
      style={{
        backgroundColor: tone.bg,
        border: `1px solid ${tone.border}`,
        color: tone.text,
      }}
    >
      {initials}
    </span>
  );
}
