import { expect, it } from 'vitest';
import { hasSpeechText } from '../src/transcript-quality.js';
import { prepareInput } from '../src/evaluation-contracts.js';
import type { Segment } from '../src/transcript-buffer.js';

it.each(['...', '？！', '— …', '🎵', '  '])('excludes non-speech output %s from scoring', text => {
 expect(hasSpeechText(text)).toBe(false);
 const segment = {participantId:'alice',text,isFinal:true,attributionStatus:'verified'} as Segment;
 expect(prepareInput('Topic',[segment],['alice','bob'])).toBeNull();
});
it.each(['你好。','مرحبا','42','No, no, no.','Café'])('keeps lexical speech %s unchanged', text => {
 const segment = {participantId:'alice',text,isFinal:true,attributionStatus:'verified'} as Segment;
 expect(JSON.parse(prepareInput('Topic',[segment],['alice','bob'])!).speech).toEqual([{speaker:'speaker1',text}]);
});
