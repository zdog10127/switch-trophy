/*
 * Troféus Switch — componente de selo (JavaScript puro, sem dependências)
 *
 * medal({ tier, glyph, theme, state, size }) → string HTML (<div><svg/></div>)
 *   tier : 'comum' | 'rara' | 'lendaria' | 'coroa'
 *   glyph: ver docs/DESIGN.md (ex.: 'portal', 'semente', 'estrela')
 *   theme: 'padrao' | 'campo' | 'ceu' | 'aurora' | 'noite' | 'brinquedo' | 'postal' |
 *          'retro' | 'pista' | 'selva' | 'neon' | 'aconchego'
 *   state: 'obtido' | 'bloqueado' | 'oculto'
 *   size : número em px
 *   emblem: (só coroa) emblema do jogo, ver EMBLEM_NAMES (ex.: 'lua', 'espada')
 *
 * Gerado a partir do protótipo. Porte para React em packages/ui mantendo o resultado.
 * Todos os símbolos e formas são originais do projeto.
 */
(function (root) {
class DCLogic {
  constructor(props) { this.props = props || {}; }
  
}

class MedalComp extends DCLogic {
  renderVals() {
    var alias = { bronze: 'comum', prata: 'rara', ouro: 'lendaria', platina: 'coroa', comum: 'comum', rara: 'rara', lendaria: 'lendaria', coroa: 'coroa' };
    var tier = alias[this.props.tier ?? 'lendaria'] || 'lendaria';
    var glyphKey = this.props.glyph ?? 'estrela';
    var state = this.props.state ?? 'obtido';
    var size = Number(this.props.size ?? 128) || 128;
    var locked = state !== 'obtido';
    var detail = size >= 48;

    var palettes = {
      comum: { base: '#2FB36A', deep: '#17703F', cut: '#FFFFFF', glyph: '#FFFFFF' },
      rara: { base: '#2F6FE6', deep: '#163C8C', cut: '#FFFFFF', glyph: '#FFFFFF' },
      lendaria: { base: '#E23E7A', deep: '#8A1C45', cut: '#FFFFFF', glyph: '#FFFFFF' },
      coroa: { base: '#FFC23A', deep: '#B57A00', cut: '#FFFFFF', glyph: '#7A4A00' },
      locked: { base: '#232932', deep: '#1A1F26', cut: '#5D6672', glyph: '#7F8995' }
    };
    var theme = this.props.theme ?? 'padrao';
    function shade(hex, f) {
      var n = parseInt(hex.slice(1), 16);
      var r = Math.round(((n >> 16) & 255) * f), g2 = Math.round(((n >> 8) & 255) * f), b = Math.round((n & 255) * f);
      return '#' + ((1 << 24) + (r << 16) + (g2 << 8) + b).toString(16).slice(1);
    }
    var THEMES = {
      campo: { c: '#5E8F3A', r: '#2F7FB8', l: '#D9692A', cut: '#FFF6DF', tex: 'stone', velvet: '#2F6B4A', paper: true, lk: '#7A6E58', lg: '#6E624C' },
      ceu: { c: '#2E9C88', r: '#4A6FD0', l: '#D18A1F', cut: '#E6FFF6', tex: 'stone', velvet: '#1D5E57', paper: false, lk: '#4E8A80', lg: '#5FA79B' },
      noite: { c: '#4B4FBF', r: '#2C9C9C', l: '#B04FC9', cut: '#ECE9FF', tex: 'stars', velvet: '#2A2470', paper: false, lk: '#5E5A93', lg: '#7C78B5' },
      brinquedo: { c: '#4FAF72', r: '#3D8FD1', l: '#E8705C', cut: '#FFFFFF', tex: 'none', velvet: '#3D8FD1', paper: true, lk: '#8C8471', lg: '#7A7260' },
      postal: { c: '#1E9E96', r: '#3A6FE0', l: '#E8463F', cut: '#FFFDF5', tex: 'none', velvet: '#1E9E96', paper: true, perf: true, lk: '#8C7A62', lg: '#7A6A52' },
      retro: { c: '#2E9E4B', r: '#2563EB', l: '#E5A800', cut: '#FFFFFF', tex: 'checker', velvet: '#2563EB', paper: false, lk: '#5A63A8', lg: '#7E86C4' },
      pista: { c: '#22A866', r: '#1E7FE0', l: '#F2601A', cut: '#FFFFFF', tex: 'checker', velvet: '#111111', paper: false, lk: '#5C5C5C', lg: '#8A8A8A' },
      selva: { c: '#6E8B2E', r: '#B5652B', l: '#8E3FD1', cut: '#FFF0CF', tex: 'stone', velvet: '#5A3A1E', paper: false, lk: '#6E5A44', lg: '#8C765C' },
      neon: { c: '#139C9C', r: '#2F5BFF', l: '#F0501E', cut: '#8FF7FF', tex: 'grid', velvet: '#0B3B4F', paper: false, glow: true, lk: '#2D5E66', lg: '#4A8C96' },
      aurora: { c: '#3E9A6E', r: '#4D74D6', l: '#7A55D1', cut: '#FFF8EC', tex: 'stars', velvet: '#4D3A8C', paper: true, lk: '#8A7E96', lg: '#776B84' },
      aconchego: { c: '#62B556', r: '#4E9FDB', l: '#E67FAE', cut: '#FFFBEF', tex: 'dots', velvet: '#62B556', paper: true, lk: '#8E9A7E', lg: '#7C886C' }
    };
    var T = THEMES[theme] || null;
    if (T) {
      palettes.comum = { base: T.c, deep: shade(T.c, 0.5), cut: T.cut, glyph: T.cut };
      palettes.rara = { base: T.r, deep: shade(T.r, 0.5), cut: T.cut, glyph: T.cut };
      palettes.lendaria = { base: T.l, deep: shade(T.l, 0.5), cut: T.cut, glyph: T.cut };
      palettes.locked = { base: 'none', deep: '#CDBE98', cut: T.lk, glyph: T.lg };
    }
    var c = locked ? palettes.locked : palettes[tier];

    function poly(fn, n) {
      var d = '';
      for (var i = 0; i < n; i++) {
        var t = i / n * Math.PI * 2;
        var p = fn(t);
        d += (i === 0 ? 'M' : 'L') + p[0].toFixed(2) + ' ' + p[1].toFixed(2);
      }
      return d + 'Z';
    }
    var rot = -10 * Math.PI / 180;
    var shapes = {
      comum: 'M60 14a46 46 0 1 1 0 92a46 46 0 1 1 0-92Z',
      rara: poly(function (t) {
        var ct = Math.cos(t), st = Math.sin(t);
        var x = 45 * Math.sign(ct) * Math.pow(Math.abs(ct), 0.5);
        var y = 45 * Math.sign(st) * Math.pow(Math.abs(st), 0.5);
        return [60 + x * Math.cos(rot) - y * Math.sin(rot), 60 + x * Math.sin(rot) + y * Math.cos(rot)];
      }, 96),
      lendaria: poly(function (t) {
        var r = 44 + 5.5 * Math.cos(10 * t);
        return [60 + r * Math.cos(t - Math.PI / 2), 60 + r * Math.sin(t - Math.PI / 2)];
      }, 160),
      coroa: 'M14 34L25 60L37 26L48 56L60 18L72 56L83 26L95 60L106 34L100 80L98 98Q60 108 22 98L20 80Z'
    };
    var isCrown = tier === 'coroa' && !locked;
    var shape = locked && tier === 'coroa' ? shapes.coroa : shapes[tier];

    var glyphs = {
      trofeu: { fill: 'M7 4h10v4a5 5 0 0 1-10 0z', stroke: 'M7 4h10v4a5 5 0 0 1-10 0z M7 6H4v1a3 3 0 0 0 3 3 M17 6h3v1a3 3 0 0 1-3 3 M12 13v4 M9.5 17h5v3.5h-5z M8 20.5h8' },
      gancho: { fill: 'M12.5 4.5l7.5.8.7 7.5-3.7 1.2-5.7-5.7z', stroke: 'M12.5 4.5l7.5.8.7 7.5-3.7 1.2-5.7-5.7z M16.5 8.5l3-3 M11.5 12.5l-1.6 1.6 M8.4 15.6l-1.6 1.6 M5.3 18.7l-1.8 1.8' },
      espada: { fill: 'M15 3h6v6l-9.5 9.5-6-6z', stroke: 'M15 3h6v6l-9.5 9.5-6-6z M18.5 5.5l-9.5 9.5 M4 14l6 6 M6.5 17.5l-3.5 3.5' },
      medalhao: { fill: 'M12 22a6 6 0 1 0 0-12 6 6 0 0 0 0 12z', stroke: 'M7 2.5l5 7.5 5-7.5 M12 22a6 6 0 1 0 0-12 6 6 0 0 0 0 12z M12 13l1.1 2.2 2.4.4-1.7 1.7.4 2.4-2.2-1.2-2.2 1.2.4-2.4-1.7-1.7 2.4-.4z' },
      aranha: { fill: 'M12 9a4 4 0 1 0 0 8 4 4 0 0 0 0-8z', stroke: 'M12 9a4 4 0 1 0 0 8 4 4 0 0 0 0-8z M12 9V5.5 M8.6 11L4.5 8.5 3.5 5 M15.4 11l4.1-2.5 1-3.5 M8 13H3 M16 13h5 M8.6 15l-4.1 2.5-1 3.5 M15.4 15l4.1 2.5 1 3.5 M10.5 12.5h.01 M13.5 12.5h.01' },
      coracao: { fill: 'M12 20.5s-8-4.8-8-10.8A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.7c0 6-8 10.8-8 10.8z', stroke: 'M12 20.5s-8-4.8-8-10.8A4.5 4.5 0 0 1 12 7a4.5 4.5 0 0 1 8 2.7c0 6-8 10.8-8 10.8z' },
      estrela: { fill: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z', stroke: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z' },
      lua: { fill: 'M19.5 15A8 8 0 1 1 9 4.5a6.5 6.5 0 0 0 10.5 10.5z', stroke: 'M19.5 15A8 8 0 1 1 9 4.5a6.5 6.5 0 0 0 10.5 10.5z M18 3v4 M16 5h4' },
      folha: { fill: 'M4.5 19.5C4.5 10.5 10.5 4.5 19.5 4.5c0 9-6 15-15 15z', stroke: 'M4.5 19.5C4.5 10.5 10.5 4.5 19.5 4.5c0 9-6 15-15 15z M4.5 19.5l10-10 M9 15h4 M9 15v-4 M12 12h3.5 M12 12V8.5' },
      escudo: { fill: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z', stroke: 'M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z M9 12l2 2 4-4' },
      ocarina: { fill: 'M3.5 13c0-3.5 4-6 9-6 4.5 0 8 2 8 5s-3.5 5-8.5 5c-5 0-8.5-1.5-8.5-4z', stroke: 'M3.5 13c0-3.5 4-6 9-6 4.5 0 8 2 8 5s-3.5 5-8.5 5c-5 0-8.5-1.5-8.5-4z M18 9.5l3-3 M8.5 11h.01 M11.5 10.5h.01 M14.5 11h.01 M10 14h.01 M13 14h.01' },
      bomba: { fill: 'M10.5 21a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', stroke: 'M10.5 21a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M14.5 8.5l2-2 M16.5 6.5c1-1.5 2.5-2 3.5-1.5 M20 2.5v1.5 M22 4.5h-1.5 M7.5 12a3.5 3.5 0 0 1 3-2.5' },
      chave: { fill: 'M8 13a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z', stroke: 'M8 13a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z M11.2 11.7L20 20.5 M16 16.5l2-2 M18.5 19l2-2 M8 8.5h.01' },
      bau: { fill: 'M3.5 11h17v8.5h-17z', stroke: 'M3.5 11h17v8.5h-17z M3.5 11V9a4 4 0 0 1 4-4h9a4 4 0 0 1 4 4v2 M10.5 11v3h3v-3 M12 14v1.5' },
      arco: { fill: 'M6 3c7 2 11 7 11 9s-4 7-11 9c3-3 4.5-6 4.5-9S9 6 6 3z', stroke: 'M6 3c7 2 11 7 11 9s-4 7-11 9 M6 3v18 M3 12h17 M17.5 10l2.5 2-2.5 2' },
      bota: { fill: 'M7 3h6v9l6 3.5c1.5.8 2 2 2 3.5H5V9z', stroke: 'M7 3h6v9l6 3.5c1.5.8 2 2 2 3.5H5V9z M5 21h16 M7 7h6 M14 13.5l-1.5 2 M16.5 15l-1.5 2' },
      portal: { fill: 'M5 21V10a7 7 0 0 1 14 0v11h-4v-9a3 3 0 0 0-6 0v9z', stroke: 'M5 21V10a7 7 0 0 1 14 0v11h-4v-9a3 3 0 0 0-6 0v9z M3 21h18 M5 14.5h4 M15 14.5h4 M7.2 6.5l2.3 1.8 M16.8 6.5l-2.3 1.8 M12 3v2.5' },
      semente: { fill: 'M12 21c-3.5 0-6-2.8-6-6.5S9 7.5 12 7.5s6 3.5 6 7S15.5 21 12 21z', stroke: 'M12 21c-3.5 0-6-2.8-6-6.5S9 7.5 12 7.5s6 3.5 6 7S15.5 21 12 21z M12 7.5c0-2.6 1.6-4.3 4.8-4.8 0 3-1.8 4.8-4.8 4.8z M9.5 14.5c.4-1.6 1.5-2.7 3-3.2' },
      panela: { fill: 'M4 11h16v4a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6z', stroke: 'M4 11h16v4a6 6 0 0 1-6 6h-4a6 6 0 0 1-6-6z M2 11h20 M8.5 3c-1 1.5 1 2.5 0 4.5 M12 3c-1 1.5 1 2.5 0 4.5 M15.5 3c-1 1.5 1 2.5 0 4.5' },
      montanha: { fill: 'M2 20l7-12 4 6 3-4 6 10z', stroke: 'M2 20l7-12 4 6 3-4 6 10z M9 8l1.6 2.6-2.4 1.6 2.2 2.2-1.6 2 M7 11.5l-1.2 2' },
      asa: { fill: 'M2 11l10-6 10 6-10 2.5z', stroke: 'M2 11l10-6 10 6-10 2.5z M12 5v8.5 M8 12.5l4 5 4-5 M10 20h4 M12 17.5V20' },
      ferradura: { fill: 'M6 4h3v8a3 3 0 0 0 6 0V4h3v8a6 6 0 0 1-12 0z', stroke: 'M6 4h3v8a3 3 0 0 0 6 0V4h3v8a6 6 0 0 1-12 0z M7.5 7.5h.01 M16.5 7.5h.01 M8.2 13.5h.01 M15.8 13.5h.01' },
      armas: { fill: 'M12 21.5a5 5 0 1 0 0-10 5 5 0 0 0 0 10z', stroke: 'M3.5 3.5l6 6 M3.5 3.5h3.5v3.5 M14.5 14.5l6 6 M20.5 3.5l-6 6 M20.5 3.5H17v3.5 M12 21.5a5 5 0 1 0 0-10 5 5 0 0 0 0 10z M12 14v5 M9.5 16.5h5' },
      torre: { fill: 'M8 21l1.5-12.5h5L16 21z', stroke: 'M8 21l1.5-12.5h5L16 21z M7 8.5h10l-1-3.5H8z M12 2v3 M9.1 13h5.8 M8.6 17h6.8 M5 21h14' },
      pegada: { fill: 'M12 20.5c-3 0-5-1.6-5-3.8 0-2.6 2.2-4.7 5-4.7s5 2.1 5 4.7c0 2.2-2 3.8-5 3.8z', stroke: 'M12 20.5c-3 0-5-1.6-5-3.8 0-2.6 2.2-4.7 5-4.7s5 2.1 5 4.7c0 2.2-2 3.8-5 3.8z M4.6 10a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0z M8.3 6.2a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0z M12.3 6.2a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0z M16 10a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0-3.4 0z' },
      bandeira: { fill: 'M5 3h4.7v5H5z M14.3 3H19v5h-4.7z M9.7 8h4.6v5H9.7z', stroke: 'M5 21V3 M5 3h14v10H5 M5 8h14 M9.7 3v10 M14.3 3v10' },
      volante: { fill: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', stroke: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M3.5 10.5l5.6 1 M20.5 10.5l-5.6 1 M12 15v6' },
      raio: { fill: 'M13 2L4 14h7l-1 8 9-12h-7z', stroke: 'M13 2L4 14h7l-1 8 9-12h-7z' },
      picareta: { fill: 'M4 8c4-4 12-4 16 0-2.5-1-5-1.5-8-1.5S6.5 7 4 8z', stroke: 'M4 8c4-4 12-4 16 0 M12 5.5V21 M4 8l2.5 1 M20 8l-2.5 1' },
      gema: { fill: 'M7 3h10l4 6-9 12L3 9z', stroke: 'M7 3h10l4 6-9 12L3 9z M3 9h18 M9 3l-2 6 5 12 5-12-2-6' },
      bateria: { fill: 'M5 6h12v12H5z', stroke: 'M5 6h12v12H5z M17 10h2v4h-2 M8.5 15V9 M11 15V9 M13.5 15V9' },
      alvo: { fill: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z', stroke: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M12 2v4 M12 18v4 M2 12h4 M18 12h4' },
      casa: { fill: 'M5 11l7-6 7 6v9H5z', stroke: 'M5 11l7-6 7 6v9H5z M3 12.5L12 5l9 7.5 M10 20v-5h4v5' },
      peixe: { fill: 'M3 12c3-4.5 9-5.5 13-2l4-3v10l-4-3c-4 3.5-10 2.5-13-2z', stroke: 'M3 12c3-4.5 9-5.5 13-2l4-3v10l-4-3c-4 3.5-10 2.5-13-2z M8 11.2h.01 M12 9.5c.8 1.6.8 3.4 0 5' },
      borboleta: { fill: 'M12 12C9 5 3 5 4 10c.5 2.5 4 3 8 2z M12 12c3-7 9-7 8-2-.5 2.5-4 3-8 2z M12 12c-3 1-6 3-5 6s4 0 5-6z M12 12c3 1 6 3 5 6s-4 0-5-6z', stroke: 'M12 12C9 5 3 5 4 10c.5 2.5 4 3 8 2z M12 12c3-7 9-7 8-2-.5 2.5-4 3-8 2z M12 12c-3 1-6 3-5 6s4 0 5-6z M12 12c3 1 6 3 5 6s-4 0-5-6z M12 7v12' },
      flor: { fill: 'M9.2 7.5a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0z M13.5 10.6a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0z M11.8 15.6a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0z M6.6 15.6a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0z M4.9 10.6a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0z', stroke: 'M9.2 7.5a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0z M13.5 10.6a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0z M11.8 15.6a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0z M6.6 15.6a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0z M4.9 10.6a2.8 2.8 0 1 0 5.6 0a2.8 2.8 0 1 0 -5.6 0z M12 13.4a1.4 1.4 0 1 0 0-.1z' },
      moeda: { fill: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', stroke: 'M12 20a8 8 0 1 0 0-16 8 8 0 0 0 0 16z M12 7.5c-1.6 0-2.5 2-2.5 4.5s.9 4.5 2.5 4.5 2.5-2 2.5-4.5-.9-4.5-2.5-4.5z' },
      chapeu: { fill: 'M4 15c0-5 3.5-9 8-9s8 4 8 9z', stroke: 'M4 15c0-5 3.5-9 8-9s8 4 8 9z M2 15h20c0 1.5-2 2.5-5 2.5H7c-3 0-5-1-5-2.5z' },
      mapa: { fill: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z', stroke: 'M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2z M9 4v14 M15 6v14 M11 10l2 2 M13 10l-2 2' },
      mala: { fill: 'M3 8h18v12H3z', stroke: 'M3 8h18v12H3z M8 8V5h8v3 M3 13h18 M10 13v2h4v-2' },
      nuvem: { fill: 'M7 18a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 8.5 4.5 4.5 0 0 1 17.5 18z', stroke: 'M7 18a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 8.5 4.5 4.5 0 0 1 17.5 18z' },
      pena: { fill: 'M19 3c-7 1-12 6-13 13l-2 5 5-2c7-1 12-6 13-13z', stroke: 'M19 3c-7 1-12 6-13 13l-2 5 5-2c7-1 12-6 13-13z M6 18L16 8 M9.5 14.5H7 M12.5 11.5V9 M15 9h-2' },
      lira: { fill: 'M8 15h8v4H8z', stroke: 'M7 4c-2 3-2 8 1 11h8c3-3 3-8 1-11 M7 4c1 2 2.5 3 5 3s4-1 5-3 M8 15v4h8v-4 M10.5 8v7 M13.5 8v7' },
      cubo: { fill: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z', stroke: 'M12 3l8 4.5v9L12 21l-8-4.5v-9z M4 7.5l8 4.5 8-4.5 M12 12v9' },
      oculto: { fill: '', stroke: 'M9 9a3 3 0 1 1 4 2.8c-.6.3-1 .9-1 1.6V14 M12 18h.01' }
    };
    var g = state === 'oculto' ? glyphs.oculto : (glyphs[glyphKey] || glyphs.estrela);
    var iconSet = this.props.icons;
    var icon = (iconSet && state !== 'oculto' && iconSet.glyphs && iconSet.glyphs[glyphKey]) ? iconSet.glyphs[glyphKey] : null;
    var iconBox = 58;
    var iconScale = icon ? iconBox / (iconSet.size || 512) : 1;
    var details = {
      portal: 'M7 18.2h2 M7 16.2h2 M15 18.2h2 M15 16.2h2 M9.2 9.6a3.6 3.6 0 0 1 5.6 0 M10.6 21v-2 M13.4 21v-2',
      semente: 'M9 17.6c.8.9 1.9 1.4 3 1.4 M14.6 12.4l.9-.8 M13.6 4.6l1.6-1.1 M15.6 15.5l.8.2',
      panela: 'M7 15h10 M8 18h8 M6 13.2l1.2 1 M18 13.2l-1.2 1',
      montanha: 'M7.8 10.3l1.2-2.1 1.4 2.2-1.3.7z M14.2 15.2l2-1.5 M17.6 17.2l1.6-1 M4.8 18.2l2-2',
      asa: 'M6 10.3l6-3.6 6 3.6 M4.5 11.2l7.5 1.7 M19.5 11.2l-7.5 1.7',
      ferradura: 'M7.4 5v6.8 M16.6 5v6.8 M9.8 16.8c1.4.8 3 .8 4.4 0',
      armas: 'M12 12.6a3.8 3.8 0 0 1 3.8 3.8 M5.5 5.5l1 1 M18.5 5.5l-1 1',
      torre: 'M10.4 8.6l3.2 4.4 M13.6 8.6l-3.2 4.4 M9.9 13l4.2 4 M14.1 13l-4.2 4',
      pegada: 'M10 16.6c.6-.8 1.3-1.2 2-1.2 M5.6 9.4l.6-.6 M9.3 5.6l.6-.6 M13.3 5.6l.6-.6 M17 9.4l.6-.6'
    };
    var gScale = tier === 'coroa' ? 1.75 : 2.25;
    var gx = 60 - 12 * gScale, gy = (tier === 'coroa' ? 66 : 60) - 12 * gScale;
    var names = { comum: 'Comum', rara: 'Rara', lendaria: 'Lendária', coroa: 'Coroa' };
    var key = tier + (locked ? '-l' : '') + '-' + theme;

    return {
      size: size,
      px: size + 'px',
      c: c,
      g: g,
      shape: shape,
      cut: (T && locked) ? 2.2 : ((T && T.perf && !locked) ? 9 : (detail ? 7 : 9)),
      dash: locked ? (T ? '2.5 4.5' : '6 6') : ((T && T.perf) ? '0.1 6' : 'none'),
      shadow: !locked,
      generic: !isCrown,
      gDetail: (T && state !== 'oculto' && detail) ? (details[glyphKey] || '') : '',
      swDetail: 0.9,
      sketch: !!T && locked && state !== 'oculto',
      stoneId: 'stone-' + key,
      carved: !!T && T.tex === 'stone' && detail && !locked && tier !== 'coroa',
      textured: !!T && T.tex !== 'none' && detail && !locked && tier !== 'coroa',
      patSize: T && T.tex === 'checker' ? 12 : (T && T.tex === 'grid' ? 8 : 11),
      patC: !T ? [] : (T.tex === 'stone' ? [{x:2.5,y:3,r:1.1,f:'#000000',o:0.22},{x:7.5,y:8,r:0.8,f:'#000000',o:0.18},{x:8.5,y:2.2,r:0.6,f:'#FFFFFF',o:0.25},{x:3.5,y:8.8,r:0.5,f:'#FFFFFF',o:0.2}] : (T.tex === 'stars' ? [{x:3,y:3,r:0.7,f:'#FFFFFF',o:0.7},{x:8,y:7,r:0.45,f:'#FFFFFF',o:0.55},{x:9.5,y:1.5,r:0.35,f:'#FFFFFF',o:0.5}] : (T.tex === 'dots' ? [{x:5.5,y:5.5,r:1.6,f:'#FFFFFF',o:0.22}] : []))),
      patR: !T ? [] : (T.tex === 'checker' ? [{x:0,y:0,w:6,h:6,f:'#FFFFFF',o:0.13},{x:6,y:6,w:6,h:6,f:'#FFFFFF',o:0.13}] : (T.tex === 'grid' ? [{x:0,y:0,w:8,h:0.6,f:T.cut,o:0.35},{x:0,y:0,w:0.6,h:8,f:T.cut,o:0.35}] : [])),
      glow: (T && T.glow && !locked) ? 'drop-shadow(0 0 ' + Math.round(size / 14) + 'px ' + T.cut + ')' : 'none',
      crownCut: T ? T.cut : '#FFFFFF',
      velvet: T ? T.velvet : '#B3263F',
      crown: isCrown,
      crownD: shapes.coroa,
      detail: detail,
      ring: detail && !locked && tier !== 'coroa' && !(T && T.tex === 'stone'),
      ringY: 60,
      ringR: 33,
      gems: false,
      gloss: detail && !locked,
      premium: detail && !locked,
      fxId: 'fx-' + key,
      glints: detail && !locked && (tier === 'lendaria' || tier === 'coroa'),
      glossD: tier === 'coroa' ? 'M34 72c4-6 12-9 20-9-6 3-11 7-14 12z' : 'M30 44c5-10 15-16 26-17-8 4-15 11-19 20z',
      glyphTransform: 'translate(' + gx + ' ' + gy + ') scale(' + gScale + ')',
      icon: icon,
      iconTransform: icon ? 'translate(' + (60 - iconBox / 2) + ' ' + ((tier === 'coroa' ? 66 : 60) - iconBox / 2) + ') scale(' + iconScale.toFixed(5) + ')' : '',
      iconShadow: icon ? 'translate(' + (0.6 / iconScale).toFixed(2) + ' ' + (0.9 / iconScale).toFixed(2) + ')' : '',
      iconStroke: icon ? (1.3 / iconScale).toFixed(2) : '0',
      sw: detail ? 2 : 2.6,
      label: 'Selo ' + names[tier] + (locked ? ', bloqueado' : '')
    };
  }
}


/*
 * Emblems: each game's crown (the album's final selo) can be drawn as an object tied to that game
 * instead of the plain crown. Only GENERIC objects (a moon, a sword, a shell...) drawn for this
 * project, never a game's actual item art, logo or symbol. A small crown on top keeps the
 * "coroa" identity. Paths use a 100x100 box that is placed at (22, 38) and scaled to 76%.
 *
 * Part fills: gold | velvet (theme) | accent (theme legendary colour) | leaf | white | dark
 */
var EMBLEMS = {
  lua: {
    label: 'lua',
    parts: [
      { d: 'M47.9 10A42 42 0 1 0 85.5 66.4A34 34 0 1 1 47.9 10Z', fill: 'gold' },
      { d: 'M82 14l2.6 6.4 6.4 2.6-6.4 2.6-2.6 6.4-2.6-6.4-6.4-2.6 6.4-2.6z', fill: 'accent' }
    ],
    lines: [{ d: 'M24 34c-6 12-6 28 2 40', light: true }],
    dots: [{ x: 30, y: 60, r: 6 }, { x: 44, y: 82, r: 4 }, { x: 22, y: 42, r: 3 }]
  },
  estrela: {
    label: 'estrela',
    star: { cx: 50, cy: 54, outer: 48, inner: 21, inner2: 9 },
    parts: [],
    lines: [{ d: 'M30 40l12 4', light: true }]
  },
  espada: {
    label: 'espada',
    parts: [
      { d: 'M50 2L58 13V64H42V13Z', fill: 'gold' },
      { d: 'M20 63Q20 58 26 58H74Q80 58 80 63V67Q80 72 74 72H26Q20 72 20 67Z', fill: 'velvet' },
      { d: 'M45 72H55V90H45Z', fill: 'accent' },
      { d: 'M50 89A6 6 0 1 1 50 101A6 6 0 1 1 50 89Z', fill: 'gold' }
    ],
    lines: [{ d: 'M50 15V58', light: true }, { d: 'M45 78H55M45 84H55' }]
  },
  escudo: {
    label: 'escudo',
    parts: [
      { d: 'M50 4L88 16V46C88 72 72 88 50 98C28 88 12 72 12 46V16Z', fill: 'gold' },
      { d: 'M50 15L78 24V46C78 65 66 78 50 86C34 78 22 65 22 46V24Z', fill: 'velvet' }
    ],
    lines: [
      { d: 'M32 46Q50 38 68 46', light: true },
      { d: 'M36 47L45 62H55L64 47', light: true },
      { d: 'M30 70q6-6 12 0q6-6 12 0q6-6 12 0', light: true }
    ]
  },
  lira: {
    label: 'lira',
    parts: [
      { d: 'M24 20C14 50 24 74 50 80C76 74 86 50 76 20L67 22C73 48 67 64 50 69C33 64 27 48 33 22Z', fill: 'gold' },
      { d: 'M18 16Q50 4 82 16V25Q50 13 18 25Z', fill: 'velvet' },
      { d: 'M37 79H63L59 95H41Z', fill: 'accent' }
    ],
    lines: [{ d: 'M42 21V68M50 19V69M58 21V68', light: true }]
  },
  ocarina: {
    label: 'ocarina',
    parts: [
      { d: 'M84 32L95 20L100 26L91 40Z', fill: 'velvet' },
      { d: 'M8 58C8 36 32 22 58 24C80 26 94 40 92 57C90 75 70 85 48 83C26 81 8 73 8 58Z', fill: 'gold' }
    ],
    lines: [{ d: 'M18 50C24 38 36 32 50 31', light: true }],
    dots: [{ x: 38, y: 48, r: 4.5 }, { x: 52, y: 44, r: 4.5 }, { x: 66, y: 46, r: 4.5 }, { x: 46, y: 64, r: 4 }, { x: 62, y: 64, r: 4 }]
  },
  concha: {
    label: 'concha',
    parts: [
      { d: 'M50 90L11 46Q12 30 23 21Q30 13 38 14Q44 7 50 9Q56 7 62 14Q70 13 77 21Q88 30 89 46Z', fill: 'gold' },
      { d: 'M37 86Q50 80 63 86L57 98H43Z', fill: 'accent' }
    ],
    lines: [{ d: 'M50 86V14M50 86L33 18M50 86L67 18M50 86L18 33M50 86L82 33' }]
  },
  bandeira: {
    label: 'bandeira',
    parts: [
      { d: 'M14 4H22V98H14Z', fill: 'dark' },
      { d: 'M22 10H92V58H22Z', fill: 'white' },
      { d: 'M22 10H39.5V26H22ZM57 10H74.5V26H57ZM39.5 26H57V42H39.5ZM74.5 26H92V42H74.5ZM22 42H39.5V58H22ZM57 42H74.5V58H57Z', fill: 'dark' },
      { d: 'M18 0A6 6 0 1 1 18 12A6 6 0 1 1 18 0Z', fill: 'gold' }
    ],
    lines: []
  },
  banana: {
    label: 'banana',
    parts: [
      { d: 'M24 30L20 12L30 10L34 28Z', fill: 'velvet' },
      { d: 'M18 30C20 66 48 90 86 80C91 79 92 73 88 71C58 74 38 58 32 28Z', fill: 'gold' },
      { d: 'M86 72L96 75L90 82Z', fill: 'velvet' }
    ],
    lines: [{ d: 'M27 38C33 60 52 73 78 76' }, { d: 'M22 34C24 50 30 62 40 70', light: true }]
  },
  planeta: {
    label: 'planeta',
    parts: [
      { d: 'M50 22A30 30 0 1 1 50 82A30 30 0 1 1 50 22Z', fill: 'gold' },
      { d: 'M4 62C2 52 96 30 96 42C98 52 6 74 4 62ZM14 62C30 60 70 50 86 44C70 44 30 54 14 62Z', fill: 'accent' }
    ],
    lines: [{ d: 'M26 42Q50 36 74 42M24 70Q50 66 76 72', light: true }],
    dots: [{ x: 14, y: 20, r: 2.5 }, { x: 88, y: 16, r: 2 }, { x: 90, y: 84, r: 2.5 }]
  },
  palmeira: {
    label: 'palmeira',
    parts: [
      { d: 'M6 84Q50 62 94 84Q50 98 6 84Z', fill: 'gold' },
      { d: 'M47 82C49 60 53 44 59 30L66 32C60 46 58 62 58 82Z', fill: 'velvet' },
      { d: 'M61 30C45 16 29 20 20 32C35 27 48 28 61 30ZM63 30C70 13 85 11 95 19C83 19 72 23 63 30ZM61 31C67 20 63 8 55 3C61 13 59 22 61 31ZM63 31C79 30 91 38 95 49C85 41 75 36 63 31Z', fill: 'leaf' }
    ],
    lines: [{ d: 'M14 94q8-4 16 0M70 95q8-4 16 0', light: true }],
    dots: [{ x: 58, y: 34, r: 3.5 }, { x: 66, y: 35, r: 3.5 }]
  },
  fantasma: {
    label: 'fantasma',
    parts: [
      { d: 'M16 94V46C16 22 31 6 50 6S84 22 84 46V94L72 84L61 94L50 84L39 94L28 84Z', fill: 'gold' }
    ],
    lines: [{ d: 'M40 62Q50 72 60 62' }, { d: 'M26 30C30 18 38 12 46 10', light: true }],
    dots: [{ x: 38, y: 44, r: 6 }, { x: 62, y: 44, r: 6 }]
  },
  roda: {
    label: 'roda',
    parts: [
      { d: 'M50 4A46 46 0 1 1 50 96A46 46 0 1 1 50 4Z', fill: 'dark' },
      { d: 'M50 14A36 36 0 1 1 50 86A36 36 0 1 1 50 14Z', fill: 'gold' },
      { d: 'M50 38A12 12 0 1 1 50 62A12 12 0 1 1 50 38Z', fill: 'velvet' }
    ],
    lines: [{ d: 'M50 16V38M50 62V84M16 50H38M62 50H84M26 26L41 41M59 59L74 74M74 26L59 41M41 59L26 74', light: true }]
  },
  castelo: {
    label: 'castelo',
    parts: [
      { d: 'M12 94V46H88V94Z', fill: 'gold' },
      { d: 'M12 46V28H24V35H34V28H46V35H54V28H66V35H76V28H88V46Z', fill: 'gold' },
      { d: 'M41 94V70Q50 56 59 70V94Z', fill: 'velvet' },
      { d: 'M48 6H52V28H48ZM52 8L66 14L52 20Z', fill: 'accent' }
    ],
    lines: [{ d: 'M24 58V64M76 58V64', light: true }]
  },
  ruinas: {
    label: 'ruínas',
    parts: [
      { d: 'M6 96V86H94V96Z', fill: 'gold' },
      { d: 'M14 86V32H28V86Z', fill: 'gold' },
      { d: 'M43 86V14H57V86Z', fill: 'gold' },
      { d: 'M72 86V50L78 42L86 52V86Z', fill: 'gold' },
      { d: 'M8 32V22H34V32ZM37 14V6H63V14Z', fill: 'velvet' }
    ],
    lines: [{ d: 'M21 36V82M50 18V82', light: true }],
    dots: [{ x: 90, y: 40, r: 3 }, { x: 66, y: 30, r: 2.5 }]
  },
  criatura: {
    label: 'criatura',
    parts: [
      { d: 'M10 8C26 6 38 16 40 28L60 28C62 16 74 6 90 8C86 24 84 36 86 48C90 70 72 92 50 92C28 92 10 70 14 48C16 36 14 24 10 8Z', fill: 'gold' },
      { d: 'M36 66Q50 78 64 66L60 80Q50 86 40 80Z', fill: 'velvet' }
    ],
    lines: [{ d: 'M30 36C34 30 42 30 46 36', light: true }, { d: 'M54 36C58 30 66 30 70 36', light: true }],
    dots: [{ x: 38, y: 46, r: 5 }, { x: 62, y: 46, r: 5 }]
  },
  ilhas: {
    label: 'ilhas flutuantes',
    parts: [
      { d: 'M8 42Q50 24 92 42Q50 54 8 42Z', fill: 'leaf' },
      { d: 'M16 46Q50 56 84 46L64 86Q50 98 36 86Z', fill: 'gold' },
      { d: 'M70 14Q82 6 94 14Q82 22 70 14Z', fill: 'leaf' },
      { d: 'M10 8Q20 2 30 8Q20 14 10 8Z', fill: 'leaf' }
    ],
    lines: [{ d: 'M42 62L50 80L58 62', light: true }],
    dots: [{ x: 82, y: 70, r: 3 }, { x: 22, y: 76, r: 2.5 }]
  }
};
var EMBLEM_NAMES = Object.keys(EMBLEMS);

function starPath(cx, cy, outer, inner) {
  var d = '';
  for (var i = 0; i < 10; i++) {
    var r = i % 2 ? inner : outer;
    var a = -Math.PI / 2 + i * Math.PI / 5;
    d += (i ? 'L' : 'M') + (cx + r * Math.cos(a)).toFixed(2) + ' ' + (cy + r * Math.sin(a)).toFixed(2);
  }
  return d + 'Z';
}

function emblemIconMedal(props, icon, size512) {
  var state = props.state || 'obtido';
  var locked = state !== 'obtido';
  var size = Number(props.size || 128) || 128;
  var detail = size >= 48;
  var v = new MedalComp(Object.assign({}, props, { tier: 'lendaria', icons: null })).renderVals();
  var cut = locked ? v.c.cut : v.crownCut;
  var k = 76 / size512; // icon units -> medal units (same 76-unit box as the drawn emblems)
  var u = function (n) { return (n / k).toFixed(2); }; // medal units -> icon units
  var emblemT = 'translate(22 36) scale(' + k.toFixed(5) + ')';
  var crownT = 'translate(43 1) scale(0.29)';
  var crownD = 'M14 34L25 60L37 26L48 56L60 18L72 56L83 26L95 60L106 34L100 80L98 98Q60 108 22 98L20 80Z';
  var gid = 'embi-' + props.emblem + '-' + (props.theme || 'padrao');
  var label = 'Coroa (' + ((EMBLEMS[props.emblem] && EMBLEMS[props.emblem].label) || props.emblem) + ')' + (locked ? ', bloqueada' : '');
  var out = '';
  if (locked) {
    out += '<path d="' + icon.d + '" transform="' + emblemT + '" fill="' + v.c.glyph + '" fill-opacity="0.12" stroke="' + cut + '" stroke-width="' + u(1.6) + '" stroke-linejoin="round"></path>';
    out += '<path d="' + crownD + '" transform="' + crownT + '" fill="none" stroke="' + cut + '" stroke-width="7" stroke-linejoin="round" stroke-dasharray="8 14"></path>';
  } else {
    out += '<defs><linearGradient id="' + gid + '-gold" x1="0" y1="0" x2="0.35" y2="1">' +
      '<stop offset="0" stop-color="#FFF4BE"></stop><stop offset="0.28" stop-color="#FFD85E"></stop>' +
      '<stop offset="0.52" stop-color="#FFC23A"></stop><stop offset="0.78" stop-color="#F0A515"></stop>' +
      '<stop offset="1" stop-color="#C27A00"></stop></linearGradient></defs>';
    var gold = detail ? 'url(#' + gid + '-gold)' : '#FFC93C';
    out += '<path d="' + icon.d + '" transform="translate(3 5) ' + emblemT + '" fill="#000000" fill-opacity="0.35" stroke="#000000" stroke-opacity="0.35" stroke-width="' + u(6.5) + '" stroke-linejoin="round"></path>';
    out += '<path d="' + icon.d + '" transform="' + emblemT + '" fill="' + cut + '" stroke="' + cut + '" stroke-width="' + u(detail ? 6.5 : 8) + '" stroke-linejoin="round"></path>';
    out += '<path d="' + icon.d + '" transform="' + emblemT + '" fill="' + gold + '" stroke="#B87400" stroke-width="' + u(0.9) + '" stroke-linejoin="round"></path>';
    if (detail) out += '<path d="' + icon.d + '" transform="translate(-0.6 -0.8) ' + emblemT + '" fill="none" stroke="#FFF6D6" stroke-opacity="0.55" stroke-width="' + u(0.7) + '" stroke-linejoin="round"></path>';
    out += '<g transform="' + crownT + '">';
    out += '<path d="' + crownD + '" fill="' + cut + '" stroke="' + cut + '" stroke-width="22" stroke-linejoin="round"></path>';
    out += '<path d="' + crownD + '" fill="' + gold + '" stroke="#E08E00" stroke-width="5" stroke-linejoin="round"></path>';
    if (detail) out += '<circle cx="60" cy="74" r="10" fill="' + v.velvet + '"></circle>';
    out += '</g>';
    if (detail) {
      out += '<g fill="#FFFFFF"><path d="M100 40l1.8 4.9 4.9 1.8-4.9 1.8-1.8 4.9-1.8-4.9-4.9-1.8 4.9-1.8z"></path>' +
        '<path d="M18 96l1.2 3.3 3.3 1.2-3.3 1.2-1.2 3.3-1.2-3.3-3.3-1.2 3.3-1.2z" fill-opacity="0.85"></path></g>';
    }
  }
  return '\n<div style="width: ' + size + 'px; height: ' + size + 'px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; filter: ' + v.glow + '">\n' +
    '  <svg width="' + size + '" height="' + size + '" viewBox="0 0 120 120" role="img" aria-label="' + label + '">' + out + '</svg>\n</div>\n';
}

function emblemMedal(props) {
  if (props.icons && props.icons.emblems && props.icons.emblems[props.emblem]) {
    return emblemIconMedal(props, props.icons.emblems[props.emblem], props.icons.size || 512);
  }
  var E = EMBLEMS[props.emblem];
  var state = props.state || 'obtido';
  var locked = state !== 'obtido';
  var size = Number(props.size || 128) || 128;
  var detail = size >= 48;
  // Reuse the medal's own theme logic for colours (cut, velvet, legendary accent, sketch tones).
  var v = new MedalComp(Object.assign({}, props, { tier: 'lendaria' })).renderVals();
  var cut = locked ? v.c.cut : v.crownCut;
  var gid = 'emb-' + props.emblem + '-' + (props.theme || 'padrao');
  var defs = '<defs>' +
    '<linearGradient id="' + gid + '-gold" x1="0" y1="0" x2="0.35" y2="1">' +
    '<stop offset="0" stop-color="#FFF4BE"></stop><stop offset="0.28" stop-color="#FFD85E"></stop>' +
    '<stop offset="0.52" stop-color="#FFC23A"></stop><stop offset="0.78" stop-color="#F0A515"></stop>' +
    '<stop offset="1" stop-color="#C27A00"></stop></linearGradient>' +
    '<linearGradient id="' + gid + '-sheen" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#FFFFFF" stop-opacity="0.5"></stop><stop offset="0.3" stop-color="#FFFFFF" stop-opacity="0"></stop>' +
    '<stop offset="0.7" stop-color="#000000" stop-opacity="0"></stop><stop offset="1" stop-color="#000000" stop-opacity="0.22"></stop>' +
    '</linearGradient></defs>';
  var fills = { gold: (detail ? 'url(#' + gid + '-gold)' : '#FFC93C'), velvet: v.velvet, accent: locked ? 'none' : v.c.base, leaf: '#5DA84A', white: '#FFFFFF', dark: '#2B2B2B' };
  var parts = E.parts.slice();
  if (E.star) {
    var st = E.star;
    parts = [
      { d: starPath(st.cx, st.cy, st.outer, st.inner), fill: 'gold' },
      { d: starPath(st.cx, st.cy, st.outer * 0.42, st.inner2), fill: 'accent' }
    ].concat(parts);
  }
  var emblemT = 'translate(22 38) scale(0.76)';
  var crownT = 'translate(43 1) scale(0.29)';
  var crownD = 'M14 34L25 60L37 26L48 56L60 18L72 56L83 26L95 60L106 34L100 80L98 98Q60 108 22 98L20 80Z';
  var label = 'Coroa (' + E.label + ')' + (locked ? ', bloqueada' : '');
  var out = '';
  var each = function (fn) { parts.forEach(fn); };

  if (locked) {
    out += '<g transform="' + emblemT + '" fill="none" stroke="' + cut + '" stroke-width="3.2" stroke-linejoin="round" stroke-linecap="round" stroke-dasharray="2.5 4.5">';
    each(function (p) { out += '<path d="' + p.d + '"></path>'; });
    out += '</g>';
    if (detail) {
      out += '<g transform="' + emblemT + ' translate(0.8 0.6)" fill="none" stroke="' + v.c.glyph + '" stroke-opacity="0.45" stroke-width="1.2" stroke-linejoin="round">';
      each(function (p) { out += '<path d="' + p.d + '"></path>'; });
      out += '</g>';
    }
    out += '<path d="' + crownD + '" transform="' + crownT + '" fill="none" stroke="' + cut + '" stroke-width="7" stroke-linejoin="round" stroke-dasharray="8 14"></path>';
  } else {
    out += '<g transform="translate(3 5) ' + emblemT + '" fill="#000000" fill-opacity="0.35" stroke="#000000" stroke-opacity="0.35" stroke-width="9" stroke-linejoin="round">';
    each(function (p) { out += '<path d="' + p.d + '"></path>'; });
    out += '</g>';
    out += '<g transform="' + emblemT + '" fill="' + cut + '" stroke="' + cut + '" stroke-width="' + (detail ? 9 : 11) + '" stroke-linejoin="round">';
    each(function (p) { out += '<path d="' + p.d + '"></path>'; });
    out += '</g>';
    out += '<g transform="' + emblemT + '" stroke-linejoin="round">';
    each(function (p) {
      out += '<path d="' + p.d + '" fill="' + fills[p.fill] + '"' + (p.fill === 'gold' ? ' stroke="#E08E00" stroke-width="2"' : '') + '></path>';
    });
    if (detail) {
      each(function (p) {
        if (p.fill === 'gold') out += '<path d="' + p.d + '" fill="url(#' + gid + '-sheen)"></path>';
      });
    }
    if (detail) {
      (E.dots || []).forEach(function (o) { out += '<circle cx="' + o.x + '" cy="' + o.y + '" r="' + o.r + '" fill="#8A5300" fill-opacity="0.75"></circle>'; });
      (E.lines || []).forEach(function (l) {
        out += '<path d="' + l.d + '" fill="none" stroke="' + (l.light ? '#FFF6D6' : '#8A5300') + '" stroke-opacity="' + (l.light ? 0.85 : 0.7) + '" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"></path>';
      });
    }
    out += '</g>';
    out += '<g transform="' + crownT + '">';
    out += '<path d="' + crownD + '" fill="' + cut + '" stroke="' + cut + '" stroke-width="22" stroke-linejoin="round"></path>';
    out += '<path d="' + crownD + '" fill="' + fills.gold + '" stroke="#E08E00" stroke-width="5" stroke-linejoin="round"></path>';
    if (detail) out += '<circle cx="60" cy="74" r="10" fill="' + v.velvet + '"></circle><circle cx="34" cy="78" r="7" fill="#FFFFFF" fill-opacity="0.8"></circle><circle cx="86" cy="78" r="7" fill="#FFFFFF" fill-opacity="0.8"></circle>';
    out += '</g>';
    if (detail) {
      out += '<g fill="#FFFFFF"><path d="M100 40l1.8 4.9 4.9 1.8-4.9 1.8-1.8 4.9-1.8-4.9-4.9-1.8 4.9-1.8z"></path>' +
        '<path d="M18 96l1.2 3.3 3.3 1.2-3.3 1.2-1.2 3.3-1.2-3.3-3.3-1.2 3.3-1.2z" fill-opacity="0.85"></path></g>';
    }
    out = defs + out;
  }

  return '\n<div style="width: ' + size + 'px; height: ' + size + 'px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; filter: ' + v.glow + '">\n' +
    '  <svg width="' + size + '" height="' + size + '" viewBox="0 0 120 120" role="img" aria-label="' + label + '">' + out + '</svg>\n</div>\n';
}

/** Theme colours the medal uses (for other renderers, e.g. the pixel-art one in packages/ui). */
function medalColors(props) {
  var p = props || {};
  var on = new MedalComp(Object.assign({}, p, { state: 'obtido' })).renderVals();
  var off = new MedalComp(Object.assign({}, p, { state: 'bloqueado' })).renderVals();
  var leg = new MedalComp(Object.assign({}, p, { tier: 'lendaria', state: 'obtido' })).renderVals();
  return {
    base: on.c.base, deep: on.c.deep, cut: on.c.cut, glyph: on.c.glyph,
    velvet: on.velvet, crownCut: on.crownCut, accent: leg.c.base, glow: on.glow,
    lockedCut: off.c.cut, lockedGlyph: off.c.glyph, label: on.label.replace(/^Selo /, '')
  };
}

function medal(props) {
  if (props && props.emblem && EMBLEMS[props.emblem] && (props.tier === 'coroa' || props.tier === 'platina')) return emblemMedal(props);
  var v = new MedalComp(props).renderVals();
  return `
<div style="width: ${v.px}; height: ${v.px}; display: flex; align-items: center; justify-content: center; flex-shrink: 0; filter: ${v.glow}">
  <svg width="${v.size}" height="${v.size}" viewBox="0 0 120 120" role="img" aria-label="${v.label}">
    <defs>
      <pattern id="${v.stoneId}" width="${v.patSize}" height="${v.patSize}" patternUnits="userSpaceOnUse">
        ${(v.patC).map((pc, $index) => `<circle cx="${pc.x}" cy="${pc.y}" r="${pc.r}" fill="${pc.f}" fill-opacity="${pc.o}"></circle>`).join('')}
        ${(v.patR).map((pr, $index) => `<rect x="${pr.x}" y="${pr.y}" width="${pr.w}" height="${pr.h}" fill="${pr.f}" fill-opacity="${pr.o}"></rect>`).join('')}
      </pattern>
      ${(v.premium) ? `
      <linearGradient id="${v.fxId}-sheen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.55"></stop>
        <stop offset="0.22" stop-color="#FFFFFF" stop-opacity="0.14"></stop>
        <stop offset="0.45" stop-color="#FFFFFF" stop-opacity="0"></stop>
        <stop offset="0.62" stop-color="#000000" stop-opacity="0"></stop>
        <stop offset="0.85" stop-color="#000000" stop-opacity="0.16"></stop>
        <stop offset="1" stop-color="#000000" stop-opacity="0.3"></stop>
      </linearGradient>
      <linearGradient id="${v.fxId}-bevel" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.85"></stop>
        <stop offset="0.5" stop-color="#FFFFFF" stop-opacity="0.08"></stop>
        <stop offset="1" stop-color="#000000" stop-opacity="0.45"></stop>
      </linearGradient>
      <radialGradient id="${v.fxId}-foil" cx="0.3" cy="0.22" r="0.65">
        <stop offset="0" stop-color="#FFFFFF" stop-opacity="0.38"></stop>
        <stop offset="0.6" stop-color="#FFFFFF" stop-opacity="0.04"></stop>
        <stop offset="1" stop-color="#FFFFFF" stop-opacity="0"></stop>
      </radialGradient>
      ` : ''}
    </defs>
    ${(v.generic) ? `
    <g>
    ${(v.shadow) ? `
      <path d="${v.shape}" transform="translate(3 5)" fill="#000000" fill-opacity="0.35" stroke="#000000" stroke-opacity="0.35" stroke-width="${v.cut}" stroke-linejoin="round"></path>
    ` : ''}

    <path d="${v.shape}" fill="${v.c.base}" stroke="${v.c.cut}" stroke-width="${v.cut}" stroke-linejoin="round" stroke-dasharray="${v.dash}"></path>
    ${(v.textured) ? `
      <path d="${v.shape}" fill="url(#${v.stoneId})"></path>
    ` : ''}
    ${(v.premium) ? `
      <path d="${v.shape}" fill="url(#${v.fxId}-sheen)"></path>
      <path d="${v.shape}" transform="translate(60 60) scale(0.9) translate(-60 -60)" fill="none" stroke="url(#${v.fxId}-bevel)" stroke-width="2.6" stroke-linejoin="round"></path>
    ` : ''}
    ${(v.carved) ? `
      <g>
        <circle cx="60" cy="60" r="42.5" fill="none" stroke="${v.c.deep}" stroke-opacity="0.55" stroke-width="3"></circle>
        <path d="M27 50 A34 34 0 0 1 50 27" fill="none" stroke="#FFFFFF" stroke-opacity="0.45" stroke-width="2.5" stroke-linecap="round"></path>
        <circle cx="60" cy="60" r="33" fill="${v.c.deep}" fill-opacity="0.28"></circle>
      </g>
    ` : ''}

    ${(v.ring) ? `
      <circle cx="60" cy="${v.ringY}" r="${v.ringR}" fill="${v.c.deep}" fill-opacity="0.35" stroke="#FFFFFF" stroke-opacity="0.4" stroke-width="2"></circle>
    ` : ''}
    ${(v.carved) ? `
      <g fill="none" stroke="${v.c.deep}" stroke-opacity="0.7" stroke-width="2">
        <circle cx="60" cy="60" r="39" stroke-dasharray="3 5"></circle>
        <path d="M60 18v6 M60 96v6 M18 60h6 M96 60h6" stroke-linecap="round"></path>
      </g>
    ` : ''}

    ${(v.gems) ? `
      <g>
        <circle cx="16" cy="40" r="7" fill="#FF5468" stroke="#FFFFFF" stroke-width="3"></circle>
        <circle cx="60" cy="24" r="8" fill="#3FA9FF" stroke="#FFFFFF" stroke-width="3"></circle>
        <circle cx="104" cy="40" r="7" fill="#3DD68C" stroke="#FFFFFF" stroke-width="3"></circle>
      </g>
    ` : ''}

    ${(v.icon) ? `
    <g transform="${v.iconTransform}">
      ${(v.premium) ? `<path d="${v.icon.d}" transform="${v.iconShadow}" fill="${v.c.deep}" fill-opacity="0.6"></path>` : ''}
      ${(v.sketch || v.dash !== 'none' && !v.shadow) ? `
        <path d="${v.icon.d}" fill="${v.c.glyph}" fill-opacity="0.16" stroke="${v.c.glyph}" stroke-width="${v.iconStroke}" stroke-linejoin="round"></path>
      ` : `
        <path d="${v.icon.d}" fill="${v.c.glyph}"></path>
      `}
    </g>
    ` : `
    <g transform="${v.glyphTransform}">
      ${(v.premium) ? `
        <path d="${v.g.stroke}" transform="translate(0.35 0.5)" fill="none" stroke="${v.c.deep}" stroke-opacity="0.6" stroke-width="${v.sw}" stroke-linecap="round" stroke-linejoin="round"></path>
      ` : ''}
      <path d="${v.g.fill}" fill="${v.c.glyph}" fill-opacity="0.3"></path>
      <path d="${v.g.stroke}" fill="none" stroke="${v.c.glyph}" stroke-width="${v.sw}" stroke-linecap="round" stroke-linejoin="round"></path>
      <path d="${v.gDetail}" fill="none" stroke="${v.c.glyph}" stroke-opacity="0.75" stroke-width="${v.swDetail}" stroke-linecap="round" stroke-linejoin="round"></path>
      ${(v.sketch) ? `
        <path d="${v.g.stroke}" transform="translate(0.45 0.35) rotate(1.2 12 12)" fill="none" stroke="${v.c.glyph}" stroke-opacity="0.45" stroke-width="0.8" stroke-linecap="round" stroke-linejoin="round"></path>
      ` : ''}
    </g>
    `}

    ${(v.gloss) ? `
      <path d="${v.glossD}" fill="#FFFFFF" fill-opacity="0.38"></path>
    ` : ''}
    ${(v.premium) ? `
      <path d="${v.shape}" fill="url(#${v.fxId}-foil)"></path>
    ` : ''}
    </g>
    ` : ''}

    ${(v.crown) ? `
      <g>
        <path d="${v.crownD}" transform="translate(3 5)" fill="#000000" fill-opacity="0.35" stroke="#000000" stroke-opacity="0.35" stroke-width="${v.cut}" stroke-linejoin="round"></path>
        <g fill="#000000" fill-opacity="0.35"><circle cx="17" cy="39" r="10"></circle><circle cx="40" cy="31" r="10"></circle><circle cx="63" cy="23" r="10"></circle><circle cx="86" cy="31" r="10"></circle><circle cx="109" cy="39" r="10"></circle></g>
        <path d="${v.crownD}" fill="${v.crownCut}" stroke="${v.crownCut}" stroke-width="${v.cut}" stroke-linejoin="round"></path>
        <g fill="${v.crownCut}"><circle cx="14" cy="34" r="10"></circle><circle cx="37" cy="26" r="10"></circle><circle cx="60" cy="18" r="10"></circle><circle cx="83" cy="26" r="10"></circle><circle cx="106" cy="34" r="10"></circle></g>

        <path d="M26 66 Q60 54 94 66 L95 60 L83 26 L72 56 L60 18 L48 56 L37 26 L25 60 Z" fill="${v.velvet}"></path>
        <path d="M14 34 L25 60 L37 26 L48 56 L60 18 L60 85 Q40 84 20 80 Z" fill="#FFCB45"></path>
        <path d="M60 18 L72 56 L83 26 L95 60 L106 34 L100 80 Q80 84 60 85 Z" fill="#F0A515"></path>
        ${(v.premium) ? `
          <path d="M14 34 L25 60 L37 26 L48 56 L60 18 L72 56 L83 26 L95 60 L106 34 L100 80 Q60 90 20 80 Z" fill="url(#${v.fxId}-sheen)" fill-opacity="0.8"></path>
        ` : ''}
        <path d="M25 60 L37 26 L48 56 Z M48 56 L60 18 L72 56 Z M72 56 L83 26 L95 60 Z" fill="${v.velvet}" fill-opacity="0.85"></path>
        <path d="M37 26 L44 46 M60 18 L60 40 M83 26 L76 46" stroke="#FFF1C2" stroke-opacity="0.8" stroke-width="2.4" stroke-linecap="round"></path>

        <path d="M20 78 Q60 88 100 78 L98 98 Q60 108 22 98 Z" fill="#E08E00"></path>
        <path d="M21 80 Q60 90 99 80" fill="none" stroke="#FFE9A8" stroke-width="2.5" stroke-linecap="round"></path>
        <path d="M23 96 Q60 105 97 96" fill="none" stroke="#A86400" stroke-width="2" stroke-linecap="round"></path>

        <g stroke="#7A4A00" stroke-width="1.5">
          <circle cx="14" cy="34" r="6.5" fill="#FFE38A"></circle>
          <circle cx="37" cy="26" r="6.5" fill="#FFE38A"></circle>
          <circle cx="60" cy="18" r="7.5" fill="#FFF3C4"></circle>
          <circle cx="83" cy="26" r="6.5" fill="#FFE38A"></circle>
          <circle cx="106" cy="34" r="6.5" fill="#FFE38A"></circle>
        </g>
        <g stroke="#FFFFFF" stroke-width="2">
          <path d="M60 85.5 L67 92.5 L60 99.5 L53 92.5 Z" fill="#FF4D63"></path>
          <ellipse cx="38" cy="91" rx="5.5" ry="4.5" fill="#3FA9FF"></ellipse>
          <ellipse cx="82" cy="91" rx="5.5" ry="4.5" fill="#33D18A"></ellipse>
        </g>
        <path d="M57.5 90 L60 87.5" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round"></path>

        ${(v.detail) ? `
          <g fill="#FFFFFF">
            <path d="M28 52c2-7 5-12 9-16-2 6-4 12-5 18z" fill-opacity="0.55"></path>
            <path d="M58 13.5a2.5 2.5 0 1 1 0 .1z" fill-opacity="0.9"></path>
            <path d="M10 10l1.6 4.4L16 16l-4.4 1.6L10 22l-1.6-4.4L4 16l4.4-1.6z"></path>
            <path d="M110 6l1.2 3.3L114.5 10.5l-3.3 1.2L110 15l-1.2-3.3L105.5 10.5l3.3-1.2z"></path>
            <path d="M113 58l.9 2.4 2.4.9-2.4.9-.9 2.4-.9-2.4-2.4-.9 2.4-.9z" fill-opacity="0.8"></path>
          </g>
        ` : ''}
      </g>
    ` : ''}
    ${(v.glints) ? `
      <g fill="#FFFFFF">
        <path d="M98 14l1.8 4.9 4.9 1.8-4.9 1.8-1.8 4.9-1.8-4.9-4.9-1.8 4.9-1.8z"></path>
        <path d="M17 88l1.2 3.3 3.3 1.2-3.3 1.2-1.2 3.3-1.2-3.3-3.3-1.2 3.3-1.2z" fill-opacity="0.85"></path>
      </g>
    ` : ''}
  </svg>
</div>
`;
}

var GAMES = [{"id": "botw", "title": "The Legend of Zelda: Breath of the Wild", "platform": "Switch", "theme": "campo", "crown": "Lenda do Reino", "got": [1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1], "selos": [["Despertar", "Saia do santuário onde tudo começa", "comum", "portal", "H"], ["Parapente", "Ganhe a asa-delta no planalto inicial", "comum", "asa", "H"], ["Primeira Besta", "Liberte a primeira Besta Divina", "rara", "armas", "H"], ["Quatro Bestas", "Liberte as quatro Bestas Divinas", "lendaria", "armas", "H"], ["Memórias", "Recupere todas as memórias perdidas", "rara", "mapa", "H"], ["Fim da Calamidade", "Derrote o chefe final", "lendaria", "escudo", "H"], ["Primeira Torre", "Ative sua primeira torre", "comum", "torre", "E"], ["Vigia", "Ative as 15 torres do mapa", "rara", "torre", "E"], ["Escalador", "Alcance o pico mais alto do mapa", "rara", "montanha", "E"], ["Voo Livre", "Plane por um minuto sem tocar o chão", "comum", "asa", "E"], ["Explorador", "Revele 100% do mapa", "lendaria", "mapa", "E"], ["Primeiro Santuário", "Conclua seu primeiro santuário", "comum", "portal", "E"], ["Peregrino", "Conclua os 120 santuários", "lendaria", "portal", "C"], ["Semente Encontrada", "Encontre uma Korok Seed", "comum", "semente", "C"], ["Amigo da Floresta", "Encontre 100 Korok Seeds", "rara", "semente", "C"], ["Floresta Inteira", "Encontre as 900 Korok Seeds", "lendaria", "semente", "C"], ["Chef de Campo", "Cozinhe 10 receitas diferentes", "comum", "panela", "C"], ["Livro de Receitas", "Cozinhe 50 receitas diferentes", "rara", "panela", "C"], ["Rastreador", "Complete 50 entradas do bestiário", "rara", "pegada", "C"], ["Cavaleiro", "Registre 5 cavalos no estábulo", "comum", "ferradura", "C"], ["Mestre de Armas", "Derrote um centaleão sem curar", "rara", "armas", "D"], ["Sem Armadura", "Derrote um chefe só com roupas comuns", "rara", "escudo", "D"], ["Corrida Contra o Tempo", "Chegue ao castelo em menos de uma hora de jogo", "lendaria", "bota", "D"], ["Fogueira", "Acenda 20 fogueiras pelo reino", "comum", "panela", "D"]]}, {"id": "totk", "title": "The Legend of Zelda: Tears of the Kingdom", "platform": "Switch", "theme": "ceu", "crown": "Guardião do Céu", "got": [1, 0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0], "selos": [["Queda", "Caia da primeira ilha do céu", "comum", "nuvem", "H"], ["Mão Nova", "Desperte o poder de juntar objetos", "comum", "chave", "H"], ["Primeiro Templo", "Conclua o primeiro templo regional", "rara", "portal", "H"], ["Todos os Templos", "Conclua todos os templos regionais", "lendaria", "portal", "H"], ["Lágrimas", "Encontre todas as lembranças espalhadas pelo reino", "rara", "gema", "H"], ["Duelo Final", "Derrote o chefe final", "lendaria", "armas", "H"], ["Ilhas no Céu", "Pise em 10 ilhas flutuantes", "comum", "nuvem", "E"], ["Mergulho Livre", "Caia do ponto mais alto sem planar", "comum", "asa", "E"], ["Profundezas", "Desça ao subsolo pela primeira vez", "comum", "montanha", "E"], ["Luz nas Profundezas", "Ative as 120 raízes luminosas", "lendaria", "gema", "E"], ["Torres de Lançamento", "Ative todas as torres de observação", "rara", "torre", "E"], ["Mapa Completo", "Revele todos os mapas: céu, superfície e subsolo", "lendaria", "mapa", "E"], ["Santuários do Céu", "Conclua 50 santuários", "rara", "portal", "C"], ["Todos os Santuários", "Conclua os 152 santuários", "lendaria", "portal", "C"], ["Semente", "Encontre uma Korok Seed", "comum", "semente", "C"], ["Mil Sementes", "Encontre as 1000 Korok Seeds", "lendaria", "semente", "C"], ["Receitas", "Cozinhe 30 receitas diferentes", "rara", "panela", "C"], ["Bestiário", "Fotografe 100 criaturas", "rara", "pegada", "C"], ["Construtor", "Monte um veículo que voe por 30 s", "comum", "chave", "D"], ["Engenheiro", "Monte uma máquina com 5 peças diferentes", "rara", "raio", "D"], ["Sem Planar", "Atravesse uma ilha sem usar a asa-delta", "comum", "bota", "D"], ["Chuva de Estrelas", "Pegue um fragmento de estrela cadente", "comum", "estrela", "D"], ["Colosso", "Derrote um gigante sem tomar dano", "rara", "escudo", "D"], ["Arquiteto", "Use 10 vezes o mesmo projeto salvo", "comum", "bau", "D"]]}, {"id": "ss", "title": "The Legend of Zelda: Skyward Sword HD", "platform": "Switch", "theme": "aurora", "crown": "Escolhido da Deusa", "got": [1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], "selos": [["Cerimônia das Asas", "Vença a corrida de pássaros da academia", "comum", "pena", "H"], ["Espírito da Espada", "Receba a espada da deusa", "comum", "espada", "H"], ["Primeira Masmorra", "Conclua a primeira masmorra", "comum", "portal", "H"], ["Chamas Sagradas", "Purifique a espada nas três chamas", "rara", "espada", "H"], ["Sete Masmorras", "Conclua as 7 masmorras", "lendaria", "portal", "H"], ["Fim do Selamento", "Derrote o chefe final", "lendaria", "armas", "H"], ["Primeiro Voo", "Voe livremente sobre as nuvens", "comum", "asa", "E"], ["Mergulho nas Nuvens", "Desça à superfície pela primeira vez", "comum", "nuvem", "E"], ["Três Regiões", "Visite a floresta, o vulcão e o deserto", "rara", "mapa", "E"], ["Reino Silencioso", "Conclua uma provação do reino silencioso", "rara", "lira", "E"], ["Quatro Provações", "Conclua as 4 provações do reino silencioso", "lendaria", "lira", "E"], ["Estátuas de Pássaro", "Ative 20 estátuas de salvamento", "comum", "pena", "E"], ["Primeiro Cubo", "Ative um cubo da deusa", "comum", "cubo", "C"], ["Cubos da Deusa", "Ative os 27 cubos da deusa", "lendaria", "cubo", "C"], ["Cristais de Gratidão", "Junte 40 cristais de gratidão", "rara", "gema", "C"], ["Gratidão Completa", "Junte os 80 cristais de gratidão", "lendaria", "gema", "C"], ["Peças de Coração", "Encontre as 24 peças de coração", "rara", "coracao", "C"], ["Colecionador de Insetos", "Capture todos os tipos de inseto", "rara", "borboleta", "C"], ["Primeiro Escudo", "Compre ou ganhe um escudo", "comum", "escudo", "D"], ["Rodada Relâmpago", "Vença a sequência de chefes da prova final", "lendaria", "raio", "D"], ["Modo Herói", "Termine o jogo no modo herói", "lendaria", "coracao", "D"], ["Sem Escudo", "Derrote um chefe sem usar escudo", "rara", "escudo", "D"], ["Harpa Afinada", "Toque todas as melodias da harpa", "comum", "lira", "D"], ["Baús da Deusa", "Abra 15 baús da deusa no céu", "comum", "bau", "D"]]}, {"id": "oot", "title": "The Legend of Zelda: Ocarina of Time", "platform": "Switch 2", "theme": "noite", "crown": "Herói do Tempo", "got": [1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 1, 0], "selos": [["Fada Companheira", "Receba sua fada no vilarejo da floresta", "comum", "estrela", "H"], ["Primeira Pedra", "Obtenha a primeira pedra espiritual", "comum", "gema", "H"], ["Três Pedras", "Reúna as três pedras espirituais", "rara", "gema", "H"], ["Espada Mestra", "Retire a espada do pedestal", "rara", "espada", "H"], ["Sete Sábios", "Reúna os seis medalhões", "lendaria", "medalhao", "H"], ["Castelo em Ruínas", "Derrote o chefe final", "lendaria", "armas", "H"], ["Primeira Canção", "Aprenda a primeira melodia", "comum", "ocarina", "E"], ["Doze Canções", "Aprenda as 12 canções", "lendaria", "ocarina", "E"], ["Cavalgada", "Ganhe seu cavalo no rancho", "rara", "ferradura", "E"], ["Pescaria", "Pesque o maior peixe do lago", "rara", "peixe", "E"], ["Viajante do Tempo", "Volte para o passado pela primeira vez", "comum", "lua", "E"], ["Mapa do Reino", "Visite todas as regiões", "rara", "mapa", "E"], ["Alcance Longo", "Obtenha o Hookshot", "comum", "gancho", "C"], ["Arco do Herói", "Obtenha o arco", "comum", "arco", "C"], ["Bombas", "Obtenha a bolsa de bombas", "comum", "bomba", "C"], ["Exterminador Dourado", "Colete as 100 Gold Skulltulas", "lendaria", "aranha", "C"], ["Coração Cheio", "Tenha 20 corações", "lendaria", "coracao", "C"], ["Peças de Coração", "Encontre as 36 peças de coração", "rara", "coracao", "C"], ["Botas de Ferro", "Obtenha as botas pesadas", "comum", "bota", "C"], ["Intocável", "Derrote um chefe sem perder corações", "lendaria", "escudo", "D"], ["Masmorra Relâmpago", "Conclua uma masmorra em menos de 20 min", "rara", "raio", "D"], ["Sem Escudo", "Derrote um chefe sem usar escudo", "rara", "espada", "D"], ["Baú Escondido", "Abra 30 baús", "comum", "bau", "D"], ["Chaves Perdidas", "Use todas as chaves de uma masmorra sem errar portas", "comum", "chave", "D"]]}, {"id": "la", "title": "The Legend of Zelda: Link's Awakening", "platform": "Switch", "theme": "brinquedo", "crown": "Despertar", "got": [1, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0], "selos": [["Náufrago", "Acorde na ilha", "comum", "casa", "H"], ["Espada na Praia", "Recupere sua espada", "comum", "espada", "H"], ["Primeiro Instrumento", "Obtenha o primeiro instrumento", "comum", "ocarina", "H"], ["Orquestra Completa", "Reúna os oito instrumentos", "lendaria", "ocarina", "H"], ["Ovo Misterioso", "Chegue ao topo da montanha", "rara", "montanha", "H"], ["Despertar", "Termine a história", "lendaria", "estrela", "H"], ["Mapa da Ilha", "Revele todo o mapa", "rara", "mapa", "E"], ["Pescador", "Pesque o maior peixe do lago", "rara", "peixe", "E"], ["Corrida de Barco", "Vença a corrida no rio", "comum", "raio", "E"], ["Telefone", "Use todas as cabines telefônicas", "comum", "casa", "E"], ["Pena Voadora", "Pule um abismo com a pena", "comum", "asa", "E"], ["Bosque Perdido", "Atravesse o bosque sem se perder", "rara", "folha", "E"], ["Conchas", "Encontre 20 conchas secretas", "comum", "gema", "C"], ["Conchas Secretas", "Encontre as 50 conchas secretas", "lendaria", "gema", "C"], ["Peças de Coração", "Encontre as 32 peças de coração", "rara", "coracao", "C"], ["Bombas", "Obtenha as bombas", "comum", "bomba", "C"], ["Gancho", "Obtenha o gancho", "comum", "gancho", "C"], ["Arco", "Obtenha o arco", "comum", "arco", "C"], ["Chaveiro", "Abra 20 portas trancadas", "comum", "chave", "C"], ["Demolidor", "Abra 10 passagens com bombas", "comum", "bomba", "D"], ["Construtor de Masmorras", "Monte e conclua uma masmorra de câmaras", "rara", "bau", "D"], ["Intocável", "Conclua uma masmorra sem perder corações", "lendaria", "escudo", "D"], ["Jogo da Garra", "Ganhe 5 prêmios na máquina de garra", "rara", "moeda", "D"], ["Sem Morrer", "Termine o jogo sem nenhuma derrota", "lendaria", "coracao", "D"]]}, {"id": "smo", "title": "Super Mario Odyssey", "platform": "Switch", "theme": "postal", "crown": "Volta ao Mundo", "got": [1, 0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0, 0, 1, 0, 1], "selos": [["Partida", "Embarque na nave pela primeira vez", "comum", "mala", "H"], ["Primeiro Reino", "Conclua o primeiro reino", "comum", "mapa", "H"], ["Casamento Interrompido", "Termine a história principal", "lendaria", "casa", "H"], ["Lado Oculto", "Chegue ao reino escondido depois do final", "rara", "lua", "H"], ["Lado Mais Oculto", "Conclua o desafio final mais difícil", "lendaria", "lua", "H"], ["Volta para Casa", "Visite o reino do castelo", "rara", "casa", "H"], ["Turista", "Visite todos os reinos", "rara", "mala", "E"], ["Cartões-Postais", "Tire uma foto em cada reino", "rara", "mapa", "E"], ["Primeira Lua", "Pegue sua primeira lua", "comum", "lua", "E"], ["Cem Luas", "Pegue 100 luas", "comum", "lua", "E"], ["Quinhentas Luas", "Pegue 500 luas", "rara", "lua", "E"], ["999", "Pegue todas as luas", "lendaria", "lua", "E"], ["Moedas Regionais", "Junte todas as moedas de um reino", "comum", "moeda", "C"], ["Todas as Moedas", "Junte todas as moedas de todos os reinos", "lendaria", "moeda", "C"], ["Guarda-Roupa", "Compre 20 roupas", "rara", "chapeu", "C"], ["Coleção Completa", "Compre todas as roupas", "lendaria", "chapeu", "C"], ["Lembranças", "Compre um souvenir em cada reino", "rara", "bau", "C"], ["Adesivos", "Cole todos os adesivos na nave", "comum", "estrela", "C"], ["Capturas", "Controle 20 criaturas diferentes", "comum", "alvo", "D"], ["Todas as Capturas", "Controle todas as criaturas possíveis", "rara", "alvo", "D"], ["Corrida", "Vença uma corrida a pé num reino", "comum", "bota", "D"], ["Pular Corda", "Faça 100 pulos seguidos", "rara", "raio", "D"], ["Fotógrafo", "Use o modo foto 50 vezes", "comum", "mapa", "D"], ["Sem Dano", "Vença um chefe sem tomar dano", "rara", "escudo", "D"]]}, {"id": "sm64", "title": "Super Mario 64", "platform": "Switch · NSO", "theme": "retro", "crown": "Mestre das 120", "got": [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0], "selos": [["Primeira Estrela", "Pegue a primeira estrela", "comum", "estrela", "H"], ["Porão", "Abra a porta do porão", "comum", "chave", "H"], ["Primeiro Chefe", "Vença o primeiro confronto com o vilão", "comum", "armas", "H"], ["Segundo Chefe", "Vença o segundo confronto", "rara", "armas", "H"], ["Último Chefe", "Vença o confronto final", "lendaria", "armas", "H"], ["Topo do Castelo", "Chegue ao telhado do castelo", "lendaria", "casa", "H"], ["Turista do Castelo", "Uma estrela em cada um dos 15 cursos", "rara", "casa", "E"], ["Sala Secreta", "Encontre uma estrela escondida no castelo", "comum", "bau", "E"], ["Arco-íris", "Conclua o curso nas nuvens", "rara", "nuvem", "E"], ["Relógio", "Conclua o curso da torre do relógio", "rara", "alvo", "E"], ["Mergulho", "Conclua um curso subaquático", "comum", "peixe", "E"], ["Curso Completo", "Pegue as 7 estrelas de um curso", "comum", "estrela", "E"], ["Cinquenta", "Pegue 50 estrelas", "comum", "estrela", "C"], ["Setenta", "Pegue 70 estrelas", "rara", "estrela", "C"], ["120", "Pegue as 120 estrelas", "lendaria", "estrela", "C"], ["Cem Moedas", "Junte 100 moedas num curso", "comum", "moeda", "C"], ["Moedas em Todo Lugar", "Estrela de 100 moedas em todos os cursos", "lendaria", "moeda", "C"], ["Três Bonés", "Use os três bonés especiais", "rara", "chapeu", "C"], ["Asas Livres", "Voe por um curso inteiro", "comum", "asa", "D"], ["Corrida do Escorregador", "Desça o escorregador em menos de 21 s", "rara", "raio", "D"], ["Sem Pular", "Pegue uma estrela sem pular", "rara", "bota", "D"], ["Corrida Contra a Tartaruga", "Vença a corrida contra o rival veloz", "comum", "bandeira", "D"], ["Pulo Triplo", "Faça 10 pulos triplos seguidos", "comum", "raio", "D"], ["Sem Dano", "Vença um chefe sem perder energia", "rara", "escudo", "D"]]}, {"id": "mkw", "title": "Mario Kart World", "platform": "Switch 2", "theme": "pista", "crown": "Rei da Pista", "got": [1, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1], "selos": [["Largada", "Complete sua primeira corrida", "comum", "bandeira", "H"], ["Primeira Copa", "Vença uma copa", "comum", "trofeu", "H"], ["Todas as Copas", "Pegue troféu em todas as copas", "rara", "trofeu", "H"], ["Copa Perfeita", "Vença todas as corridas de uma copa", "rara", "trofeu", "H"], ["Volante de Ouro", "Vença todas as copas na dificuldade máxima", "lendaria", "volante", "H"], ["Rei da Eliminação", "Vença uma rodada de eliminação", "lendaria", "bandeira", "H"], ["Mundo Aberto", "Explore toda a região livre", "rara", "mapa", "E"], ["Estrada Longa", "Dirija 500 km somados", "comum", "volante", "E"], ["Ponte a Ponte", "Atravesse todas as pistas ligadas sem parar", "rara", "mapa", "E"], ["Fora do Asfalto", "Termine uma volta fora da pista principal", "comum", "montanha", "E"], ["Na Água", "Dirija 10 km sobre a água", "comum", "peixe", "E"], ["Céu Aberto", "Plane por 20 segundos seguidos", "comum", "asa", "E"], ["Garagem", "Desbloqueie 20 peças de kart", "comum", "chave", "C"], ["Garagem Completa", "Desbloqueie todas as peças", "lendaria", "chave", "C"], ["Pilotos", "Desbloqueie 20 pilotos", "rara", "chapeu", "C"], ["Moedas", "Junte 1000 moedas", "comum", "moeda", "C"], ["Dez Mil Moedas", "Junte 10000 moedas", "rara", "moeda", "C"], ["Fotos de Viagem", "Tire uma foto em cada região", "comum", "mapa", "C"], ["Turbo Perfeito", "Faça 10 turbos seguidos", "rara", "raio", "D"], ["Sem Bater", "Termine uma corrida sem colidir", "rara", "escudo", "D"], ["Contra o Relógio", "Bata um tempo-fantasma oficial", "lendaria", "alvo", "D"], ["De Último a Primeiro", "Vença uma corrida largando em último", "rara", "bandeira", "D"], ["Itens Zero", "Vença sem usar itens", "lendaria", "escudo", "D"], ["Drift Longo", "Mantenha um drift por 5 segundos", "comum", "volante", "D"]]}, {"id": "dkb", "title": "Donkey Kong Bananza", "platform": "Switch 2", "theme": "selva", "crown": "Rei da Escavação", "got": [1, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0], "selos": [["Queda no Subsolo", "Desça para a primeira camada", "comum", "montanha", "H"], ["Nova Amiga", "Conheça sua companheira de viagem", "comum", "casa", "H"], ["Primeira Transformação", "Desperte sua primeira transformação", "rara", "raio", "H"], ["Todas as Transformações", "Desperte todas as transformações", "lendaria", "raio", "H"], ["Núcleo", "Chegue à camada mais funda", "lendaria", "gema", "H"], ["Chefe das Profundezas", "Derrote o chefe final", "lendaria", "armas", "H"], ["Primeira Escavação", "Cave seu primeiro túnel", "comum", "picareta", "E"], ["Camadas", "Explore 5 camadas", "comum", "mapa", "E"], ["Todas as Camadas", "Explore todas as camadas", "rara", "mapa", "E"], ["Demolidor", "Derrube uma parede inteira", "comum", "bomba", "E"], ["Cratera", "Abra um buraco do tamanho de uma casa", "rara", "bomba", "E"], ["Escalador", "Suba pela parede mais alta de uma camada", "comum", "montanha", "E"], ["Caçador de Gemas", "Encontre 50 gemas", "comum", "gema", "C"], ["Coleção de Gemas", "Encontre 500 gemas", "rara", "gema", "C"], ["Fósseis", "Encontre 20 fósseis", "comum", "pegada", "C"], ["Todos os Fósseis", "Encontre todos os fósseis", "lendaria", "pegada", "C"], ["Roupas", "Compre 10 roupas", "comum", "chapeu", "C"], ["Baús Escondidos", "Abra 30 baús", "rara", "bau", "C"], ["Sem Escavar", "Conclua um desafio sem quebrar o chão", "rara", "bota", "D"], ["Corrida Subterrânea", "Atravesse uma camada em menos de 5 min", "rara", "raio", "D"], ["Mestre da Destruição", "Destrua 10000 blocos", "lendaria", "picareta", "D"], ["Sem Dano", "Vença um chefe sem tomar dano", "rara", "escudo", "D"], ["Alvo Certo", "Acerte 20 alvos arremessando pedaços de terreno", "comum", "alvo", "D"], ["Cristal Intacto", "Leve um cristal frágil até o fim sem quebrar", "comum", "gema", "D"]]}, {"id": "mdr", "title": "Metroid Dread", "platform": "Switch", "theme": "neon", "crown": "Missão Cumprida", "got": [1, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 0], "selos": [["Pouso", "Chegue ao planeta", "comum", "raio", "H"], ["Primeira Perseguição", "Escape da primeira máquina caçadora", "comum", "bota", "H"], ["Todas as Máquinas", "Destrua todas as máquinas caçadoras", "lendaria", "alvo", "H"], ["Primeiro Chefe", "Derrote o primeiro chefe", "comum", "armas", "H"], ["Fuga do Planeta", "Termine a história", "lendaria", "raio", "H"], ["Final Rápido", "Termine o jogo em menos de 4 horas", "lendaria", "bandeira", "H"], ["Primeira Área", "Explore toda a primeira região", "comum", "mapa", "E"], ["Mapa 100%", "Revele todas as salas", "rara", "mapa", "E"], ["Teleporte", "Use todas as estações de transporte", "comum", "raio", "E"], ["Atalho Secreto", "Encontre uma passagem escondida", "comum", "chave", "E"], ["Fundo do Poço", "Chegue à sala mais funda", "rara", "montanha", "E"], ["Explorador Total", "Visite todas as regiões", "rara", "mapa", "E"], ["Primeiro Upgrade", "Encontre sua primeira melhoria", "comum", "bateria", "C"], ["Tanques de Energia", "Encontre todos os tanques de energia", "lendaria", "bateria", "C"], ["Tanques de Míssil", "Encontre todos os tanques de míssil", "rara", "bateria", "C"], ["Itens 100%", "Colete todos os itens", "lendaria", "bau", "C"], ["Bombas", "Obtenha as bombas", "comum", "bomba", "C"], ["Gancho de Energia", "Obtenha o gancho", "comum", "gancho", "C"], ["Caçadora", "Derrote 500 inimigos", "comum", "alvo", "D"], ["Fuga Perfeita", "Escape de uma perseguição sem ser pega", "rara", "raio", "D"], ["Contra-ataque", "Faça 50 contra-ataques", "rara", "escudo", "D"], ["Sem Dano", "Vença um chefe sem tomar dano", "lendaria", "escudo", "D"], ["Modo Difícil", "Termine no modo difícil", "rara", "armas", "D"], ["Itens Mínimos", "Termine com menos de 15% dos itens", "rara", "bateria", "D"]]}, {"id": "acnh", "title": "Animal Crossing: New Horizons", "platform": "Switch", "theme": "aconchego", "crown": "Ilha dos Sonhos", "got": [1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 1, 0, 1, 0], "selos": [["Barraca", "Monte sua barraca na ilha", "comum", "casa", "H"], ["Primeira Casa", "Troque a barraca por uma casa", "comum", "casa", "H"], ["Casa Quitada", "Quite todos os empréstimos", "lendaria", "moeda", "H"], ["Loja Aberta", "Ajude a abrir a loja da ilha", "comum", "bau", "H"], ["Museu Aberto", "Doe o suficiente para abrir o museu", "rara", "bau", "H"], ["Ilha 5 Estrelas", "Alcance a nota máxima da ilha", "lendaria", "estrela", "H"], ["Ilha Vizinha", "Visite 10 ilhas misteriosas", "comum", "mala", "E"], ["Terraformador", "Mude o relevo da ilha", "rara", "picareta", "E"], ["Pontes", "Construa 3 pontes", "comum", "chave", "E"], ["Escadas", "Construa 3 escadas", "comum", "montanha", "E"], ["Mergulho", "Mergulhe no mar pela primeira vez", "comum", "peixe", "E"], ["Céu Estrelado", "Faça um pedido para uma estrela cadente", "comum", "estrela", "E"], ["Pescador da Ilha", "Pesque 50 peixes", "comum", "peixe", "C"], ["Todos os Peixes", "Doe todos os peixes ao museu", "lendaria", "peixe", "C"], ["Colecionador de Insetos", "Capture 40 insetos diferentes", "rara", "borboleta", "C"], ["Todos os Insetos", "Doe todos os insetos ao museu", "lendaria", "borboleta", "C"], ["Paleontólogo", "Doe todos os fósseis", "rara", "pegada", "C"], ["Museu Completo", "Complete todas as alas do museu", "lendaria", "bau", "C"], ["Jardineiro", "Cultive flores de todas as cores", "rara", "flor", "D"], ["Dinheiro em Árvore", "Plante uma árvore de dinheiro", "comum", "moeda", "D"], ["Receitas", "Aprenda 100 receitas de faça-você-mesmo", "rara", "panela", "D"], ["Vizinho Querido", "Torne-se melhor amigo de um vizinho", "rara", "coracao", "D"], ["Mercado de Nabos", "Venda nabos com lucro", "comum", "moeda", "D"], ["Fotógrafo", "Tire 50 fotos na ilha", "comum", "mapa", "D"]]}];
var CATS = [['H', 'História'], ['E', 'Exploração'], ['C', 'Coleção'], ['D', 'Desafio']];

var THEME_UI = {
  campo: { name: 'diário de viagem', bg: '#F1E6CC', pattern: 'repeating-linear-gradient(0deg, rgba(120,96,56,.08) 0px, rgba(120,96,56,.08) 1px, transparent 1px, transparent 34px)', patternSize: 'auto', ink: '#2E2A22', sub: '#5E5240', accent: '#D9692A', accentText: '#A24A12', onAccent: '#FFFFFF', track: '#DCCDA8', panel: 'rgba(255,248,230,.7)', panelBorder: '#CDBE98', font: 'Fraunces, Georgia, serif', toastBg: '#F1E6CC', toastInk: '#2E2A22', toastSub: '#5E5240', toastAccent: '#2F6C9C', raysColor: 'rgba(217,105,42,.16)' },
  ceu: { name: 'ruínas nas nuvens', bg: '#0F2A2B', pattern: 'radial-gradient(circle at 85% 0%, rgba(46,156,136,.35), transparent 55%)', patternSize: 'auto', ink: '#EAFBF6', sub: '#A3CDC5', accent: '#E0A23A', accentText: '#F0BE63', onAccent: '#1B1405', track: '#1F4646', panel: 'rgba(255,255,255,.05)', panelBorder: '#2F6662', font: "'Space Grotesk', Inter, sans-serif", toastBg: '#E6FFF6', toastInk: '#0F2A2B', toastSub: '#3F6B65', toastAccent: '#1D6E62', raysColor: 'rgba(46,156,136,.18)' },
  noite: { name: 'canção da noite', bg: '#141633', pattern: 'radial-gradient(rgba(255,255,255,.35) 1px, transparent 1.5px)', patternSize: '34px 34px', ink: '#ECE9FF', sub: '#ADAAD9', accent: '#B987FF', accentText: '#C9A6FF', onAccent: '#1A0F33', track: '#2A2D5C', panel: 'rgba(255,255,255,.05)', panelBorder: '#3D4080', font: 'Fraunces, Georgia, serif', toastBg: '#ECE9FF', toastInk: '#141633', toastSub: '#4A4780', toastAccent: '#6A2E9C', raysColor: 'rgba(185,135,255,.16)' },
  brinquedo: { name: 'ilha de brinquedo', bg: '#F3EFE3', pattern: 'radial-gradient(rgba(61,143,209,.18) 2px, transparent 2.5px)', patternSize: '28px 28px', ink: '#3A3530', sub: '#6A6252', accent: '#E8705C', accentText: '#B4442F', onAccent: '#FFFFFF', track: '#E0D9C6', panel: 'rgba(255,255,255,.65)', panelBorder: '#D4CBB3', font: "'Space Grotesk', Inter, sans-serif", toastBg: '#FFFFFF', toastInk: '#3A3530', toastSub: '#6A6252', toastAccent: '#2D72AD', raysColor: 'rgba(232,112,92,.16)' },
  postal: { name: 'cartões-postais', bg: '#FDF3E1', pattern: 'repeating-linear-gradient(45deg, rgba(232,70,63,.06) 0 14px, rgba(58,111,224,.06) 14px 28px, transparent 28px 56px)', patternSize: 'auto', ink: '#2B2B2B', sub: '#6A5A44', accent: '#E8463F', accentText: '#B52A24', onAccent: '#FFFFFF', track: '#EADFC8', panel: 'rgba(255,255,255,.6)', panelBorder: '#E0CFAE', font: 'Fraunces, Georgia, serif', toastBg: '#FFFDF5', toastInk: '#2B2B2B', toastSub: '#6A5A44', toastAccent: '#2B58C0', raysColor: 'rgba(232,70,63,.15)' },
  retro: { name: 'castelo de blocos', bg: '#1D2266', pattern: 'conic-gradient(rgba(255,255,255,.05) 0 25%, transparent 0 50%, rgba(255,255,255,.05) 0 75%, transparent 0)', patternSize: '48px 48px', ink: '#FFFFFF', sub: '#BEC4FF', accent: '#F2B705', accentText: '#FFD24D', onAccent: '#1D1600', track: '#2E3590', panel: 'rgba(255,255,255,.06)', panelBorder: '#3B43A8', font: "'Space Grotesk', Inter, sans-serif", toastBg: '#FFFFFF', toastInk: '#1D2266', toastSub: '#4A50A0', toastAccent: '#1D4FC4', raysColor: 'rgba(242,183,5,.16)' },
  pista: { name: 'linha de chegada', bg: '#161616', pattern: 'linear-gradient(90deg, transparent 0 96%, rgba(255,255,255,.04) 96%)', patternSize: '60px 60px', ink: '#FFFFFF', sub: '#ABABAB', accent: '#F2601A', accentText: '#FF8A4D', onAccent: '#FFFFFF', track: '#2E2E2E', panel: 'rgba(255,255,255,.05)', panelBorder: '#3A3A3A', font: "'Space Grotesk', Inter, sans-serif", toastBg: '#FFFFFF', toastInk: '#161616', toastSub: '#555555', toastAccent: '#B33F06', raysColor: 'rgba(242,96,26,.16)' },
  selva: { name: 'camadas da selva', bg: '#2A1E14', pattern: 'radial-gradient(circle at 15% 100%, rgba(142,63,209,.35), transparent 50%)', patternSize: 'auto', ink: '#FFF0CF', sub: '#D3BC98', accent: '#C58BFF', accentText: '#D3A6FF', onAccent: '#1E0F2E', track: '#47331F', panel: 'rgba(255,240,207,.05)', panelBorder: '#5E4528', font: 'Fraunces, Georgia, serif', toastBg: '#FFF0CF', toastInk: '#2A1E14', toastSub: '#6B5235', toastAccent: '#6A2BA8', raysColor: 'rgba(197,139,255,.16)' },
  neon: { name: 'sinal alienígena', bg: '#070B12', pattern: 'linear-gradient(rgba(143,247,255,.06) 1px, transparent 1px), linear-gradient(90deg, rgba(143,247,255,.06) 1px, transparent 1px)', patternSize: '32px 32px', ink: '#DFFBFF', sub: '#86BAC4', accent: '#8FF7FF', accentText: '#8FF7FF', onAccent: '#04161A', track: '#12232B', panel: 'rgba(143,247,255,.04)', panelBorder: '#1E4250', font: "'Space Grotesk', Inter, sans-serif", toastBg: '#0C1620', toastInk: '#DFFBFF', toastSub: '#86BAC4', toastAccent: '#FF8A5C', raysColor: 'rgba(143,247,255,.12)' },
  aurora: { name: 'céu da aurora', bg: '#F6EDE3', pattern: 'radial-gradient(circle at 90% 0%, rgba(122,85,209,.22), transparent 55%), radial-gradient(circle at 0% 100%, rgba(224,165,58,.18), transparent 50%)', patternSize: 'auto', ink: '#2E2A3A', sub: '#5E5670', accent: '#7A55D1', accentText: '#5A3AAE', onAccent: '#FFFFFF', track: '#E4D8EA', panel: 'rgba(255,248,236,.7)', panelBorder: '#D8C8DE', font: 'Fraunces, Georgia, serif', toastBg: '#FFF8EC', toastInk: '#2E2A3A', toastSub: '#5E5670', toastAccent: '#2E5BB8', raysColor: 'rgba(122,85,209,.16)' },
  aconchego: { name: 'diário da ilha', bg: '#E9F3DF', pattern: 'radial-gradient(rgba(98,181,86,.22) 2px, transparent 2.5px)', patternSize: '26px 26px', ink: '#2F3A2A', sub: '#5D6B52', accent: '#E67FAE', accentText: '#A83F70', onAccent: '#2A0E1C', track: '#D2E3C2', panel: 'rgba(255,251,239,.7)', panelBorder: '#C7D9B4', font: 'Fraunces, Georgia, serif', toastBg: '#FFFBEF', toastInk: '#2F3A2A', toastSub: '#5D6B52', toastAccent: '#2E7AB0', raysColor: 'rgba(230,127,174,.16)' }
};
var TIER = { comum: ['Comum', 15], rara: ['Rara', 30], lendaria: ['Lendária', 90] };


  var api = { medal: medal, medalColors: medalColors, EMBLEMS: EMBLEMS, EMBLEM_NAMES: EMBLEM_NAMES };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TrofeusSelo = api;
})(typeof window !== 'undefined' ? window : globalThis);
