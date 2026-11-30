import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseAchievements, parseFriends, SteamWeb } from '../src/steamweb.ts';
import { validateConfig, describeChanges } from '../src/config.ts';

const KEY = '0123456789ABCDEF0123456789ABCDEF';
const ME = '76561198131731998';

test('achievements: counts and the three most recent', () => {
  const a = parseAchievements({ playerstats: { achievements: [
    { apiname: 'a', achieved: 1, unlocktime: 100, name: 'First steps' },
    { apiname: 'b', achieved: 0, unlocktime: 0, name: 'Hidden' },
    { apiname: 'c', achieved: 1, unlocktime: 300, name: 'Elden Lord' },
  ] } })!;
  assert.deepEqual(a, { done: 2, total: 3, recent: [{ name: 'Elden Lord', at: 300 }, { name: 'First steps', at: 100 }] });
  assert.equal(parseAchievements({ playerstats: { error: 'Requested app has no stats' } }), null);
});

test('friends: only those online, players first, names cleaned', () => {
  const f = parseFriends({ response: { players: [
    { personaname: 'Zed', personastate: 1 },
    { personaname: 'Off', personastate: 0 },
    { personaname: 'Amy\u0007', personastate: 3, gameextrainfo: 'Apex Legends' },
  ] } });
  assert.deepEqual(f, [{ name: 'Amy', status: 'away', game: 'Apex Legends' }, { name: 'Zed', status: 'online' }]);
});

test('asks only api.steampowered.com, with the key in the request and nowhere else', async () => {
  const asked: string[] = [];
  const fetchFn = (async (url: string) => {
    asked.push(url);
    const body = url.includes('GetFriendList') ? { friendslist: { friends: [{ steamid: '76561198000000001' }] } }
      : url.includes('GetPlayerSummaries') ? { response: { players: [{ personaname: 'Amy', personastate: 1, gameextrainfo: 'ELDEN RING' }] } }
      : { playerstats: { achievements: [{ apiname: 'x', achieved: 1, unlocktime: 5, name: 'X' }] } };
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
  }) as never;
  const web = new SteamWeb({ key: KEY, steamId: () => ME, fetchFn });
  assert.deepEqual(await web.onlineFriends(), [{ name: 'Amy', status: 'online', game: 'ELDEN RING' }]);
  assert.equal((await web.achievements(1245620))!.done, 1);
  assert.ok(asked.every((u) => u.startsWith('https://api.steampowered.com/') && u.includes(`key=${KEY}`)));
  assert.ok(asked.filter((u) => !u.includes('GetPlayerSummaries')).every((u) => u.includes(`steamid=${ME}`)));
  await web.onlineFriends();
  assert.equal(asked.length, 3, 'friends are cached for a minute');
  assert.throws(() => new SteamWeb({ key: 'nope', steamId: () => ME }), /bad Steam Web API key/);
});

test('the key is checked, and hidden in the list of changes', () => {
  assert.equal(validateConfig({ feeds: { steam: { key: KEY.toLowerCase() } } }, { mainPort: 8765 }).config.feeds?.steam?.key, KEY);
  assert.ok(validateConfig({ feeds: { steam: { key: 'short' } } }, { mainPort: 8765 }).errors.length > 0);
  const changes = describeChanges({}, { feeds: { steam: { key: KEY } } });
  assert.ok(changes.length > 0 && changes.every((c) => !c.text.includes(KEY)));
});
