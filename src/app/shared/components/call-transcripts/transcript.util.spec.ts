import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTranscript } from './transcript.util.ts';

test('splits the transcript into utterances and recognises the client', () => {
  assert.deepEqual(parseTranscript('[Anna Nowak] Dzień dobry\n[Klient] Szukam CRM'), [
    { speaker: 'Anna Nowak', text: 'Dzień dobry', isClient: false },
    { speaker: 'Klient', text: 'Szukam CRM', isClient: true },
  ]);
});

test('joins a wrapped line to the utterance above it', () => {
  assert.deepEqual(parseTranscript('[Klient] Pierwsza\n\ndruga'), [
    { speaker: 'Klient', text: 'Pierwsza druga', isClient: true },
  ]);
});

test('returns nothing without a transcript', () => {
  assert.deepEqual(parseTranscript(null), []);
});
