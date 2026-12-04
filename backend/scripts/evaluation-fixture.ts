import { feedbackOptions } from '../src/evaluation-contracts.js';
import type { EvaluationProvider } from '../src/evaluation-provider.js';

export const fixtureScores = () => ({ participants: (['speaker1','speaker2'] as const).map(speaker => ({
  speaker, argumentQuality: 20, reasoning: 18, relevance: 21, persuasiveness: 17, feedback: feedbackOptions[1],
})) });
/** Synthetic transport only. The runtime has no configuration switch for this provider. */
export const fixtureProvider: EvaluationProvider = {
  modelId: 'synthetic-fixture', async evaluate(_input, signal) { signal.throwIfAborted(); return fixtureScores(); },
};
