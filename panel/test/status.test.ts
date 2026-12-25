import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noContainers, shortStatus } from '../src/containers.ts';

test('a container says how it is in a few letters, and keeps what is wrong', () => {
  const up = (status: string) => shortStatus({ running: true, status });
  assert.equal(up('Up 3 hours'), 'Up 3 h');
  assert.equal(up('Up 2 days (healthy)'), 'Up 2 days');
  assert.equal(up('Up About an hour'), 'Up 1 h');
  assert.equal(up('Up About a minute'), 'Up 1 min');
  assert.equal(up('Up Less than a second'), 'Up 1 s');
  assert.equal(up('Up 5 minutes (unhealthy)'), 'Up 5 min (unhealthy)');
  assert.equal(shortStatus({ running: false, status: 'Exited (0) 2 days ago' }), 'Exited');
});

test('no containers, Docker off and no Docker are three different things', () => {
  assert.equal(noContainers({}), 'No containers');
  assert.equal(noContainers({ dockerDown: 'stopped' }), "Docker isn't running");
  assert.equal(noContainers({ dockerDown: 'missing' }), "Docker isn't installed");
});
