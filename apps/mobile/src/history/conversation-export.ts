/**
 * A stored conversation as plain text, Markdown and subtitles — web's three export
 * formats, character for character, so a file made on a phone is the file web makes.
 * Pure: a conversation, a translator and a locale in, a string out.
 */

import type { Translate } from '@chatofy/i18n';
import type { Conversation, ConversationTurn, MinutesContent } from '@chatofy/types';
import { minutesMarkdown } from '../minutes/minutes-markdown.ts';
import { activeDurationMs, speakerName } from './conversation-formatting.ts';
import {
  exportMetaLine,
  exportTitle,
  exportTurns,
  textLines,
  turnStart,
  turnText,
  turnTranslations,
} from './conversation-export-turns.ts';
import { formatOffset } from './transcript-time.ts';

/** The `.txt` export, and also what Copy transcript and Share put out. */
export function transcriptText(conversation: Conversation, t: Translate, locale: string): string {
  const lines = [exportTitle(conversation, t), exportMetaLine(conversation, t, locale), ''];
  for (const turn of exportTurns(conversation)) {
    const at = turnStart(turn, conversation);
    const speaker = speakerName(turn, t);
    lines.push(at === null ? speaker : `[${formatOffset(at)}] ${speaker}`);
    lines.push(...textLines(turnText(turn)));
    // Every line of a translation carries the arrow, so a multi-line one still reads
    // as one rendering rather than as a translation followed by source text.
    for (const translation of turnTranslations(turn, conversation.languages)) {
      lines.push(...textLines(translation).map((line) => `→ ${line}`));
    }
    lines.push('');
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/**
 * Text a reader typed or spoke, made inert in Markdown: inline markers are
 * backslash-escaped, and so is a block marker opening the line, so a title "# Plan"
 * or a turn "1. first" renders as written.
 */
export function escapeMarkdown(line: string): string {
  return line
    .replace(/[\\`*_~<[\]]/g, '\\$&')
    .replace(/^(\s*)([#>+=-])/, '$1\\$2')
    .replace(/^(\s*\d+)([.)])/, '$1\\$2');
}

/**
 * The `.md` export: the same transcript, plus the minutes when they are ready. Lines
 * end in two spaces (a hard break) wherever the next belongs to the same turn, and
 * every line of the translations is quoted.
 */
export function transcriptMarkdown(
  conversation: Conversation,
  t: Translate,
  locale: string,
  minutes: MinutesContent | null = null,
): string {
  const lines = [
    `# ${escapeMarkdown(exportTitle(conversation, t))}`,
    '',
    `_${exportMetaLine(conversation, t, locale)}_`,
    '',
    `## ${t('common.transcript')}`,
    '',
  ];
  for (const turn of exportTurns(conversation)) {
    const at = turnStart(turn, conversation);
    const speaker = escapeMarkdown(speakerName(turn, t));
    const source = textLines(turnText(turn)).map(escapeMarkdown);
    const quoted = turnTranslations(turn, conversation.languages)
      .flatMap(textLines)
      .map((line) => `> ${escapeMarkdown(line)}`);
    const block = [`**${at === null ? speaker : `${formatOffset(at)} · ${speaker}`}**`, ...source];
    lines.push(...block.map((line, index) => (index < block.length - 1 ? `${line}  ` : line)));
    lines.push(...quoted.map((line, index) => (index < quoted.length - 1 ? `${line}  ` : line)));
    lines.push('');
  }
  if (minutes?.status === 'ready') {
    lines.push(minutesMarkdown(minutes, t, { depth: 2, title: t('web.history.tabMinutes') }));
  }
  return `${lines.join('\n').trimEnd()}\n`;
}

/** How long the last cue stays up at the least, when the conversation ends sooner. */
const LAST_CUE_MIN_MS = 5_000;

/** How long a cue stays up when the next one starts at the same moment. */
const MIN_CUE_MS = 1_000;

/**
 * Whether the conversation can be written as subtitles at all: every cue needs a
 * start, and inventing one would put a line on screen when it was not said.
 * At least one non-empty cue must be present.
 */
export function canExportSrt(conversation: Pick<Conversation, 'turns' | 'languages'>): boolean {
  const turns = exportTurns(conversation);
  return turns.length > 0 && turns.every((turn) => turn.offsetMs !== null);
}

/** `HH:MM:SS,mmm`, the SubRip timestamp. */
export function srtTimestamp(ms: number): string {
  const total = Math.max(0, Math.round(ms));
  const pad = (value: number, width = 2) => `${value}`.padStart(width, '0');
  const hours = Math.floor(total / 3_600_000);
  const minutes = Math.floor(total / 60_000) % 60;
  const seconds = Math.floor(total / 1_000) % 60;
  return `${pad(hours)}:${pad(minutes)}:${pad(seconds)},${pad(total % 1_000, 3)}`;
}

/** A cue's own lines; `-->` in the text would read as a timing line. */
function cueLines(text: string): string[] {
  return textLines(text).map((line) => line.replaceAll('-->', '→'));
}

/**
 * The `.srt` export: one cue per turn, numbered from 1 in playing order, timed on
 * the recording's clock, CRLF line ends. A cue runs until the next one starts, but
 * never under a second; the last runs to the end of the active time or for five
 * seconds, whichever is later. Throws when a turn has no offset — callers check
 * {@link canExportSrt} first.
 */
export function transcriptSrt(conversation: Conversation): string {
  const timed = exportTurns(conversation).map((turn) => ({
    turn,
    start: turnStart(turn, conversation),
  }));
  if (timed.length === 0) {
    throw new Error('At least one non-empty turn is required to write subtitles');
  }
  if (timed.some(({ start }) => start === null)) {
    throw new Error('Every turn needs an offset to be written as subtitles');
  }
  const cues = (timed as { turn: ConversationTurn; start: number }[]).sort(
    (a, b) => a.start - b.start,
  );
  const end = activeDurationMs(conversation) - (conversation.audioOffsetMs ?? 0);

  const blocks = cues.map(({ turn, start }, index) => {
    const next = cues[index + 1]?.start;
    const stop =
      next === undefined
        ? Math.max(start + LAST_CUE_MIN_MS, end)
        : Math.max(next, start + MIN_CUE_MS);
    const text = [turnText(turn), ...turnTranslations(turn, conversation.languages)].flatMap(
      cueLines,
    );
    return [`${index + 1}`, `${srtTimestamp(start)} --> ${srtTimestamp(stop)}`, ...text].join(
      '\r\n',
    );
  });
  return `${blocks.join('\r\n\r\n')}\r\n`;
}
