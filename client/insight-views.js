// Render helpers for evidence-centred views: follow-up reasons, revision diffs,
// the coverage matrix, finding cards and the evidence trace. Pure functions of
// their inputs; interactivity uses data-action attributes handled in app.js.

import { decisionAfter, rationaleFor } from './demo-runtime.js';
import { rationaleIsCurrent } from '../shared/probe-engine.mjs';

const kindMeta = {
  friction: { label: 'Friction', glyph: '▲' },
  uncertainty: { label: 'Uncertainty', glyph: '?' },
  strength: { label: 'Strength', glyph: '●' },
};

export function createInsightViews({ esc, icon, btn, badge }) {
  const pad = (n) => String(n).padStart(2, '0');

  /** "P03" for synthetic participants, a short ID otherwise. */
  function participant(s) {
    if (!s) return 'Unknown session';
    if (s.sample) return 'Participant ' + s.sample.participant;
    if (s.id?.startsWith('fixture') || s.id?.startsWith('gameplay-fictional'))
      return 'Example ' + s.id.slice(-1);
    return 'Session ' + String(s.id).slice(0, 6);
  }

  /** Highlights [start, end) of `text`. */
  function highlight(text, start, end, cls = '') {
    return `${esc(text.slice(0, start))}<mark class="${cls}">${esc(text.slice(start, end))}</mark>${esc(text.slice(end))}`;
  }

  /** Word-level diff between two answer revisions (LCS over word tokens). */
  function wordDiff(before, after) {
    // Words carry their trailing space, so a run of edits reads as one phrase.
    const a = before.match(/\S+\s*/g) || [],
      b = after.match(/\S+\s*/g) || [];
    const same = (x, y) => x.trimEnd() === y.trimEnd();
    const dp = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
    for (let i = a.length - 1; i >= 0; i--)
      for (let j = b.length - 1; j >= 0; j--)
        dp[i][j] = same(a[i], b[j]) ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    let i = 0,
      j = 0,
      out = '',
      del = '',
      ins = '';
    const tail = (s) => s.match(/\s*$/)[0];
    // Each changed run shows what was removed, then what replaced it.
    const flush = () => {
      if (del) out += `<del>${esc(del.trimEnd())}</del>${ins ? ' ' : tail(del)}`;
      if (ins) out += `<ins>${esc(ins.trimEnd())}</ins>${tail(ins)}`;
      del = ins = '';
    };
    while (i < a.length || j < b.length) {
      if (i < a.length && j < b.length && same(a[i], b[j])) {
        flush();
        out += esc(b[j]);
        i++;
        j++;
      } else if (j < b.length && (i >= a.length || dp[i][j + 1] >= dp[i + 1][j])) ins += b[j++];
      else del += a[i++];
    }
    flush();
    return out;
  }

  /** The "Why this follow-up?" panel shown under a follow-up question. */
  function followUpReason(session, question) {
    const entry = question?.kind === 'probe' ? rationaleFor(session, question.id) : null;
    const r = entry?.rationale;
    if (!r || r.decision !== 'probe') return '';
    const answer = session.answers.find((a) => a.id === r.answer_id);
    const current = rationaleIsCurrent(r, session);
    return `<details class="why-followup" open><summary>${icon('spark')}Why this follow-up?</summary><div class="why-body"><div class="why-cue"><span class="cue-tag cue-${esc(r.cue)}">${esc(r.label)}</span><span>${esc(r.technique)}</span></div><p class="why-quote">${
      current && answer
        ? highlight(answer.final_text, r.start_utf16, r.end_utf16)
        : `“${esc(r.exact_quote)}”`
    }</p><p class="why-meta">${esc(r.reason)} The question quotes your words and was checked for leading phrasing. Rule-based planner · answer revision ${esc(r.answer_revision)}.</p></div></details>`;
  }

  /** Under a follow-up question: the words in the previous answer that triggered it. */
  function questionNote(session, question) {
    const made = question.kind === 'probe' ? rationaleFor(session, question.id) : null;
    if (made?.rationale?.decision !== 'probe') return '';
    const r = made.rationale;
    const current = rationaleIsCurrent(r, session);
    return `<div class="trigger-note ${current ? '' : 'is-stale'}"><span class="cue-tag cue-${esc(r.cue)}">${esc(r.label)}</span><span>Asked because of “${esc(r.exact_quote)}”</span>${current ? '' : `<em>Cited revision ${esc(r.answer_revision)}; that answer has since been corrected.</em>`}</div>`;
  }

  /** Under an answer: its revision history, and why no follow-up was asked. */
  function answerNotes(session, question, answer) {
    let html = '';
    if (answer?.history?.length) {
      const versions = [
        ...answer.history,
        { revision: answer.revision, final_text: answer.final_text },
      ];
      html += `<details class="revision-history"><summary>${icon('clock')}Revision history · ${versions.length} versions</summary>${answer.history
        .map((h, i) => {
          const next = versions[i + 1];
          return `<div class="revision-step"><span class="eyebrow">REVISION ${esc(h.revision)} → ${esc(next.revision)}</span><p class="diff">${wordDiff(h.final_text, next.final_text)}</p><span class="small muted">Reason: ${esc(h.correction_reason || 'Not recorded')}</span></div>`;
        })
        .join('')}</details>`;
    }
    const after = decisionAfter(session, question.id);
    if (after?.action === 'advance' && after.rationale?.reason)
      html += `<div class="advance-note">${icon('arrow')}No follow-up: ${esc(after.rationale.reason)}</div>`;
    return html;
  }

  /** Per-topic outcome for one session, used by the coverage matrix. */
  function cell(session, theme) {
    const qs = session.questions.filter((q) => q.theme_id === theme.id);
    const fixed = qs.find((q) => q.kind === 'fixed');
    const a = session.answers.find((x) => x.question_id === fixed?.id);
    const probes = qs.filter((q) => q.kind === 'probe');
    const probeAnswered = probes.some((q) =>
      session.answers.some((x) => x.question_id === q.id && x.response_status === 'valid'),
    );
    if (!fixed) return { state: 'not-reached', label: 'Not reached', glyph: '○' };
    if (!a) return { state: 'open', label: 'Awaiting answer', glyph: '◌' };
    if (a.response_status === 'refused')
      return { state: 'declined', label: 'Declined topic', glyph: '✕' };
    if (a.response_status !== 'valid') return { state: 'skipped', label: 'Skipped', glyph: '–' };
    return probeAnswered
      ? { state: 'probed', label: 'Answered + follow-up', glyph: '◉' }
      : { state: 'answered', label: 'Answered', glyph: '●' };
  }

  /** Sessions × topics, with the denominators every count in a finding uses. */
  function coverageMatrix(sessions, themes, coverage = []) {
    if (!sessions?.length || !themes?.length) return '';
    const head = themes
      .map(
        (t, i) =>
          `<th scope="col"><span class="eyebrow">TOPIC ${pad(i + 1)}</span>${esc(t.name)}</th>`,
      )
      .join('');
    const rows = sessions
      .map(
        (s) =>
          `<tr><th scope="row">${esc(participant(s))}</th>${themes
            .map((t) => {
              const c = cell(s, t);
              return `<td><span class="cov-cell cov-${c.state}" title="${esc(c.label)}" aria-label="${esc(c.label)}">${c.glyph}</span></td>`;
            })
            .join('')}</tr>`,
      )
      .join('');
    const foot = themes
      .map((t) => {
        const d = coverage.find((c) => c.theme_id === t.id);
        return `<td>${d ? `<strong>${d.answered}</strong> of ${d.N} answered${d.refuse ? ` · ${d.refuse} declined` : ''}${d.skip ? ` · ${d.skip} skipped` : ''}${d.not_reached ? ` · ${d.not_reached} not reached` : ''}` : ''}</td>`;
      })
      .join('');
    return `<section class="coverage-matrix" aria-labelledby="coverage-title"><div class="section-heading"><div><span class="eyebrow">DENOMINATORS FIRST</span><h2 id="coverage-title">Who was asked, who answered</h2></div><div class="cov-legend">${[
      ['answered', '●', 'Answered'],
      ['probed', '◉', 'With follow-up'],
      ['skipped', '–', 'Skipped'],
      ['declined', '✕', 'Declined'],
      ['not-reached', '○', 'Not reached'],
    ]
      .map(([k, g, l]) => `<span><span class="cov-cell cov-${k}">${g}</span>${l}</span>`)
      .join(
        '',
      )}</div></div><div class="table-wrap"><table class="cov-table"><thead><tr><th scope="col">Session</th>${head}</tr></thead><tbody>${rows}</tbody>${coverage.length ? `<tfoot><tr><th scope="row">Denominator</th>${foot}</tr></tfoot>` : ''}</table></div><p class="note-line">${icon('lock')}Findings count participants who answered a topic. Skipped, declined and unreached topics are excluded from both sides.</p></section>`;
  }

  /** Summary strip above findings: scope, engine, integrity. */
  function runSummary(run, sessions) {
    const staleCount = run.findings.filter((f) => f.stale).length;
    const quotes = run.findings.reduce(
      (n, f) => n + f.supporting_spans.length + f.counter_spans.length,
      0,
    );
    const stats = [
      [run.session_ids?.length || sessions.length, run.scope === 'single' ? 'session' : 'sessions'],
      [run.findings.length, 'candidate findings'],
      [quotes, 'linked quotes'],
      [staleCount, 'stale'],
    ];
    return `<div class="run-summary"><div class="run-stats">${stats
      .map(
        ([n, l]) =>
          `<div class="${l === 'stale' && n ? 'is-stale' : ''}"><strong>${n}</strong><span>${l}</span></div>`,
      )
      .join(
        '',
      )}</div><div class="run-meta"><span>${icon('spark')}${esc(run.engine || 'Analysis run')}</span><span>${run.created_at ? esc(new Date(run.created_at).toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })) : ''}</span>${btn(icon('arrow') + ' Re-run analysis', 'rerun-analysis', 'quiet small-button')}</div></div>${
      staleCount
        ? `<div class="alert warning-alert" role="status">${icon('clock')}<div><strong>${staleCount} ${staleCount === 1 ? 'finding cites' : 'findings cite'} answers that changed after this analysis ran.</strong><span>Their quotes no longer match the stored text at the cited revision, so they are locked from review. Re-run the analysis to cite the current answers.</span></div>${btn('Re-run analysis', 'rerun-analysis', 'secondary')}</div>`
        : `<div class="integrity-ok">${icon('check')}Every quote matches its answer exactly, at the revision it cites.</div>`
    }`;
  }

  /** One candidate finding with its evidence, counterevidence and review controls. */
  function findingCard(f, i, { themes, sessionsById, reviewable }) {
    const meta = kindMeta[f.kind];
    const topic = f.theme_ids.map((id) => themes.find((t) => t.id === id)?.name || id).join(' · ');
    const quote = (span, j, kind) => {
      const s = sessionsById.get(span.session_id);
      const changedList = kind === 'counter' ? f.changed_counter : f.changed_support;
      const changed = changedList ? changedList.includes(j) : !!f.stale;
      return `<li class="${changed ? 'is-changed' : ''}"><blockquote>${esc(span.exact_quote)}</blockquote><div class="quote-foot"><span>${esc(participant(s))}${changed ? ' · <em class="changed-tag">record corrected since</em>' : ''}</span>${btn(icon('link') + (kind === 'counter' ? ' Trace counterexample' : ' Trace source'), 'view-source', 'source-button', `data-id="${esc(f.id)}" data-index="${j}"${kind === 'counter' ? ' data-kind="counter"' : ''}`)}</div></li>`;
    };
    const support = f.supporting_spans.map((s, j) => quote(s, j, 'support'));
    const counter = f.counter_spans.map((s, j) => quote(s, j, 'counter'));
    const k = f.prevalence?.k,
      n = f.prevalence?.n;
    const status = f.stale
      ? badge('Source changed', 'warning')
      : badge(
          { pending: 'Pending review', confirmed: 'Confirmed', rejected: 'Rejected' }[
            f.review_status
          ] || 'Pending review',
          f.review_status === 'confirmed'
            ? 'status-ended'
            : f.review_status === 'rejected'
              ? 'rejected'
              : 'neutral',
        );
    return `<article class="finding insight-card ${f.stale ? 'is-stale' : ''} ${f.review_status === 'rejected' ? 'is-rejected' : ''}" data-kind="${esc(f.kind || 'finding')}"><div class="finding-number">${pad(i + 1)}</div><div class="finding-body"><div class="finding-top"><div class="finding-tags">${meta ? `<span class="kind-tag kind-${f.kind}"><i>${meta.glyph}</i>${meta.label}</span>` : ''}<span class="eyebrow">${esc(topic)}</span></div>${status}</div><h2>${esc(f.claim)}</h2>${
      k && n
        ? `<div class="prevalence" aria-label="${k} of ${n} participants who answered"><div class="prevalence-bar">${Array.from({ length: n }, (_, x) => `<i class="${x < k ? 'on' : ''}"></i>`).join('')}</div><span><strong>${k}</strong> of ${n} who answered</span></div>`
        : ''
    }<ul class="quote-list">${support.slice(0, 2).join('')}</ul>${
      support.length > 2
        ? `<details class="more-quotes"><summary>${support.length - 2} more supporting ${support.length - 2 === 1 ? 'quote' : 'quotes'}</summary><ul class="quote-list">${support.slice(2).join('')}</ul></details>`
        : ''
    }${
      counter.length
        ? `<details class="counter-quotes"><summary>${icon('back')}${counter.length} ${counter.length === 1 ? 'counterexample' : 'counterexamples'}</summary><ul class="quote-list counter">${counter.join('')}</ul></details>`
        : ''
    }<div class="unknowns"><strong>Limits & unknowns</strong>${f.unknowns.map((u) => `<p>${esc(u)}</p>`).join('')}${
      f.method
        ? `<p class="method">Matched ${f.method.facet_terms.map((t) => `<code>${esc(t)}</code>`).join(' ')} with tone ${f.method.tone_terms.map((t) => `<code>${esc(t)}</code>`).join(' ')}${f.related_facets?.length ? ` · same quotes also cover ${esc(f.related_facets.join(', ').toLowerCase())}` : ''}.</p>`
        : ''
    }</div>${
      reviewable
        ? `<div class="review-actions"><span>Researcher review</span>${btn(icon('check') + ' Confirm', 'review-finding', 'secondary small-button', `data-id="${esc(f.id)}" data-status="confirmed" ${f.stale ? 'disabled' : ''}`)}${btn('Reject', 'review-finding', 'quiet small-button', `data-id="${esc(f.id)}" data-status="rejected" ${f.stale ? 'disabled' : ''}`)}${btn('Reset to pending', 'review-finding', 'quiet small-button', `data-id="${esc(f.id)}" data-status="pending"`)}</div>`
        : ''
    }</div></article>`;
  }

  /** Filter chips over finding kinds. */
  function findingFilters(findings, active) {
    const counts = findings.reduce((m, f) => ((m[f.kind] = (m[f.kind] || 0) + 1), m), {});
    if (!Object.keys(counts).length) return '';
    const chip = (id, label, n) =>
      `<button data-action="filter-findings" data-id="${id}" class="${active === id ? 'active' : ''}" aria-pressed="${active === id}">${label} <span>${n}</span></button>`;
    return `<div class="tabs finding-filters" aria-label="Filter findings">${chip('all', 'All', findings.length)}${Object.entries(
      kindMeta,
    )
      .filter(([k]) => counts[k])
      .map(([k, m]) => chip(k, m.label, counts[k]))
      .join('')}</div>`;
  }

  /**
   * The evidence trace for one cited span: every link from the claim back to
   * the guide, plus the checks that decide whether the citation still holds.
   */
  function trace(span, { session, finding, kind }) {
    const a = session?.answers.find((x) => x.id === span.answer_id);
    const q = session?.questions.find((x) => x.id === span.question_id);
    const g = session?.guide_snapshot;
    const readable =
      !!session && session.status !== 'withdrawn' && Date.parse(session.expires_at) > Date.now();
    const sameRevision = !!a && a.revision === span.answer_revision;
    const sameContent = !!session && session.content_revision === span.input_content_revision;
    const exact = !!a && a.final_text.slice(span.start_utf16, span.end_utf16) === span.exact_quote;
    const checks = [
      [
        readable,
        'Session is readable',
        readable ? 'Not withdrawn or expired' : 'Withdrawn or expired',
      ],
      [
        sameRevision,
        `Cites answer revision ${span.answer_revision}`,
        sameRevision
          ? 'That revision is current'
          : `The answer is now revision ${a?.revision ?? '—'}`,
      ],
      [
        sameContent,
        `Session content revision ${span.input_content_revision}`,
        sameContent
          ? 'No answer in this session changed since'
          : `Now ${session?.content_revision ?? '—'}`,
      ],
      [
        exact,
        `Exact text at UTF-16 ${span.start_utf16}–${span.end_utf16}`,
        exact ? 'Matches the stored answer byte for byte' : 'Stored text differs at these offsets',
      ],
    ];
    const valid = checks.every(([ok]) => ok);
    const cited = a?.history?.find((h) => h.revision === span.answer_revision);
    const why = q?.kind === 'probe' ? rationaleFor(session, q.id)?.rationale : null;
    const step = (n, label, body) =>
      `<li class="trace-step"><span class="trace-dot">${n}</span><div><span class="eyebrow">${label}</span>${body}</div></li>`;
    return `<ol class="trace">${
      finding
        ? step(
            1,
            kind === 'counter' ? 'COUNTEREXAMPLE FOR' : 'CANDIDATE FINDING',
            `<p class="trace-claim">${esc(finding.claim)}</p>`,
          )
        : ''
    }${step(
      finding ? 2 : 1,
      'QUOTED SPAN',
      `<p class="trace-quote">“${esc(span.exact_quote)}”</p>`,
    )}${step(
      finding ? 3 : 2,
      `ANSWER · REVISION ${esc(a?.revision ?? '—')} · ${esc(participant(session))}`,
      a
        ? `<p class="trace-answer">${exact ? highlight(a.final_text, span.start_utf16, span.end_utf16) : esc(a.final_text)}</p>${
            !exact && cited
              ? `<p class="small muted">What revision ${esc(cited.revision)} said when it was cited:</p><p class="trace-answer was">${highlight(cited.final_text, span.start_utf16, span.end_utf16, 'was')}</p><p class="diff small">${wordDiff(cited.final_text, a.final_text)}</p>`
              : ''
          }`
        : '<p class="muted">The answer is no longer available.</p>',
    )}${step(
      finding ? 4 : 3,
      q?.kind === 'probe' ? 'FOLLOW-UP QUESTION' : 'MAIN QUESTION',
      `<p>${esc(q?.actual_text || 'Question unavailable')}</p>${
        why
          ? `<p class="trace-why"><span class="cue-tag cue-${esc(why.cue)}">${esc(why.label)}</span>Asked because the previous answer said “${esc(why.exact_quote)}”${/[.!?…]$/.test(why.exact_quote.trim()) ? '' : '.'}</p>`
          : ''
      }`,
    )}${step(
      finding ? 5 : 4,
      'INTERVIEW GUIDE',
      `<p>${esc(g?.title || 'Guide')}${g?.version ? ` · version ${esc(g.version)}` : ''}</p>`,
    )}</ol><div class="trace-checks ${valid ? 'ok' : 'failed'}"><span class="eyebrow">CITATION CHECKS · ${valid ? 'ALL PASS' : 'FAILED'}</span><ul>${checks
      .map(
        ([ok, label, detail]) =>
          `<li class="${ok ? 'pass' : 'fail'}"><span aria-hidden="true">${ok ? '✓' : '✕'}</span><div><strong>${esc(label)}</strong><small>${esc(detail)}</small></div></li>`,
      )
      .join('')}</ul></div>`;
  }

  return {
    participant,
    followUpReason,
    questionNote,
    answerNotes,
    coverageMatrix,
    runSummary,
    findingCard,
    findingFilters,
    trace,
    wordDiff,
  };
}
