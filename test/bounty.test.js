import test from 'node:test';
import assert from 'node:assert/strict';
import { checkInScope, loadScope } from '../src/scope.js';
import { bountyReport, bountyReports } from '../src/bounty.js';

const scope = { program: 'Example BBP', in_scope: ['*.example.com', 'api.other.test'], out_of_scope: ['blog.example.com'] };

test('scope guard allows a listed host', () => {
  assert.match(checkInScope('https://api.example.com/x', scope), /in scope/);
  assert.match(checkInScope('https://example.com/x', scope), /in scope/); // *. matches the base too
  assert.match(checkInScope('https://api.other.test/x', scope), /in scope/);
});

test('scope guard refuses a host that is not listed', () => {
  assert.throws(() => checkInScope('https://notlisted.test/x', scope), /not in scope/);
});

test('scope guard refuses an explicitly out-of-scope host even if a wildcard would match', () => {
  assert.throws(() => checkInScope('https://blog.example.com/x', scope), /OUT of scope/);
});

test('local targets are always allowed, without a scope file', () => {
  assert.match(checkInScope('http://localhost:3000/x', {}), /practice target/);
  assert.match(checkInScope('http://127.0.0.1:8080/x', {}), /practice target/);
});

test('a scope file with nothing in scope is rejected', () => {
  assert.throws(() => loadScope({ program: 'x' }), /nothing in scope/);
});

const readFinding = { kind: 'read', level: 'proven', request: { method: 'GET', path: '/api/basket/1', headers: {} }, status: 200, markers: ['alice@example.test'] };
const writeFinding = { kind: 'write', level: 'proven', request: { method: 'PATCH', path: '/api/address/7', headers: {}, body: '{"city":"x"}' }, status: 403, lied: true, gone: false, why: 'city: "Pune" -> "x"' };
const suspected = { kind: 'read', level: 'suspected', request: { method: 'GET', path: '/api/order/9', headers: {} }, why: 'same object, no owner proof' };
const ids = { other: { headers: { authorization: 'Bearer ${OTHER_TOKEN}' } } };

test('a proven read becomes a submission with curl and no live token', () => {
  const md = bountyReport(readFinding, { origin: 'https://api.example.com', program: 'Example BBP', identities: ids });
  assert.match(md, /IDOR/);
  assert.match(md, /Suggested severity:\*\* High/);
  assert.match(md, /curl -i 'https:\/\/api\.example\.com\/api\/basket\/1'/);
  assert.match(md, /\$\{OTHER_TOKEN\}/); // placeholder kept, not a real credential
  assert.match(md, /alice@example\.test/); // the proof marker
});

test('a proven write that the server lied about is Critical and says so', () => {
  const md = bountyReport(writeFinding, { origin: 'https://api.example.com', identities: ids });
  assert.match(md, /Suggested severity:\*\* Critical/);
  assert.match(md, /answered 403, the change still happened|still happened/);
});

test('a suspected finding gets no auto-report', () => {
  assert.equal(bountyReport(suspected, { origin: 'https://x.test' }), null);
});

test('bountyReports separates proven reports from confirm-by-hand', () => {
  const b = bountyReports({ findings: [readFinding, suspected] }, { origin: 'https://api.example.com', identities: ids });
  assert.equal(b.proven, 1);
  assert.equal(b.suspected, 1);
  assert.match(b.markdown, /Confirm by hand before submitting \(1\)/);
});
