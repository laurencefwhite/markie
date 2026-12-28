(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MarkieSchemes = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  // Each level: [Word numFmt, Word lvlText, hanging indent in twips (optional)]
  const HEADING_SCHEMES = {
    legal: {
      label: '1 / 1.1 / 1.1.1',
      levels: [
        ['decimal', '%1'], ['decimal', '%1.%2'], ['decimal', '%1.%2.%3'],
        ['decimal', '%1.%2.%3.%4'], ['decimal', '%1.%2.%3.%4.%5'], ['decimal', '%1.%2.%3.%4.%5.%6', 1134]
      ]
    },
    legalDot: {
      label: '1. / 1.1. / 1.1.1.',
      levels: [
        ['decimal', '%1.'], ['decimal', '%1.%2.'], ['decimal', '%1.%2.%3.'],
        ['decimal', '%1.%2.%3.%4.'], ['decimal', '%1.%2.%3.%4.%5.', 1134], ['decimal', '%1.%2.%3.%4.%5.%6.', 1134]
      ]
    },
    part: {
      label: 'Part 1 / 1.1 / 1.1.1',
      levels: [
        ['decimal', 'Part %1', 1134], ['decimal', '%1.%2'], ['decimal', '%1.%2.%3'],
        ['decimal', '%1.%2.%3.%4'], ['decimal', '%1.%2.%3.%4.%5'], ['decimal', '%1.%2.%3.%4.%5.%6', 1134]
      ]
    },
    outline: {
      label: 'I. / A. / 1. / (a) / (i)',
      levels: [
        ['upperRoman', '%1.'], ['upperLetter', '%2.'], ['decimal', '%3.'],
        ['lowerLetter', '(%4)'], ['lowerRoman', '(%5)'], ['decimal', '%6)']
      ]
    },
    template: { label: 'Template default', levels: null },
    none: { label: 'No numbering', levels: [] }
  };

  const PARA_SCHEMES = {
    plain: {
      label: '1 / (a) / (i) / (A)',
      levels: [['decimal', '%1'], ['lowerLetter', '(%2)'], ['lowerRoman', '(%3)'], ['upperLetter', '(%4)']]
    },
    dot: {
      label: '1. / (a) / (i) / (A)',
      levels: [['decimal', '%1.'], ['lowerLetter', '(%2)'], ['lowerRoman', '(%3)'], ['upperLetter', '(%4)']]
    },
    square: {
      label: '[1] / (a) / (i) / (A)',
      levels: [['decimal', '[%1]'], ['lowerLetter', '(%2)'], ['lowerRoman', '(%3)'], ['upperLetter', '(%4)']]
    },
    letters: {
      label: '1. / a. / i. / A.',
      levels: [['decimal', '%1.'], ['lowerLetter', '%2.'], ['lowerRoman', '%3.'], ['upperLetter', '%4.']]
    },
    parens: {
      label: '1) / a) / i) / A)',
      levels: [['decimal', '%1)'], ['lowerLetter', '%2)'], ['lowerRoman', '%3)'], ['upperLetter', '%4)']]
    }
  };

  const FONTS = [
    'Template default', 'Georgia', 'Calibri', 'Aptos', 'Arial', 'Times New Roman',
    'Cambria', 'Garamond', 'Book Antiqua', 'Palatino Linotype', 'Segoe UI', 'Verdana'
  ];

  const CSS_FMT = {
    decimal: 'decimal', lowerLetter: 'lower-alpha', upperLetter: 'upper-alpha',
    lowerRoman: 'lower-roman', upperRoman: 'upper-roman'
  };

  // Turns a Word lvlText such as "(%2)" into a CSS content value using named counters.
  function cssContent(lvlText, levels, counterPrefix) {
    const parts = lvlText.split(/%(\d)/);
    return parts.map((p, i) => {
      if (i % 2 === 0) return p ? JSON.stringify(p) : '';
      const n = Number(p);
      return `counter(${counterPrefix}${n}, ${CSS_FMT[levels[n - 1][0]]})`;
    }).filter(Boolean).join(' ') + ' "\\00a0\\00a0"';
  }

  return { HEADING_SCHEMES, PARA_SCHEMES, FONTS, cssContent };
});
