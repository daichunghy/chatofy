import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createTranslator, en, vi as viMessages } from '@chatofy/i18n';
import type { Conversation, ConversationTurn, MinutesContent } from '@chatofy/types';
import {
  canExportSrt,
  escapeMarkdown,
  srtTimestamp,
  transcriptMarkdown,
  transcriptSrt,
  transcriptText,
} from './conversation-export.ts';
import { exportFilename, recordingExtension, slugify } from './conversation-export-filename.ts';
import { turnTranslations } from './conversation-export-turns.ts';

const t = createTranslator(en);

function turn(over: Partial<ConversationTurn> = {}): ConversationTurn {
  return {
    position: 0,
    speakerRole: 'speaker_a',
    speakerLabel: null,
    sourceText: 'Xin chào, tôi muốn đặt bàn.',
    displayText: null,
    sourceLanguages: ['vi'],
    translations: { en: 'Hello, I would like to book a table.' },
    offsetMs: 0,
    ...over,
  };
}

function conversation(over: Partial<Conversation> = {}): Conversation {
  return {
    conversationId: 'c-1',
    languages: ['vi', 'en'],
    startedAt: '2026-11-12T07:58:00.000Z',
    endedAt: '2026-11-12T07:59:00.000Z',
    turnCount: 2,
    preview: 'Xin chào',
    hasMinutes: false,
    pausedMs: 0,
    title: 'Đặt bàn nhà hàng',
    kind: 'two-way',
    hasRecording: true,
    speakerCount: 2,
    speakers: [],
    audioOffsetMs: null,
    audioDurationMs: null,
    turns: [
      turn(),
      turn({
        position: 1,
        speakerRole: 'speaker_b',
        sourceText: 'Of course. What time?',
        sourceLanguages: ['en'],
        translations: { vi: 'Dĩ nhiên. Mấy giờ?' },
        offsetMs: 6_000,
      }),
    ],
    ...over,
  };
}

const MINUTES: MinutesContent = {
  status: 'ready',
  summary: 'A table for four.',
  keyPoints: ['Four people'],
  decisions: [],
  actionItems: [],
  generatedAt: '2026-11-12T08:00:00.000Z',
  model: 'test',
};

describe('the text export', () => {
  it('heads the file with the title and the pair, then each stamped turn', () => {
    const text = transcriptText(conversation(), t, 'en');
    const [title, meta] = text.split('\n');
    assert.equal(title, 'Đặt bàn nhà hàng');
    assert.match(meta ?? '', /Nov 12, 2026 · .+ · Vietnamese ⇆ English$/);
    assert.ok(
      text.includes(
        [
          '[0:00] Speaker A',
          'Xin chào, tôi muốn đặt bàn.',
          '→ Hello, I would like to book a table.',
          '',
          '[0:06] Speaker B',
          'Of course. What time?',
          '→ Dĩ nhiên. Mấy giờ?',
        ].join('\n'),
      ),
    );
    assert.ok(text.endsWith('?\n'));
  });

  it('shifts stamps by the recording offset and omits a stamp nothing measured', () => {
    assert.ok(
      transcriptText(conversation({ audioOffsetMs: 1_400 }), t, 'en').includes('[0:04] Speaker B'),
    );
    const untimed = transcriptText(conversation({ turns: [turn({ offsetMs: null })] }), t, 'en');
    assert.ok(untimed.includes('\nSpeaker A\nXin chào'));
  });

  it('localizes the speaker fallback', () => {
    const vi = createTranslator(viMessages);
    assert.ok(transcriptText(conversation(), vi, 'vi').includes('[0:00] Người nói A\n'));
  });

  it('lists every translation, the displayed one first, dropping echoes', () => {
    assert.deepEqual(
      turnTranslations(turn({ translations: { en: 'One', zh: '一' } }), ['vi', 'en']),
      ['One', '一'],
    );
    assert.deepEqual(
      turnTranslations(turn({ translations: { en: 'One', vi: 'Một' } }), ['vi', 'en']),
      ['One'],
    );
  });
});

describe('the Markdown export', () => {
  it('escapes what was said and appends ready minutes under their own heading', () => {
    const md = transcriptMarkdown(conversation({ title: '# Plan' }), t, 'en', MINUTES);
    assert.ok(md.startsWith('# \\# Plan\n'));
    assert.ok(md.includes('## Transcript'));
    assert.ok(md.includes('**0:00 · Speaker A**  \nXin chào, tôi muốn đặt bàn.\n> Hello'));
    assert.ok(md.includes('## Minutes\n\n### Summary\nA table for four.'));
  });

  it('makes block markers and inline markers inert', () => {
    assert.equal(escapeMarkdown('1. first *bold*'), '1\\. first \\*bold\\*');
    assert.equal(escapeMarkdown('- item'), '\\- item');
  });
});

describe('the subtitle export', () => {
  it('cuts one cue per turn, on the recording clock, with CRLF line ends', () => {
    const srt = transcriptSrt(conversation());
    assert.ok(srt.startsWith('1\r\n00:00:00,000 --> 00:00:06,000\r\nXin chào'));
    assert.ok(srt.includes('2\r\n00:00:06,000 --> 00:01:00,000\r\nOf course.'));
  });

  it('is unavailable when a turn has no time', () => {
    const untimed = conversation({ turns: [turn({ offsetMs: null })] });
    assert.equal(canExportSrt(untimed), false);
    assert.throws(() => transcriptSrt(untimed));
  });

  it('does not offer or write an empty SubRip file', () => {
    for (const turns of [[], [turn({ sourceText: '  ', translations: {}, offsetMs: null })]]) {
      const c = conversation({ turns });
      assert.equal(canExportSrt(c), false);
      assert.throws(() => transcriptSrt(c), /At least one non-empty turn/);
    }
  });

  it('writes the SubRip timestamp', () => {
    assert.equal(srtTimestamp(3_723_045), '01:02:03,045');
  });
});

describe('file names', () => {
  it('slugs the title and dates the file', () => {
    assert.equal(slugify('Đặt bàn nhà hàng'), 'dat-ban-nha-hang');
    assert.equal(slugify(null), 'conversation');
    assert.match(exportFilename(conversation(), 'txt'), /^dat-ban-nha-hang-2026-11-1[12]\.txt$/);
  });

  it('names a recording by the type the API answered with', () => {
    assert.equal(recordingExtension('audio/webm;codecs=opus'), 'webm');
    assert.equal(recordingExtension('audio/mp4'), 'm4a');
    assert.equal(recordingExtension('audio/ogg'), 'ogg');
  });
});
