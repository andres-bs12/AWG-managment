import test from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_BACK_NAME_MAX, paintedName, paintedNameValid } from '../src/lib/paintedName.ts'
import { backNameTooLong } from '../src/lib/backNameInput.ts'

test('painted names keep Unicode letters and never silently shorten long names', () => {
  assert.equal(paintedName('Lü-na 2'), 'Lüna')
  assert.equal(paintedName('Maximiliane'), 'Maximiliane')
  assert.equal(paintedNameValid('Maximiliane'), false)
  assert.equal(paintedNameValid('Lüna'), true)
  assert.equal(paintedNameValid(''), false)
})
test('length is checked after uppercase expansion against the default limit of 10', () => {
  assert.equal(DEFAULT_BACK_NAME_MAX, 10)
  assert.equal(paintedNameValid('Maximilian'), true)
  assert.equal(paintedNameValid('Maximiliane'), false)
  // ß is painted as SS: five of them are ten letters.
  assert.equal(paintedNameValid('ßßßßß'), true)
  assert.equal(paintedNameValid('ßßßßßa'), false)
})
test('the staff limit replaces the default', () => {
  assert.equal(paintedNameValid('ßßß', 6), true)
  assert.equal(paintedNameValid('Bella', 4), false)
  assert.equal(backNameTooLong('Bellaa', 6), false)
  assert.equal(backNameTooLong('Bellaa', 5), true)
  assert.equal(backNameTooLong('', 5), false)
})
test('a name saved under a higher limit stays valid only while unchanged', () => {
  assert.equal(paintedNameValid('Bellaa', 5, 'BELLAA'), true)
  assert.equal(backNameTooLong('bellaa', 5, 'BELLAA'), false)
  assert.equal(paintedNameValid('Bellab', 5, 'BELLAA'), false)
})
