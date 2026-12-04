// Test clock for the synthetic suite.
//
// The synthetic fixtures were recorded on 2026-10-04, and the server's live-call
// window (`limits.cutoff` in shared/session.mjs) closes at 2026-10-04T16:00:00Z.
// Running those assertions against the wall clock makes them rot: sessions
// "expire" and every call path reports CALL_CUTOFF once the date has passed.
//
// This preload starts the process clock at PLAYLOGUE_TEST_NOW (default
// 2026-10-04T12:00:00Z) and lets it advance in real time, so timeouts, ordering
// and elapsed-time checks still behave normally. It only affects test
// processes; product code, fixture dates and the call window are unchanged.
const RealDate = Date;
const epoch = RealDate.parse(process.env.PLAYLOGUE_TEST_NOW ?? '2026-10-04T12:00:00Z');
if (Number.isNaN(epoch)) throw new Error('PLAYLOGUE_TEST_NOW must be an ISO-8601 timestamp');
const startedAt = RealDate.now();
const now = () => epoch + (RealDate.now() - startedAt);

class TestDate extends RealDate {
  constructor(...args) {
    if (args.length === 0) super(now());
    else super(...args);
  }
  static now() {
    return now();
  }
}

globalThis.Date = TestDate;
