import { memo } from 'react';

/** The Constellate mark as SVG markup (also written to each app's favicon.svg). Our own drawing. */
export const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
<defs><radialGradient id="lg-glow" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fff6d6"/><stop offset="1" stop-color="#ffd36e" stop-opacity="0"/></radialGradient>
<radialGradient id="lg-sky" cx=".35" cy=".3" r=".8"><stop offset="0" stop-color="#26307a"/><stop offset="1" stop-color="#0b1026"/></radialGradient></defs>
<circle cx="50" cy="50" r="47" fill="url(#lg-sky)" stroke="#3b4580" stroke-width="2"/>
<path d="M27 67 L39 40 L61 33 L73 57 L56 71" fill="none" stroke="#8fa2ff" stroke-width="2.4" stroke-opacity=".75" stroke-linejoin="round"/>
<g fill="#cfd8ff"><circle cx="27" cy="67" r="3.2"/><circle cx="39" cy="40" r="3.6"/><circle cx="73" cy="57" r="3.2"/><circle cx="56" cy="71" r="2.8"/></g>
<circle cx="61" cy="33" r="14" fill="url(#lg-glow)"/>
<path d="M61 20 L64.2 29.8 L74 33 L64.2 36.2 L61 46 L57.8 36.2 L48 33 L57.8 29.8Z" fill="#fff6d6"/>
</svg>`;

/** The app's logo. Decorative by default; pass a label when it stands alone. */
export const Logo = memo(function Logo({ size = 36, label }: { size?: number; label?: string }) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      style={{ display: 'inline-block', width: size, height: size, lineHeight: 0, flexShrink: 0 }}
      dangerouslySetInnerHTML={{ __html: LOGO_SVG.replace('<svg ', `<svg width="${size}" height="${size}" `) }}
    />
  );
});
