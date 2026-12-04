// Synthetic sample study for the offline demo.
//
// Eight fictional participants answer the built-in gameplay guide. Nothing here
// is real player research: the answers were written for this demo, and the
// study is labeled synthetic wherever it appears.
//
// The sessions are not hand-built JSON. Each one is produced by replaying a
// script through the real state machine and the rule-based follow-up planner,
// so receipts, revisions, exposures and follow-up budgets are exactly what the
// runtime would produce. If the planner's decision ever disagrees with a
// script (a follow-up answer for a question it did not ask), the build throws.

import { applyCommand, decide, startSession } from './demo-runtime.js';

/**
 * One entry per guide topic: the main answer, then an optional follow-up answer.
 * 'skip' and 'decline' use the participant controls; 'end' ends the interview.
 */
export const sampleScripts = [
  {
    id: 'P01',
    note: 'Newer player who follows the squad',
    topics: [
      {
        answer:
          'I mostly follow my squad because I am still learning the maps. On the bigger one I was not sure which route led to B site, so I ended up taking the long way and arrived after the plant.',
        followUp:
          'Both routes looked the same from spawn, and there was no sign pointing to the sites. I only realized I was on the long route when the minimap showed my squad on the other side.',
      },
      {
        answer:
          'Recon operators feel unfair to me right now. Their scan shows where I am and I do not really have a way to respond.',
        followUp:
          'Last night I was holding a corner on defense and got scanned twice in one round. The enemy came straight to my angle, and I could not tell how to avoid the scan.',
      },
      {
        answer:
          'I stick with the default rifle. I do not know what the attachments cost yet, so I would rather not waste credits on the wrong thing.',
      },
    ],
  },
  {
    id: 'P02',
    note: 'Experienced player who plans the economy',
    topics: [
      {
        answer:
          'Honestly the bomb sites are better than in most shooters I play. Each site has two clear lanes in and a flank, so retakes feel fair and you can plan them.',
        followUp:
          'In other games the sites have too many entrances, so a retake is chaos. Here two lanes and one flank means my team can split up and actually trade kills.',
      },
      {
        answer:
          'It is pretty balanced overall. Every operator I have played against has a counter if your team communicates.',
        followUp:
          'Yesterday a recon player kept scanning us, so our engineer started placing jammers and the scans stopped working. Nothing felt impossible to play around.',
      },
      {
        answer:
          'Last match I saved for two rounds so I could buy the 4x scope and a grip for the DMR, because I knew the next site had long sightlines. Building the right setup for each site is the part I enjoy most.',
      },
    ],
  },
  {
    id: 'P03',
    note: 'Corrects an answer after submitting it',
    topics: [
      {
        answer:
          'The open street before A site is frustrating. You are exposed from three angles and there is almost no cover, so every push there feels like a coin flip.',
        followUp:
          'In my last match we tried that street three rounds in a row. Each time two of us went down before reaching the first container, so we switched to the long flank.',
        correction: {
          text: 'The open street before B site is frustrating. You are exposed from three angles and there is almost no cover, so every push there feels like a coin flip.',
          reason: 'Named the wrong site; the open street leads to B.',
        },
      },
      {
        answer:
          'Two medics stacking heals is too strong. We lost a round where they healed through a full grenade.',
      },
      {
        answer:
          'Attachments are expensive for what they do. I wish there were a way to try a setup before spending the money on it.',
        followUp:
          'I would experiment more. Right now I keep my current setup because I cannot afford to buy something and find out it is worse.',
      },
    ],
  },
  {
    id: 'P04',
    note: 'Declines the operator topic',
    topics: [
      {
        answer:
          'I like the landmarks. The crane and the red containers make it easy to recognize where I am, and callouts are clear because of them.',
      },
      { control: 'decline' },
      {
        answer:
          'I bought the cheaper SMG on eco rounds because full rifles cost too much after a loss, and it worked well at close range on the bottom site.',
      },
    ],
  },
  {
    id: 'P05',
    note: 'Ends the interview after two topics',
    topics: [
      {
        answer:
          'The spawns are far from the middle, so there is a long walk before anything happens. It makes the first thirty seconds of every round boring.',
        followUp:
          'In the last round of my previous match I spent most of the timer walking from spawn to the middle, and the round was decided before I got there.',
      },
      {
        answer:
          'Drones are hard to deal with. By the time I hear one, it has already scanned my position and I cannot react in time.',
      },
      { control: 'end' },
    ],
  },
  {
    id: 'P06',
    note: 'Starts with a short answer',
    topics: [
      {
        answer: 'It is fine I guess.',
        followUp:
          'On the warehouse map I got lost in the corridors during a rotation and arrived at the site alone. Other maps are easier to read.',
      },
      {
        answer:
          'They feel balanced. Roles are clear, so I know what support or assault is supposed to do in a fight.',
        followUp:
          'When I lose a fight I can usually see why, like I was out of position. It rarely feels like an operator ability decided it.',
      },
      {
        answer:
          'I like experimenting with builds. Trying a new scope or barrel between rounds is fun, even when it does not work out.',
      },
    ],
  },
  {
    id: 'P07',
    note: 'Uses up the follow-up budget early',
    topics: [
      {
        answer:
          'I never know where enemies are coming from on the warehouse map. The layout has so many corridors that I get lost when we rotate.',
        followUp:
          'Last match on defense I heard steps on the left, turned, and got shot from a corridor behind me that I did not know connected to the site.',
      },
      {
        answer:
          'Shields feel overpowered. Getting pushed by two shield operators in a narrow corridor is frustrating because there is nothing I can shoot.',
        followUp:
          'Two rounds ago two shields pushed our site through the narrow hallway. We had no grenades left, so we could only fall back and lose the site.',
      },
      {
        answer:
          'The economy is kind of confusing. I am not sure when I should save and when I should buy with the team.',
      },
    ],
  },
  {
    id: 'P08',
    note: 'Skips the economy question',
    topics: [
      {
        answer:
          'The callouts and lighting make the maps readable. Even on my second match I could tell where my teammates were from the minimap.',
      },
      {
        answer:
          'Recon feels unfair. Their scan reveals my whole team through walls and we cannot do much about it.',
        followUp:
          'In the second round of my last match their recon revealed all five of us before the push. We could not rotate without being seen, and we lost the site.',
      },
      { control: 'skip' },
    ],
  },
];

const HOUR = 3600e3;

/**
 * Replays every script through the runtime. Timestamps are relative to `now`
 * so the sample never expires while the page is open; everything else,
 * including IDs, is deterministic.
 */
export function buildSampleStudy(guide, now = Date.now()) {
  return sampleScripts.map((script, index) => replay(script, guide, now - (60 - index * 6) * HOUR));
}

function replay(script, guide, startedAt) {
  const slug = 'sample-' + script.id.toLowerCase();
  let counter = 0,
    clock = startedAt;
  const env = {
    id: () => `${slug}-${String(++counter).padStart(3, '0')}`,
    now: () => (clock += 37e3),
  };
  const consent = { adult_confirmed: true, research_agreed: true, cloud_agreed: true };
  let s = startSession(guide, consent, { origin: 'demo_fixture', mode: 'text' }, env);
  s.id = slug;
  s.sample = { participant: script.id, note: script.note };
  const send = (command) => {
    s = applyCommand(
      s,
      guide,
      { ...command, request_id: env.id(), expected_state_version: s.state_version },
      env,
    ).session;
  };
  const answer = (text, response_status = 'valid') =>
    send({
      type: 'answer',
      question_id: s.current,
      final_text: text,
      response_status,
      input_mode: 'text',
    });

  for (const [i, topic] of script.topics.entries()) {
    const theme = guide.themes[i];
    if (s.status !== 'active' || s.questions.find((q) => q.id === s.current)?.theme_id !== theme.id)
      throw new Error(`${script.id}: expected the main question for ${theme.id}`);
    if (topic.control === 'end') {
      send({ type: 'end' });
      break;
    }
    if (topic.control) {
      answer('', topic.control === 'skip' ? 'skipped' : 'refused');
      continue;
    }
    answer(topic.answer);
    s = decide(s, guide, env).session;
    const asked = s.questions.find((q) => q.id === s.current);
    const probed = asked?.kind === 'probe' && asked.theme_id === theme.id;
    if (probed !== !!topic.followUp)
      throw new Error(
        `${script.id} ${theme.id}: planner ${probed ? 'asked' : 'skipped'} a follow-up the script ${probed ? 'does not answer' : 'expects'}`,
      );
    if (probed) {
      answer(topic.followUp);
      s = decide(s, guide, env).session;
    }
  }
  for (const [i, topic] of script.topics.entries()) {
    if (!topic.correction) continue;
    const q = s.questions.find((x) => x.kind === 'fixed' && x.theme_id === guide.themes[i].id);
    const a = s.answers.find((x) => x.question_id === q.id);
    send({
      type: 'correct',
      answer_id: a.id,
      answer_revision: a.revision,
      final_text: topic.correction.text,
      reason: topic.correction.reason,
    });
  }
  return s;
}
