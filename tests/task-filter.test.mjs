import test from 'node:test';
import assert from 'node:assert/strict';
import {inTaskFilter,taskFilter} from '../lib/task-filter.ts';

const today='2026-12-23';
const task=(over={})=>({status:'todo',assigned_to:'me',archived:false,deadline:null,completed_at:null,...over});
const lists=(over)=>['open','in_progress','done_today','overdue'].filter(f=>inTaskFilter(task(over),f,'me',today));

test('unknown or missing values mean no filter',()=>{
  for(const v of [null,'','all','OPEN','constructor','__proto__'])assert.equal(taskFilter(v),null);
  assert.equal(taskFilter('done_today'),'done_today');
});
test('open, in progress and overdue',()=>{
  assert.deepEqual(lists(),['open']);
  assert.deepEqual(lists({status:'in_progress'}),['open','in_progress']);
  assert.deepEqual(lists({deadline:'2026-12-22'}),['open','overdue']);
  assert.deepEqual(lists({deadline:today}),['open']); // due today is not overdue yet
  assert.deepEqual(lists({status:'done',deadline:'2026-12-22'}),[]);
});
test('done today follows the IST day, not the UTC one',()=>{
  const done=completed_at=>lists({status:'done',completed_at});
  assert.deepEqual(done('2026-12-22T18:29:59.999Z'),[]); // 23:59:59 IST yesterday
  assert.deepEqual(done('2026-12-22T18:30:00+00:00'),['done_today']); // 00:00 IST today
  assert.deepEqual(done('2026-12-23T18:29:59.999Z'),['done_today']);
  assert.deepEqual(done('2026-12-23T18:30:00Z'),[]); // 00:00 IST tomorrow
  assert.deepEqual(done(null),[]);
  assert.deepEqual(lists({status:'todo',completed_at:'2026-12-23T06:00:00Z'}),['open']); // reopened
});
test('only my own live tasks count',()=>{
  const late={status:'in_progress',deadline:'2026-12-01'};
  assert.deepEqual(lists({...late,assigned_to:'other'}),[]);
  assert.deepEqual(lists({...late,assigned_to:null}),[]);
  assert.deepEqual(lists({...late,archived:true}),[]);
});
