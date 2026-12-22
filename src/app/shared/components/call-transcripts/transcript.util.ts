/** One utterance of a stored transcript. */
export interface TranscriptLine { speaker: string; text: string; isClient: boolean; }

/** Speaker labels the backend writes into every transcript, whatever the language (pbxTranscriptService.js). */
export const CLIENT_SPEAKER = 'Klient';
export const UNKNOWN_AGENT_SPEAKER = 'Handlowiec';

/** Splits a stored transcript — one "[speaker] text" per line — into utterances. */
export function parseTranscript(transcript: string | null): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  for (const rawLine of (transcript ?? '').split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = /^\[(.+?)\]\s*(.*)$/.exec(line);
    if (match) lines.push({ speaker: match[1], text: match[2], isClient: match[1] === CLIENT_SPEAKER });
    else if (lines.length) lines[lines.length - 1].text += ' ' + line;
    else lines.push({ speaker: '', text: line, isClient: false });
  }
  return lines;
}
