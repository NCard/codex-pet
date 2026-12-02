const test = require('node:test');
const assert = require('node:assert/strict');
const { Scheduler } = require('../src/utils/scheduler');

test('Unified Scheduler Unit Tests', async (t) => {
  await t.test('register, execute, pause, resume, reschedule, and unregister lifecycle', async () => {
    const sched = new Scheduler('test-lifecycle');
    let count = 0;

    const handle = sched.register(
      'demo:tick',
      () => { count += 1; },
      { intervalMs: 30, description: 'demo ticker' }
    );

    assert.equal(sched.has('demo:tick'), true);
    assert.equal(sched.list().length, 1);
    assert.equal(sched.get('demo:tick').description, 'demo ticker');

    await new Promise((r) => setTimeout(r, 85));
    assert.ok(count >= 2, `expected >= 2 runs, got ${count}`);

    handle.pause();
    const pausedCount = count;
    assert.equal(handle.getStatus().paused, true);
    await new Promise((r) => setTimeout(r, 70));
    assert.equal(count, pausedCount);

    handle.reschedule(20);
    handle.resume();
    await new Promise((r) => setTimeout(r, 55));
    assert.ok(count > pausedCount);

    handle.unregister();
    assert.equal(sched.has('demo:tick'), false);
    assert.equal(sched.list().length, 0);
  });

  await t.test('re-registering same id replaces previous timer without leak', async () => {
    const sched = new Scheduler('test-replace');
    let a = 0;
    let b = 0;

    sched.register('dup:task', () => { a += 1; }, { intervalMs: 25 });
    sched.register('dup:task', () => { b += 1; }, { intervalMs: 25 });

    await new Promise((r) => setTimeout(r, 70));
    sched.stopAll();

    assert.equal(a, 0);
    assert.ok(b >= 2);
  });

  await t.test('preventOverlap skips concurrent async runs and isolates errors', async () => {
    const sched = new Scheduler('test-overlap');
    let concurrent = 0;
    let maxConcurrent = 0;

    sched.register(
      'async:slow',
      async () => {
        concurrent += 1;
        maxConcurrent = Math.max(maxConcurrent, concurrent);
        await new Promise((r) => setTimeout(r, 60));
        concurrent -= 1;
      },
      { intervalMs: 15, preventOverlap: true }
    );

    const capturedErrors = [];
    sched.register(
      'sync:fail',
      () => { throw new Error('boom'); },
      {
        intervalMs: 25,
        onError: (err, id) => capturedErrors.push({ id, msg: err.message })
      }
    );

    await new Promise((r) => setTimeout(r, 90));
    const failStatus = sched.get('sync:fail');
    sched.stopAll();

    assert.equal(maxConcurrent, 1);
    assert.ok(failStatus.errorCount >= 2);
    assert.equal(failStatus.lastError, 'boom');
    assert.ok(capturedErrors.length >= 2);
    assert.equal(capturedErrors[0].id, 'sync:fail');
  });

  await t.test('triggerNow executes task immediately even when autoStart is false', async () => {
    const sched = new Scheduler('test-manual');
    let ran = 0;
    sched.register('manual:job', () => { ran += 1; }, { intervalMs: 10000, autoStart: false });

    assert.equal(sched.get('manual:job').paused, true);
    await sched.triggerNow('manual:job');
    assert.equal(ran, 1);
    assert.equal(sched.get('manual:job').paused, true);
    assert.equal(sched.get('manual:job').runCount, 1);
    sched.stopAll();
  });
});
