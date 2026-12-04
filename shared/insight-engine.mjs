// Rule-based synthesis for the offline demo.
//
// The hosted analysis asks a language model for candidate findings and then
// rejects any finding whose quotes do not match the stored answers exactly.
// This module produces candidate findings with transparent rules instead, and
// sends its output through that same validator (`validateCandidates`). A finding
// that cannot cite exact text at the current answer revision never reaches the UI.
//
// Counts are reported against explicit denominators: who was asked, who answered,
// who skipped or declined. Silence is never counted as disagreement.

import { validateCandidates } from './candidates.mjs';
import { denominators, manifest, sourceSpan } from './evidence.mjs';

export const INSIGHT_ENGINE_VERSION = 'rule-synthesis-v1';

/**
 * What a quote is about. Each facet belongs to a domain; a topic whose name
 * matches a domain only collects facets from it, so "we lost the site" in an
 * answer about operators is not filed under map design. Topics that match no
 * domain (custom guides) accept every facet.
 */
export const facets = Object.freeze([
  {
    id: 'routes',
    domain: 'map',
    label: 'Routes and navigation',
    terms:
      /\b(?:routes?|paths?|junctions?|flank\w*|rotat\w*|lanes?|navigat\w*|layouts?|which way|long way|get(?:ting)? lost|got lost|corridors?|hallways?|coming from)\b/gi,
  },
  {
    id: 'sightlines',
    domain: 'map',
    label: 'Sightlines and cover',
    terms:
      /\b(?:sightlines?|cover|open (?:area|ground|space|street)s?|exposed|angles?|long range|snip\w*|peek\w*|line of sight)\b/gi,
  },
  {
    id: 'readability',
    domain: 'map',
    label: 'Landmarks and readability',
    terms:
      /\b(?:landmarks?|recogni[sz]\w*|readab\w*|callouts?|signs?|minimap|visibility|lighting|colou?rs?|tell where|see where|looked the same)\b/gi,
  },
  {
    id: 'sites',
    domain: 'map',
    label: 'Bomb sites and objectives',
    terms:
      /\b(?:bomb ?sites?|[AB] sites?|objectives?|plant\w*|defus\w*|choke ?points?|chokes?|retak\w*|entrances?)\b/gi,
  },
  {
    id: 'pacing',
    domain: 'map',
    label: 'Map size and pacing',
    terms: /\b(?:map size|huge|tiny|long walk\w*|walking|pacing|pace|travel\w*|far from)\b/gi,
  },
  {
    id: 'abilities',
    domain: 'operators',
    label: 'Operator abilities',
    terms:
      /\b(?:abilit(?:y|ies)|gadgets?|ultimates?|drones?|scan\w*|heal\w*|shields?|recon|wall ?hacks?|smokes?|jammers?)\b/gi,
  },
  {
    id: 'counterplay',
    domain: 'operators',
    label: 'Counterplay',
    terms:
      /\b(?:counter(?:ed|ing|play|s)?|respond\w*|react\w*|deal with|answer to|fight back|play around|do much about|way to respond|nothing I (?:can|could) (?:do|shoot))\b/gi,
  },
  {
    id: 'roles',
    domain: 'operators',
    label: 'Roles and team composition',
    terms: /\b(?:roles?|support|assault|engineers?|medics?|team comp\w*|composition|stack\w*)\b/gi,
  },
  {
    id: 'power',
    domain: 'operators',
    label: 'Perceived power level',
    terms: /\b(?:balanc\w*|overpowered|OP|strong|weak|nerf\w*|buff\w*|meta)\b/gi,
  },
  {
    id: 'cost',
    domain: 'economy',
    label: 'Costs and affordability',
    terms:
      /\b(?:costs?|pric\w*|afford\w*|money|credits?|cash|expensive|cheap\w*|sav(?:e|ed|ing)|eco|buy\w*|bought|spend\w*|economy)\b/gi,
  },
  {
    id: 'customization',
    domain: 'economy',
    label: 'Attachment customization',
    terms:
      /\b(?:attachments?|mods?|modif\w*|customi[sz]\w*|builds?|loadouts?|scopes?|grips?|barrels?|tun(?:e|ed|ing)|setups?)\b/gi,
  },
  {
    id: 'familiarity',
    domain: 'economy',
    label: 'Familiar setups and experimenting',
    terms:
      /\b(?:familiar|default|usual|current setup|same (?:setup|gun|loadout|weapon)|comfort\w*|experiment\w*|try (?:new|out|something|a setup)|learn\w*|practi[cs]e)\b/gi,
  },
]);

const domains = [
  ['map', /\bmaps?\b|level|layout/i],
  ['operators', /operator|character|hero|class/i],
  ['economy', /econom|customi[sz]|purchas|weapon|loadout|equipment/i],
];

/** The facet domain a topic belongs to, from its name or wording; null accepts all facets. */
export function domainOf(theme) {
  const text = (theme?.name || '') + ' ' + (theme?.text || '');
  return (
    domains.find(([, pattern]) => pattern.test(theme?.name || ''))?.[0] ??
    domains.find(([, pattern]) => pattern.test(text))?.[0] ??
    null
  );
}

const POSITIVE =
  /\b(?:(?:I|we|really|actually) (?:like|love)|liked|loved|enjoy\w*|fun|fair|balanced|clear|easy|comfortable|satisfying|confident|smooth|readable|rewarding|works|worked|good|great|better|nice|intuitive|helps?|helped|predictable|could tell|has a counter|nothing felt impossible)\b/gi;
const NEGATIVE =
  /\b(?:frustrat\w*|annoy\w*|unfair|hate[sd]?|punish\w*|overwhelm\w*|clunky|awkward|broken|slow|expensive|pricey|costly|tedious|boring|hard to|difficult|struggl\w*|exposed|stuck|worse|wasted?|oppressive|overpowered|chaos|coin flip|far from|long walk|no sign|looked the same|went down|lose the site|lost the (?:site|round)|could only fall back|(?:cannot|can'?t|could not|couldn'?t) (?:react|rotate|do much)|(?:do not|don'?t) (?:really )?have a way|nothing I (?:can|could) (?:do|shoot)|too (?:strong|much|many|long|big|small|expensive|easy|hard))\b/gi;
const UNCERTAIN =
  /\b(?:not (?:really )?sure|unsure|wasn'?t sure|couldn'?t tell|could not tell|can'?t tell|hard to (?:tell|read|know)|no idea|didn'?t know|did not know|don'?t know|do not know|never know|confus(?:ed|ing)|get lost|got lost|getting lost)\b/gi;
const NEGATION =
  /\b(?:not|never|no|isn'?t|aren'?t|wasn'?t|weren'?t|don'?t|doesn'?t|didn'?t|can'?t|couldn'?t)\s+(?:\w+\s+){0,2}$/i;
/** Complaints about other games are context, not evidence about this one. */
const OTHER_GAMES = /\b(?:other (?:games|shooters|modes)|most shooters)\b/i;

const toneOrder = { friction: 0, uncertainty: 1, strength: 2 };
const opposite = {
  friction: ['strength'],
  uncertainty: ['strength'],
  strength: ['friction', 'uncertainty'],
};
const MAX_FACETS_PER_SENTENCE = 3;

/** Splits an answer into sentence-sized evidence units with exact UTF-16 offsets. */
export function segments(text) {
  const out = [];
  for (const m of text.matchAll(/[^.!?\n]+[.!?]*/g)) {
    let start = m.index,
      end = m.index + m[0].length;
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    if (end - start >= 3) out.push({ start, end, text: text.slice(start, end) });
  }
  return out;
}

/** Classifies one sentence. Positive terms preceded by a negation count as negative. */
export function tone(sentence) {
  const terms = { positive: [], negative: [], uncertain: [] };
  for (const m of sentence.matchAll(UNCERTAIN)) terms.uncertain.push(m[0]);
  for (const m of sentence.matchAll(NEGATIVE)) terms.negative.push(m[0]);
  for (const m of sentence.matchAll(POSITIVE)) {
    if (NEGATION.test(sentence.slice(0, m.index))) terms.negative.push('not ' + m[0]);
    else terms.positive.push(m[0]);
  }
  let kind = terms.uncertain.length
    ? 'uncertainty'
    : terms.negative.length > terms.positive.length
      ? 'friction'
      : terms.positive.length > terms.negative.length
        ? 'strength'
        : null;
  if (kind !== 'strength' && OTHER_GAMES.test(sentence)) kind = null;
  return { kind, terms };
}

/**
 * The facets a sentence is about, most-mentioned first, limited to the topic's
 * domain when it has one. Returns an empty list when no facet term appears.
 */
export function facetsOf(sentence, domain = null) {
  return facets
    .filter((facet) => !domain || facet.domain === domain)
    .map((facet, order) => ({
      facet,
      order,
      hits: [...sentence.matchAll(facet.terms)].map((m) => m[0]),
    }))
    .filter((x) => x.hits.length)
    .sort((a, b) => b.hits.length - a.hits.length || a.order - b.order)
    .slice(0, MAX_FACETS_PER_SENTENCE);
}

const lower = (label) => label.charAt(0).toLowerCase() + label.slice(1);

function claimFor(kind, facet, k, n) {
  const subject = lower(facet.label);
  if (n === 1)
    return {
      friction: `This participant describes ${subject} as a source of friction.`,
      uncertainty: `This participant was unsure about ${subject}.`,
      strength: `This participant describes ${subject} as working well.`,
    }[kind];
  return {
    friction: `${facet.label} came up as friction for ${k} of ${n} participants who answered.`,
    uncertainty: `${k} of ${n} participants who answered were unsure about ${subject}.`,
    strength: `${facet.label} came up as a strength for ${k} of ${n} participants who answered.`,
  }[kind];
}

/**
 * Builds candidate findings for a set of comparable sessions.
 *
 * @param {object} input
 * @param {object[]} input.sessions  Session aggregates from the same guide version.
 * @param {object} input.guide       The guide those sessions used (for topic names).
 * @param {number} [input.now]       Clock used by the source validator.
 * @returns {{findings:object[], coverage:object[], input_manifest:object[], engine:string}}
 */
export function synthesize({ sessions, guide, now = Date.now() }) {
  const themes = guide.themes;
  const minSessions = sessions.length > 1 ? 2 : 1;
  const synthetic = sessions.some((s) => String(s.origin).startsWith('demo_'));
  const groups = new Map();

  for (const s of sessions) {
    for (const a of s.answers) {
      if (a.response_status !== 'valid') continue;
      const q = s.questions.find((x) => x.id === a.question_id);
      if (!q) continue;
      const domain = domainOf(themes.find((t) => t.id === q.theme_id));
      for (const seg of segments(a.final_text)) {
        const t = tone(seg.text);
        if (!t.kind) continue;
        for (const f of facetsOf(seg.text, domain)) {
          const key = `${q.theme_id}|${f.facet.id}|${t.kind}`;
          if (!groups.has(key))
            groups.set(key, {
              theme_id: q.theme_id,
              facet: f.facet,
              kind: t.kind,
              bySession: new Map(),
              facetTerms: new Set(),
              toneTerms: new Set(),
            });
          const g = groups.get(key);
          f.hits.forEach((h) => g.facetTerms.add(h.toLowerCase()));
          [...t.terms.positive, ...t.terms.negative, ...t.terms.uncertain].forEach((h) =>
            g.toneTerms.add(h.toLowerCase()),
          );
          // One quote per participant per finding: the first one they gave.
          if (!g.bySession.has(s.id))
            g.bySession.set(s.id, {
              span: sourceSpan(s, a, seg.start, seg.end),
              probe: q.kind === 'probe',
            });
        }
      }
    }
  }

  const coverage = themes.map((t) => {
    const d = denominators(sessions, t.id);
    const answered = sessions.filter((s) =>
      s.answers.some(
        (a) =>
          a.response_status === 'valid' &&
          s.questions.find((q) => q.id === a.question_id)?.theme_id === t.id,
      ),
    ).length;
    return { theme_id: t.id, name: t.name, answered, ...d };
  });

  const candidates = [];
  for (const g of groups.values()) {
    const k = g.bySession.size;
    if (k < minSessions) continue;
    const cov = coverage.find((c) => c.theme_id === g.theme_id);
    const n = Math.max(cov?.answered ?? k, k);
    const supporting = [...g.bySession.values()];
    const counter = [];
    for (const other of opposite[g.kind])
      for (const [sid, entry] of groups.get(`${g.theme_id}|${g.facet.id}|${other}`)?.bySession ??
        [])
        if (counter.length < 6) counter.push({ ...entry, session_id: sid });
    const fromProbes = supporting.filter((x) => x.probe).length;
    const declined = (cov?.skip ?? 0) + (cov?.refuse ?? 0);
    const unknowns = [
      synthetic &&
        'Synthetic records: counts describe these fictional sessions, not a player population.',
      n > k &&
        `${n - k} of ${n} participants who answered this topic did not mention ${lower(g.facet.label)}. Silence is not disagreement.`,
      fromProbes > 0 &&
        `${fromProbes} of ${k} supporting quotes came from follow-ups, which were only asked when an answer showed a cue.`,
      declined > 0 &&
        `${declined} participant${declined === 1 ? '' : 's'} skipped or declined this topic and are not counted either way.`,
      counter.length
        ? `${counter.length} counterexample${counter.length === 1 ? '' : 's'} linked for review.`
        : 'No counterexample found in these records.',
    ].filter(Boolean);
    candidates.push({
      id: `f-${g.theme_id}-${g.facet.id}-${g.kind}`,
      claim: claimFor(g.kind, g.facet, k, n),
      theme_ids: [g.theme_id],
      supporting_spans: supporting.map((x) => x.span),
      counter_spans: counter.map((x) => x.span),
      unknowns,
      // Fields below are dropped by the validator and re-attached after it passes.
      kind: g.kind,
      facet: { id: g.facet.id, label: g.facet.label },
      prevalence: { k, n, sessions: sessions.length },
      method: {
        engine: INSIGHT_ENGINE_VERSION,
        facet_terms: [...g.facetTerms].slice(0, 6),
        tone_terms: [...g.toneTerms].slice(0, 6),
        from_follow_ups: fromProbes,
      },
    });
  }

  candidates.sort(
    (a, b) =>
      b.prevalence.k - a.prevalence.k ||
      toneOrder[a.kind] - toneOrder[b.kind] ||
      themes.findIndex((t) => t.id === a.theme_ids[0]) -
        themes.findIndex((t) => t.id === b.theme_ids[0]) ||
      a.id.localeCompare(b.id),
  );
  // Two facets matched by the very same quotes are one finding, not two.
  const seen = new Map();
  const distinct = [];
  for (const c of candidates) {
    const signature =
      c.theme_ids[0] +
      '|' +
      c.kind +
      '|' +
      c.supporting_spans.map((s) => `${s.answer_id}:${s.start_utf16}-${s.end_utf16}`).join(',');
    const kept = seen.get(signature);
    if (kept) kept.related_facets.push(c.facet.label);
    else {
      c.related_facets = [];
      seen.set(signature, c);
      distinct.push(c);
    }
  }
  const top = distinct.slice(0, 20);
  // The same validator the Worker applies to provider output. It throws on any
  // span that does not match its answer exactly at the cited revision.
  const { findings } = validateCandidates({ findings: top }, sessions, now);
  const extras = new Map(top.map((c) => [c.id, c]));
  return {
    engine: INSIGHT_ENGINE_VERSION,
    input_manifest: manifest(sessions),
    coverage,
    findings: findings.map((f) => {
      const { kind, facet, prevalence, method, related_facets } = extras.get(f.id);
      return { ...f, kind, facet, related_facets, prevalence, method };
    }),
  };
}
