// Run with: node --test
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseBarcode } from '../js/parse.js';
const read = s => { const { code, lot, exp } = parseBarcode(s); return { code, lot, exp }; };
test('standard box', () => assert.deepEqual(read('\\01040156309248201090975501172702282400516686119011251001\\'), { code: '04015630924820', lot: '90975501', exp: '2027-02-28' }));
test('no made-on date', () => assert.deepEqual(read('\\010761333610223710977097011728053124006908799190\\'), { code: '07613336102237', lot: '97709701', exp: '2028-05-31' }));
test('expiration before lot', () => assert.deepEqual(read('\\01006136470252531728043010258625\\'), { code: '00613647025253', lot: '258625', exp: '2028-04-30' }));
test('separator kept by scanner', () => assert.equal(read('0104015630924820109097550\x1d17270228').lot, '9097550'));
test('day 00 is month end', () => assert.equal(read('010401563092482017270200' + '1090975501').exp, '2027-02-28'));
test('ISE bottle has no date', () => assert.deepEqual(read('\\97750601_07824394700_012676\\'), { code: '07824394700', lot: '97750601', exp: null }));
test('other text is not guessed', () => assert.equal(parseBarcode('hello-12345').kind, 'unknown'));
