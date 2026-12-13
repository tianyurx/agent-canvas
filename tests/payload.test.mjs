import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {verifyPayload} from '../scripts/packaging/payload.mjs'

const data = kind => Buffer.from('fixture\0__TAURI_BUNDLE_TYPE_VAR_' + kind + '\0payload')
const hash = createHash('sha256').update(data('UNK')).digest('hex')
for (const format of ['msi','deb']) {
  test('validate a single ' + format + ' stamp without overlooking any other change', () => {
    const bytes = data(format.toUpperCase())
    const copy = Buffer.from(bytes)
    const proof = verifyPayload(bytes, format, hash)
    assert.equal(proof.sha256, createHash('sha256').update(copy).digest('hex'))
    assert.deepEqual(bytes,copy)
    assert.throws(() => verifyPayload(data('UNK'), format, hash))
    assert.throws(() => verifyPayload(data(format === 'msi' ? 'DEB' : 'MSI'), format, hash))
    assert.throws(() => verifyPayload(Buffer.concat([bytes,bytes]), format, hash))
    bytes[bytes.length - 1] ^= 1
    assert.throws(() => verifyPayload(bytes, format, hash))
  })
}
