import test from 'node:test';
import assert from 'node:assert/strict';
import roster from '../server/data/roster.json' with { type: 'json' };

const expectedCounts = [15, 21, 27, 42, 43, 29, 25, 20, 23, 19];
const slug = (value) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 90) || 'fighter';

test('roster covers all 10 game divisions and 264 division entries', () => {
  assert.equal(roster.divisions.length, 10);
  assert.deepEqual(roster.divisions.map((division) => division.fighters.length), expectedCounts);
  assert.equal(roster.divisions.reduce((total, division) => total + division.fighters.length, 0), 264);
});

test('the list contains 234 distinct fighters and every division has valid metadata', () => {
  const ids = [];
  for (const division of roster.divisions) {
    assert.ok(division.id);
    assert.ok(division.name);
    assert.ok(division.label);
    assert.ok(division.gender);
    assert.ok(division.fighters.every((fighter) => typeof fighter === 'string' && fighter.trim()));
    ids.push(...division.fighters.map((fighter) => `${division.id}-${slug(fighter)}`));
  }
  assert.equal(new Set(ids).size, ids.length);
  const distinctNames = new Set(roster.divisions.flatMap((division) => division.fighters.map((fighter) => fighter.toLowerCase().replace(/[.]/g, '').replace(/\s+/g, ' ').replace(/^george st-pierre$/, 'georges st-pierre'))));
  assert.equal(distinctNames.size, 234);
});

test('source metadata is present for roster provenance', () => {
  assert.match(roster.source.url, /^https:\/\//);
  assert.equal(roster.source.publisher, 'Forbes');
  assert.equal(roster.source.published, '2018-01-20');
});
