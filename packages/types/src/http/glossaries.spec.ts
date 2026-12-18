import { describe, expect, it } from 'vitest';
import { filterGlossaryItems } from './glossaries.js';

const items = [
  { id: 'first', original: 'Tiếng Việt', translation: 'Vietnamese' },
  { id: 'second', original: 'map', translation: 'Bản đồ' },
  { id: 'third', original: '会议', translation: 'Meeting' },
  { id: 'fourth', original: 'Cửa hàng'.normalize('NFD'), translation: 'Store' },
];

describe('filterGlossaryItems', () => {
  it('finds stacked Vietnamese accents from a trimmed, unaccented query', () => {
    expect(filterGlossaryItems(items, '  TIENG  ')).toEqual([items[0]]);
  });

  it('finds a translation containing đ without diacritics in the query', () => {
    expect(filterGlossaryItems(items, 'ban do')).toEqual([items[1]]);
  });

  it('matches pasted whitespace variants without changing the displayed term', () => {
    const terms = [
      { original: 'Tiếng\u00a0Việt', translation: 'Vietnamese' },
      { original: 'map', translation: 'Bản  đồ' },
      { original: 'Cửa hàng', translation: 'Store' },
      { original: 'Tiếng-Việt', translation: 'Hyphenated' },
    ];

    expect(filterGlossaryItems(terms, 'tieng viet')).toEqual([terms[0]]);
    expect(filterGlossaryItems(terms, '  tiếng\nViệt  ')).toEqual([terms[0]]);
    expect(filterGlossaryItems(terms, 'ban\t do')).toEqual([terms[1]]);
    expect(filterGlossaryItems(terms, 'CUA\u202fHANG')).toEqual([terms[2]]);
    expect(filterGlossaryItems(terms, 'tieng-viet')).toEqual([terms[3]]);
    expect(terms[0]?.original).toBe('Tiếng\u00a0Việt');
    expect(terms[1]?.translation).toBe('Bản  đồ');
  });

  it('matches composed and decomposed forms in either direction', () => {
    expect(filterGlossaryItems(items, 'Tiếng'.normalize('NFD'))).toEqual([items[0]]);
    expect(filterGlossaryItems(items, 'Cửa hàng')).toEqual([items[3]]);
  });

  it('does not treat unvoiced kana as a prefix of voiced kana', () => {
    const kana = [
      { original: 'か', translation: 'plain' },
      { original: 'map', translation: 'が' },
    ];
    expect(filterGlossaryItems(kana, 'か')).toEqual([kana[0]]);
    expect(filterGlossaryItems(kana, 'か\u3099')).toEqual([kana[1]]);
  });

  it('keeps a Hangul final consonant as part of its syllable', () => {
    const hangul = [
      { original: '가게', translation: 'Store' },
      { original: '각', translation: 'Each' },
    ];
    expect(filterGlossaryItems(hangul, '가')).toEqual([hangul[0]]);
    expect(filterGlossaryItems(hangul, '각'.normalize('NFD'))).toEqual([hangul[1]]);
  });

  it('preserves Chinese and English matching, order, and display text', () => {
    expect(filterGlossaryItems(items, '会')).toEqual([items[2]]);
    expect(filterGlossaryItems(items, 'MEET')).toEqual([items[2]]);
    expect(filterGlossaryItems(items, ' ')).toBe(items);
    expect(filterGlossaryItems(items, 'missing')).toEqual([]);
    expect(items[0]?.original).toBe('Tiếng Việt');
  });
});
