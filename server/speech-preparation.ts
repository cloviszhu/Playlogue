import { ApiError } from './repository.ts';
import { models } from '../shared/session.mjs';
import { validatePcmWav } from './audio-validation.ts';
export function prepareStoredQuestionSpeech(s: any, questionId: string) {
  if (
    s.status !== 'active' ||
    Date.parse(s.expires_at) <= Date.now() ||
    s.consent?.cloud_agreed !== true
  )
    throw new ApiError(409, 'SPEECH_UNAVAILABLE');
  const q = s.questions.find((q: any) => q.id === questionId);
  if (
    !q ||
    s.current !== q.id ||
    typeof q.actual_text !== 'string' ||
    !q.actual_text.trim() ||
    q.actual_text.length > 400
  )
    throw new ApiError(422, 'INVALID_SAVED_QUESTION');
  return {
    model: models.tts,
    voice: models.voice,
    response_format: 'mp3',
    input: q.actual_text,
    question_id: q.id,
    live_enabled: false,
    blocked_reason: 'TTS_BILLABLE_OUTPUT_BOUND_UNVERIFIED',
  };
}
export const prepareTranscription = (s: any, audio: ArrayBuffer) => {
  if (
    s.status !== 'active' ||
    Date.parse(s.expires_at) <= Date.now() ||
    s.consent?.cloud_agreed !== true
  )
    throw new ApiError(409, 'SPEECH_UNAVAILABLE');
  return {
    model: models.stt,
    ...validatePcmWav(audio),
    live_enabled: false,
    blocked_reason: 'REAL_AUDIO_AND_BILLING_UNIT_ACCEPTANCE_PENDING',
  };
};
