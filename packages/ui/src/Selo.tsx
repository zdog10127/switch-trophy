import { memo, useMemo, useState } from 'react';
import { medal, type MedalProps } from './medal.js';
import { pixelMedal } from './pixel.js';
import { GAME_ICONS } from './game-icons-data.js';
import { useArtStyle, type ArtStyle } from './artStyle';
import { stampSvg } from './stamp';
import { starSvg } from './star';

export type SeloProps = MedalProps & {
  className?: string;
  /**
   * URL of the user's own image for this selo or crown (kept locally, outside git). Replaces the
   * built-in drawing; falls back to it if the image fails to load.
   */
  art?: string | null;
  /** Overrides the global art style (vector or pixel art). */
  artStyle?: ArtStyle;
  /** "Selo postal" only: the postmark means "earned"; false hides it (e.g. an album cover whose crown is not won). */
  postmark?: boolean;
};

/**
 * React wrapper around the original medal renderer. The SVG markup comes from our own
 * medal() function (no user input), so injecting it is safe and keeps the output identical
 * to design/prototype.html.
 */
export const Selo = memo(function Selo({ className, art, artStyle, postmark, ...props }: SeloProps) {
  const globalStyle = useArtStyle();
  const style = artStyle ?? globalStyle;
  const [broken, setBroken] = useState<string | null>(null);
  const html = useMemo(
    () =>
      style === 'estrela'
        ? starSvg(props, GAME_ICONS)
        : style === 'postal'
        ? stampSvg(props, GAME_ICONS, { postmark })
        : style === 'pixel'
          ? pixelMedal(props)
          : medal(style === 'icones' ? { ...props, icons: GAME_ICONS } : props),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [style, props.tier, props.glyph, props.theme, props.state, props.size, props.emblem, postmark],
  );

  if (art && broken !== art) {
    const size = Number(props.size ?? 128) || 128;
    const locked = (props.state ?? 'obtido') !== 'obtido';
    return (
      <span
        className={className}
        role="img"
        aria-label={`${props.tier === 'coroa' ? 'Coroa' : 'Selo'} (arte própria)${locked ? ', bloqueado' : ''}`}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          width: size,
          height: size,
          lineHeight: 0,
          flexShrink: 0,
        }}
      >
        <img
          src={art}
          alt=""
          draggable={false}
          onError={() => setBroken(art)}
          style={{
            maxWidth: '92%',
            maxHeight: '92%',
            objectFit: 'contain',
            // Sticker look like the built-in selos: light outline + offset shadow.
            filter: locked
              ? 'grayscale(1) opacity(.38) contrast(.9)'
              : `drop-shadow(0 0 ${Math.max(1, size / 60)}px #fff) drop-shadow(${size / 40}px ${size / 24}px 0 rgba(0,0,0,.35))`,
          }}
        />
      </span>
    );
  }

  return (
    <span
      className={className}
      style={{ display: 'block', lineHeight: 0 }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
});
