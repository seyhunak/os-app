import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { commitmentLine, draftMessage, dueIn, nextFriday, shortDay, suggestCommitment, type Commitment } from '../src/core/commit';

// A Wednesday at midday local time.
const WED = new Date(2026, 10, 25, 12, 0);

describe('suggested commitments', () => {
  const what = (goal: string) => suggestCommitment(goal, WED).what;

  it('match the goal to an outside event', () => {
    assert.equal(what('Learn 200 Spanish words'), "teach you what I've learned, in a 20-minute session");
    assert.equal(what('Write the launch essay'), 'show you the draft');
    assert.equal(what('Ship the beta to 20 testers'), 'show you a working demo');
    assert.equal(what('Run 3x this week'), 'train together');
    assert.equal(what('Meet two new people'), 'have you over for dinner');
    assert.equal(what('Sort out taxes'), 'show you my progress');
  });

  it('fall on this Friday, or next Friday once it has passed', () => {
    assert.equal(suggestCommitment('x', WED).by, '2026-11-27');
    assert.equal(nextFriday(new Date(2026, 10, 27, 9)), '2026-11-27');
    assert.equal(nextFriday(new Date(2026, 10, 28, 9)), '2026-12-04');
  });
});

describe('the draft', () => {
  it('asks the person, with the day written out', () => {
    assert.equal(shortDay('2026-12-19'), 'Sat 19 Dec');
    assert.equal(
      draftMessage({ who: ' Ana ', what: 'show you a working demo', by: '2026-11-27' }),
      "Hi Ana — I'd like to show you a working demo on Fri 27 Nov. Does that work for you?",
    );
  });
});

describe('how the brief reads a commitment', () => {
  const c = (over: Partial<Commitment> = {}): Commitment => ({ who: 'Ana', what: 'show you a working demo', by: '2026-11-27', sentAt: '2026-11-24T10:00:00Z', ...over });

  it('counts the days, on the day and after', () => {
    assert.equal(dueIn('2026-11-27', WED), '2 days left');
    assert.equal(dueIn('2026-11-26', WED), '1 day left');
    assert.equal(dueIn('2026-11-25', WED), 'due today');
    assert.equal(dueIn('2026-11-24', WED), '1 day overdue');
    assert.equal(dueIn('2026-11-20', WED), '5 days overdue');
  });

  it('says whether it was made, drafted or missing', () => {
    assert.equal(commitmentLine(c(), WED), 'committed: show you a working demo — to Ana, by Fri 27 Nov, 2 days left');
    assert.equal(commitmentLine(c({ sentAt: null }), WED), 'commitment drafted, not sent: show you a working demo — to Ana, by Fri 27 Nov');
    assert.equal(commitmentLine(null, WED), 'no one is expecting this yet');
  });
});
