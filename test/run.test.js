import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { run, API } from '../index.js';

const fx = JSON.parse(readFileSync(new URL('./fixtures.json', import.meta.url), 'utf8'));
const routes = {
  "/v1/memecoin/launches?limit=5": "launches",
  "/v1/memecoin/launches?limit=10": "launches",
  "/v1/memecoin/launches?limit=20": "launches",
  "/v1/memecoin/launches?limit=50": "launches"
};
let calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url));
  calls.push({ url: String(url), init });
  const name = routes[u.pathname + u.search] ?? routes[u.pathname];
  if (!name) return new Response(JSON.stringify({ error: { message: 'unexpected ' + u.pathname + u.search } }), { status: 404 });
  return new Response(JSON.stringify({ data: fx[name], cost_usd: 0.001, cached: false }), { status: 200, headers: { 'content-type': 'application/json' } });
};
process.env.MEMECOINAPI_KEY = 'c2a_test';

const cases = [
  {
    "args": {
      "_": [],
      "limit": "5"
    },
    "path": "/v1/memecoin/launches?limit=5",
    "body": null
  }
];

for (const c of cases) {
  test('run ' + JSON.stringify(c.args), async () => {
    calls = [];
    const out = await run(c.args);
    assert.ok(out && out.text.length > 0, 'prints something');
    assert.ok(calls.some((x) => x.url === API + c.path), 'calls ' + c.path + ', got ' + calls.map((x) => x.url).join(', '));
    assert.equal(calls[0].init.headers.authorization, 'Bearer c2a_test');
    if (c.body) assert.deepEqual(JSON.parse(calls.find((x) => x.url === API + c.path).init.body), c.body);
  });
}

test('filters tokens by min dev buy', async () => {
  const result = await run({
    limit: '5',
    'min-dev-buy': '1'
  });

  assert.equal(result.data.launches.length, 1);
  assert.equal(result.data.launches[0].symbol, 'DEBTDOG');
});

test('accepts decimal min dev buy', async () => {
  const result = await run({
    limit: '5',
    'min-dev-buy': '0.5'
  });

  assert.equal(result.data.launches.length, 1);
  assert.equal(result.data.launches[0].symbol, 'DEBTDOG');
});

test('rejects invalid min dev buy', async () => {
  const cases = ['-1', 'abc', 'Infinity'];

  for (const value of cases) {
    await assert.rejects(
      run({ 'min-dev-buy': value }),
      /Invalid --min-dev-buy/
    );
  }
});

test('filters tokens by min market cap in snapshot and watch modes', async () => {
  const caps = fx.launches.launches.map((t) => t.market_cap_usd).sort((a, b) => a - b);
  const top = caps.at(-1);
  assert.ok(caps[0] < top, 'the fixture has different market caps');

  for (const mode of [{}, { watch: true, once: true }]) {
    const { data } = await run({ ...mode, 'min-mcap': String(top) });
    assert.deepEqual(data.launches.map((t) => t.market_cap_usd), caps.filter((cap) => cap === top));
    assert.equal((await run({ ...mode, 'min-mcap': '0' })).data.launches.length, caps.length);
    assert.equal((await run({ ...mode, 'min-mcap': String(top + 1) })).data.launches.length, 0);
  }
});

test('rejects invalid min market cap', async () => {
  // `true` is what the parser gives for a flag without a value.
  for (const value of ['-1', 'abc', 'Infinity', true]) {
    await assert.rejects(run({ 'min-mcap': value }), /Invalid --min-mcap/);
  }
});

test('rejects invalid limit', async () => {
  for (const value of ['0', '51', 'foo', '-5', '2.5']) {
    await assert.rejects(run({ limit: value }), /Invalid --limit/);
  }
});

test('accepts limit 10 and omitted limit', async () => {
  assert.ok((await run({ limit: '10' })).text.length > 0);
  assert.ok((await run({})).text.length > 0);
});

test('rejects invalid interval', async () => {
  const cases = ['0', '0.5', '-1', 'abc'];

  for (const value of cases) {
    await assert.rejects(
      run({ interval: value }),
      /Invalid interval/
    );
  }
});

test('watch mode filters tokens by min dev buy', async () => {
  const result = await run({
    watch: true,
    once: true,
    'min-dev-buy': '1'
  });

  assert.equal(result.data.launches.length, 1);
  assert.equal(result.data.launches[0].symbol, 'DEBTDOG');
});

test('watch with json emits newline-delimited JSON', async () => {
  const lines = [];
  const orig = console.log;
  console.log = (s) => lines.push(s);
  try { await run({ _: [], watch: true, json: true, once: true }); } finally { console.log = orig; }
  assert.ok(lines.length > 0, 'emits at least one line');
  for (const line of lines) assert.ok(JSON.parse(line).mint, 'line parses as JSON with mint');
});

test('watch recovers from a transient API error', async () => {
  const f = globalThis.fetch;
  let polls = 0;
  globalThis.fetch = async (url, init) => {
    polls += 1;
    if (polls === 1) throw new Error('502 Bad Gateway');
    return f(url, init);
  };
  const errors = [];
  const orig = console.error;
  console.error = (...a) => errors.push(a.join(' '));
  try {
    const result = await run({ watch: true, once: true });
    assert.ok(result.data.launches.length > 0, 'second poll succeeds');
  } finally { globalThis.fetch = f; console.error = orig; }
  assert.equal(polls, 2);
  assert.ok(errors.some((s) => s.includes('502')), 'failure is logged');
});

test('a missing key fails before any request', async () => {
  const k = process.env.MEMECOINAPI_KEY; delete process.env.MEMECOINAPI_KEY; calls = [];
  await assert.rejects(run(cases[0].args), (e) => e.code === 'missing_api_key');
  assert.equal(calls.length, 0);
  process.env.MEMECOINAPI_KEY = k;
});

test('an API error comes through with its message', async () => {
  const f = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { message: 'Out of credit', code: 'insufficient_credit' } }), { status: 402 });
  await assert.rejects(run(cases[0].args), /Out of credit/);
  globalThis.fetch = f;
});
