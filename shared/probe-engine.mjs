// Rule-based follow-up planner.
//
// The hosted interviewer asks a language model whether to follow up on an answer.
// This module makes the same decision with transparent rules, so the browser demo
// can run the real interview state machine with no provider, key or network call.
//
// Every follow-up it proposes cites the exact answer span that triggered it
// (UTF-16 offsets plus a verbatim quote), so a researcher can see why a question
// was asked, and the citation can be checked like any other evidence span.

export const PROBE_ENGINE_VERSION = 'rule-probe-v1';

const MAX_QUOTE = 96;
const MAX_QUOTE_IN_QUESTION = 80;
const CONJUNCTIONS = 'but|and|because|so|although|though|while|whereas|then';
const SOFT_LEFT = new RegExp(`(?:,|\\b(?:${CONJUNCTIONS})\\b)\\s*`, 'gi');
const SOFT_RIGHT = new RegExp(`,|\\s(?:${CONJUNCTIONS})\\b`, 'i');

/**
 * Cue families, strongest first. Each cue names the interviewing technique it
 * triggers and a neutral question template. Templates never suggest an answer,
 * judge the participant or introduce a mechanic they did not mention.
 */
export const cueCatalog = Object.freeze([
  {
    id: 'uncertainty',
    label: 'Uncertainty',
    technique: 'Clarify what was hard to judge',
    weight: 5,
    pattern:
      /\b(?:not (?:really )?sure|unsure|wasn'?t sure|couldn'?t tell|could not tell|can'?t tell|cannot tell|hard to (?:tell|read|know|see)|no idea|didn'?t know|did not know|don'?t know|do not know|confus(?:ed|ing)|lost track|second-guess\w*)\b/gi,
    ask: (quote) => `You said “${quote}”. What made that hard to judge in the moment?`,
  },
  {
    id: 'friction',
    label: 'Friction',
    technique: 'Ask for the most recent episode',
    weight: 4,
    pattern:
      /\b(?:frustrat\w*|annoy\w*|unfair|hate[sd]?|tilt(?:ed|ing)?|stuck|punish\w*|pointless|boring|overwhelm\w*|clunky|awkward|broken|impossible|nothing I could do|felt cheap)\b/gi,
    ask: (quote) =>
      `You mentioned “${quote}”. Can you walk me through the last time that happened?`,
  },
  {
    id: 'generalization',
    label: 'Generalization',
    technique: 'Ask for one specific instance',
    weight: 3,
    pattern:
      /\b(?:always|never|every (?:time|round|match|game)|everyone|nobody|all the time|constantly)\b/gi,
    ask: (quote) => `You said “${quote}”. Can you think of one specific round where that happened?`,
  },
  {
    id: 'comparison',
    label: 'Comparison',
    technique: 'Ask what makes the difference',
    weight: 3,
    pattern:
      /\b(?:better than|worse than|compared (?:to|with)|unlike|(?:more|less) \w+ than|than (?:in|on) )/gi,
    ask: (quote) => `You compared two things: “${quote}”. What makes the difference for you?`,
  },
  {
    id: 'wish',
    label: 'Wish or suggestion',
    technique: 'Ask about impact, not solutions',
    weight: 2,
    pattern:
      /\b(?:I wish|wish (?:there|they|it)|should(?:n'?t)? (?:be|have|let|make|give)|would be (?:better|nice|great) if|if only|they need to)\b/gi,
    ask: (quote) =>
      `You said “${quote}”. If that were different, how would it change the way you play?`,
  },
  {
    id: 'general-impression',
    label: 'General impression',
    technique: 'Ask for the reason behind it',
    weight: 2,
    pattern:
      /\b(?:it'?s (?:fine|ok(?:ay)?|good|bad|decent|alright|mixed)|pretty (?:good|bad|fun|fair|balanced)|kind of|sort of|feels? (?:off|weird|fine|good|bad|balanced|unbalanced))\b/gi,
    ask: (quote) =>
      `You said “${quote}”. What makes it feel that way? A specific moment would help.`,
  },
]);

/** Signals that an answer is already concrete. Enough of them and the planner moves on. */
const concreteSignals = [
  {
    id: 'moment',
    label: 'Specific moment',
    pattern:
      /\b(?:last (?:match|round|game|night|week)|yesterday|one (?:round|match|time)|once|this one time|in my (?:first|last) (?:match|round|game))\b/gi,
  },
  {
    id: 'reason',
    label: 'Stated reason',
    pattern: /\b(?:because|so I|so we|since|which meant|that's why|that is why)\b/gi,
  },
  { id: 'number', label: 'Concrete detail', pattern: /\b\d+(?:[.,]\d+)?\b/g },
];

const LEADING =
  /\b(?:don['’]?t you|wouldn['’]?t you|isn['’]?t it|obviously|clearly|agree that|how (?:bad|terrible|great|annoying|much did you (?:hate|love)))\b/i;

/** Open invitations for short answers, so a session never repeats one. */
const ELABORATE = Object.freeze([
  'Could you say a bit more? A specific moment from a recent match would help.',
  'Can you walk me through a recent match where that came up?',
  'What happened the last time you noticed this in a match?',
]);

/** True when a candidate question avoids leading or loaded phrasing. */
export function isNeutralQuestion(text) {
  return typeof text === 'string' && text.trim().length > 0 && !LEADING.test(text);
}

/** Counts words in Latin-script text and treats two CJK characters as roughly one word. */
export function wordCount(text) {
  const latin = text.match(/[A-Za-z0-9'’]+/g)?.length ?? 0;
  const cjk = text.match(/[㐀-鿿]/g)?.length ?? 0;
  return latin + Math.ceil(cjk / 2);
}

/**
 * Expands a match to its surrounding clause so the quote reads naturally, then
 * trims it to MAX_QUOTE code units around the match. Returns UTF-16 offsets into
 * `text`; `text.slice(start, end)` is always the exact quote.
 */
export function clauseAround(text, index, length) {
  const hard = /[.!?;:\n—–()]/;
  let start = index;
  while (start > 0 && !hard.test(text[start - 1])) start--;
  let end = index + length;
  while (end < text.length && !hard.test(text[end])) end++;
  // Narrow the sentence to the clause that holds the match: commas and
  // conjunctions are soft boundaries, kept only if the clause stays readable.
  const before = text.slice(start, index);
  const after = text.slice(index + length, end);
  let softStart = start;
  for (const m of before.matchAll(SOFT_LEFT)) softStart = start + m.index + m[0].length;
  const right = after.match(SOFT_RIGHT);
  const softEnd = right ? index + length + right.index : end;
  if (wordCount(text.slice(softStart, softEnd)) >= 4) {
    start = softStart;
    end = softEnd;
  }
  // Prefer dropping leading words when the clause is long: the cue usually sits late.
  while (end - start > MAX_QUOTE && start < index) {
    const next = text.indexOf(' ', start + 1);
    if (next < 0 || next > index) break;
    start = next + 1;
  }
  while (end - start > MAX_QUOTE && end > index + length) {
    const prev = text.lastIndexOf(' ', end - 1);
    if (prev < index + length) break;
    end = prev;
  }
  while (start < end && /[\s,"'“”‘’]/.test(text[start])) start++;
  while (end > start && /[\s,"'“”‘’]/.test(text[end - 1])) end--;
  return keepSurrogatePairs(text, start, end);
}

function keepSurrogatePairs(text, start, end) {
  const low = (i) => /[\uDC00-\uDFFF]/.test(text[i] ?? '');
  if (start > 0 && low(start)) start--;
  if (end < text.length && low(end)) end++;
  return { start, end };
}

function shorten(quote) {
  if (quote.length <= MAX_QUOTE_IN_QUESTION) return quote;
  const cut = quote.lastIndexOf(' ', MAX_QUOTE_IN_QUESTION - 1);
  return quote.slice(0, cut > 20 ? cut : MAX_QUOTE_IN_QUESTION - 1) + '…';
}

/**
 * Finds every cue and concreteness signal in an answer.
 * Each hit carries exact UTF-16 offsets into the answer text.
 */
export function assessAnswer(text) {
  const source = String(text ?? '');
  const cues = [];
  for (const cue of cueCatalog) {
    for (const match of source.matchAll(cue.pattern)) {
      const span = clauseAround(source, match.index, match[0].length);
      cues.push({
        cue: cue.id,
        label: cue.label,
        technique: cue.technique,
        weight: cue.weight,
        term: match[0],
        term_start_utf16: match.index,
        start_utf16: span.start,
        end_utf16: span.end,
        exact_quote: source.slice(span.start, span.end),
      });
    }
  }
  const concrete = [];
  for (const signal of concreteSignals)
    for (const match of source.matchAll(signal.pattern))
      concrete.push({
        signal: signal.id,
        label: signal.label,
        term: match[0],
        start_utf16: match.index,
        end_utf16: match.index + match[0].length,
      });
  cues.sort((a, b) => b.weight - a.weight || a.term_start_utf16 - b.term_start_utf16);
  return { words: wordCount(source), cues, concrete };
}

/**
 * Decides whether to follow up on the answer that opened `task`, using only
 * what the participant said. The state machine still enforces every budget;
 * this planner proposes, it never bypasses a limit.
 *
 * @param {object} input
 * @param {object} input.session  Session aggregate in the `deciding` step.
 * @param {object} input.task     The session's open decision task.
 * @param {{allowed:boolean, remaining:number}} input.allowance  From routing.probeAllowance.
 * @returns {{action:'probe'|'advance', theme_id:string, question_text?:string, rationale:object}}
 */
export function planFollowUp({ session, task, allowance }) {
  const trigger = session.questions.find((q) => q.id === task.trigger_question_id);
  const answer = session.answers.find((a) => a.question_id === trigger?.id);
  const base = {
    engine: PROBE_ENGINE_VERSION,
    trigger_question_id: trigger?.id ?? null,
    answer_id: answer?.id ?? null,
    answer_revision: answer?.revision ?? null,
  };
  const advance = (reason, extra = {}) => ({
    action: 'advance',
    theme_id: task.theme_id,
    rationale: { ...base, decision: 'advance', reason, ...extra },
  });
  if (!answer || answer.response_status !== 'valid') return advance('No answer to follow up on.');
  if (!allowance?.allowed)
    return advance(
      allowance?.total_remaining === 0
        ? 'The interview’s follow-up budget is used up.'
        : 'This topic has no follow-ups left.',
    );

  const text = answer.final_text;
  const assessment = assessAnswer(text);
  const asked = new Set(session.questions.map((q) => q.actual_text));
  const concreteKinds = new Set(assessment.concrete.map((c) => c.signal));
  const signals = {
    words: assessment.words,
    cues: assessment.cues.map(({ cue, term }) => ({ cue, term })),
    concrete: [...concreteKinds],
  };

  // A concrete answer with a stated reason and no doubt or friction needs no probe.
  const strong = assessment.cues.filter((c) => c.weight >= 4);
  if (!strong.length && concreteKinds.size >= 2 && assessment.words >= 18)
    return advance('The answer already names a specific moment and a reason.', { signals });

  for (const cue of assessment.cues) {
    const question = cueCatalog.find((c) => c.id === cue.cue).ask(shorten(cue.exact_quote));
    if (asked.has(question) || !isNeutralQuestion(question)) continue;
    return {
      action: 'probe',
      theme_id: task.theme_id,
      question_text: question,
      rationale: {
        ...base,
        decision: 'probe',
        cue: cue.cue,
        label: cue.label,
        technique: cue.technique,
        reason: `The answer shows ${cue.label.toLowerCase()} (“${cue.term}”).`,
        start_utf16: cue.start_utf16,
        end_utf16: cue.end_utf16,
        exact_quote: cue.exact_quote,
        neutrality: 'pass',
        signals,
      },
    };
  }

  if (assessment.words < 12) {
    const question = ELABORATE.find((q) => !asked.has(q));
    if (question)
      return {
        action: 'probe',
        theme_id: task.theme_id,
        question_text: question,
        rationale: {
          ...base,
          decision: 'probe',
          cue: 'brief',
          label: 'Brief answer',
          technique: 'Invite elaboration',
          reason: `The answer is short (${assessment.words} words) and gives no example yet.`,
          start_utf16: 0,
          end_utf16: text.length,
          exact_quote: text,
          neutrality: 'pass',
          signals,
        },
      };
  }
  return advance(
    'No cue needs clarification; moving to the next topic keeps the interview short.',
    {
      signals,
    },
  );
}

/** True when a follow-up rationale still cites its answer exactly as stored. */
export function rationaleIsCurrent(rationale, session) {
  if (!rationale || rationale.decision !== 'probe') return false;
  const answer = session.answers.find((a) => a.id === rationale.answer_id);
  return (
    !!answer &&
    answer.revision === rationale.answer_revision &&
    answer.final_text.slice(rationale.start_utf16, rationale.end_utf16) === rationale.exact_quote
  );
}
