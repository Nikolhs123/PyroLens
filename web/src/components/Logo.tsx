/** The flame, and the round window at its base that makes it a lens. Shared with public/favicon.svg. */
export const FLAME =
  'M17.2 5C17.9 8.6 20.2 10.8 21.9 13.3C23.1 15.1 23.6 17.1 23.6 19.3C23.6 23.6 20.2 27 16 27C11.8 27 8.4 23.6 8.4 19.4' +
  'C8.4 16.5 9.8 14.1 11.6 12.4C11.8 14.4 12.6 15.8 13.9 16.5C13.4 12.2 14.6 8.2 17.2 5Z' +
  'M16 17.2a3.6 3.6 0 1 0 0 7.2a3.6 3.6 0 1 0 0-7.2Z';

/**
 * The PyroLens mark: a burnt-orange tile with a white flame, seen through a round lens at its base. Flat, two
 * colours, the same in both themes, and legible down to a 16 px favicon.
 */
export function LogoMark({ size = 30 }: { size?: number }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect width="32" height="32" rx="7.5" fill="#c2410c" />
      <path fill="#fff" fillRule="evenodd" d={FLAME} />
    </svg>
  );
}

/** "PYROLENS" in capitals, evenly spaced, in the text colour. */
export function Wordmark() {
  return <span className="brand-name">PyroLens</span>;
}
