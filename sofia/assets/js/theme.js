(function (root, factory) {
  'use strict';
  // Single JS palette for the "Warm Spring" theme. Loaded first in the browser
  // (window.SOFIA_THEME) and require()-able from Node so mapper.js and its
  // tests share the same values. CSS counterparts live in :root (app.css) and
  // the Tailwind config (index.html) -- keep the three in sync.
  var theme = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = theme;
  if (root) root.SOFIA_THEME = theme;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  // Chart categorical order (validated for CVD adjacency). Fixed order, never
  // cycled: a series keeps the color of its entity; anything beyond the sixth
  // entity folds into the neutral `other`.
  var categorical = ['#00968A', '#E0701F', '#6577D4', '#D9475C', '#B98500', '#9B59B6'];

  var theme = {
    brand: '#00968A',
    brandDeep: '#0F6E68',
    brandSoft: '#E3F4F1',
    brandLine: '#BFE5E0',

    // Neutrals. Text always uses ink / inkSoft / inkMute, never a series color.
    bg: '#F7F5F0',
    panel: '#FFFFFF',
    ink: '#2A2520',
    inkSoft: '#5C544B',
    inkMute: '#9A9086',
    line: '#E7E1D6',
    lineStrong: '#D5CDBF',

    categorical: categorical,
    other: '#9A9086',

    // Status (semaforo). Reserved: never used as series colors, always shown
    // next to their label.
    status: {
      info: { color: '#3F72AF', soft: '#E6EEF8' },
      ok: { color: '#2E8B57', soft: '#E4F3EA' },
      warn: { color: '#B07A00', soft: '#FBF0D6' },
      bad: { color: '#C0392B', soft: '#F9E3E0' }
    },

    // Series color follows the entity, not its rank.
    accion: {
      REALIZAR: categorical[0],
      'ENTREGA FINAL': categorical[1],
      CIERRE: categorical[2],
      'REVISION CALIDAD': categorical[3],
      'REVISION DEV': categorical[4],
      'REVISION SOLUCION': categorical[5]
    },
    nivel: { primer: categorical[2], segundo: categorical[5] },
    // Proceso cards are not chart series: neutral/brand accents only.
    proceso: { Mantenimiento: '#0F6E68', 'Implementación': '#5C544B' },
    stats: { promedio: categorical[0], recuento: categorical[2] }
  };

  // Resolve an accion color, folding unknown acciones into the neutral.
  theme.accionColor = function (accion) {
    return theme.accion[accion] || theme.other;
  };

  return theme;
});
