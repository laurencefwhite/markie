(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MarkieHighlights = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // The five highlight colours of the Microsoft Edge PDF reader, as Edge writes them to a PDF
  // (read from a file highlighted in Edge on 28/12/2026).
  // rgb: colour of the PDF annotation and the editor swatch; word: the Word highlight it exports as.
  const COLOURS = {
    yellow: { label: 'Yellow', rgb: '#FFF066', word: 'yellow' },
    green: { label: 'Green', rgb: '#7DF066', word: 'green' },
    blue: { label: 'Light blue', rgb: '#8FDEF9', word: 'cyan' },
    pink: { label: 'Pink', rgb: '#F799D1', word: 'magenta' },
    red: { label: 'Red', rgb: '#EB4949', word: 'red' }
  };
  const NAMES = Object.keys(COLOURS);

  // Word's 16 highlight colours -> the nearest of the five. White and "none" are no highlight.
  const FROM_WORD = {
    yellow: 'yellow', darkYellow: 'yellow', green: 'green', darkGreen: 'green',
    cyan: 'blue', darkCyan: 'blue', blue: 'blue', darkBlue: 'blue',
    magenta: 'pink', darkMagenta: 'pink', red: 'red', darkRed: 'red',
    lightGray: 'yellow', darkGray: 'yellow', black: 'yellow'
  };

  function hexToRgb(hex) {
    const n = parseInt(hex.replace('#', ''), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function hue([r, g, b]) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    if (max - min < 1) return null;
    const d = max - min;
    const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return (h * 60 + 360) % 360;
  }

  // Nearest of the five by hue, for PDF annotations of any colour ([r, g, b], 0-255).
  // Greys have no hue and come in as yellow.
  function nearest(rgb) {
    const h = hue(rgb);
    const max = Math.max(...rgb);
    if (h === null || (max - Math.min(...rgb)) / (max || 1) < 0.12) return 'yellow';
    let best = 'yellow';
    let bestDist = 361;
    for (const name of NAMES) {
      const d = Math.abs(hue(hexToRgb(COLOURS[name].rgb)) - h);
      const dist = Math.min(d, 360 - d);
      if (dist < bestDist) { best = name; bestDist = dist; }
    }
    return best;
  }

  return { COLOURS, NAMES, FROM_WORD, hexToRgb, nearest };
});
