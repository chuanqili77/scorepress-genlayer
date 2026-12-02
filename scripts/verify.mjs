import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {reader,read,consensusAgreed,leaderReceipt} from '../chain.js'

const file = name => readFile(new URL('../'+name,import.meta.url),'utf8')
const deployment = JSON.parse(await file('evidence/deployment.json'))
const address=deployment.address
const source=await file('contracts/scorepress.py')
assert.equal(Number(await reader.getChainId()),61999)
assert.equal(await reader.getContractCode(address),source)
assert.equal(createHash('sha256').update(source).digest('hex'),deployment.sha256)
const lint=await file('evidence/lint.txt')
assert.match(lint,/Lint passed/)
assert.ok(lint.includes(deployment.sha256))

async function verify(hash,sender,error) {
  const tx=await reader.getTransaction({hash})
  assert.equal(tx.statusName,'FINALIZED')
  assert.ok(consensusAgreed(tx))
  assert.equal(tx.to_address.toLowerCase(),address.toLowerCase())
  if (sender) assert.equal(tx.from_address.toLowerCase(),sender.toLowerCase())
  const leader=leaderReceipt(tx)
  if (error) {
    assert.notEqual(leader.execution_result,'SUCCESS')
    assert.ok(JSON.stringify(leader.result.payload).includes(error))
  } else assert.equal(leader.execution_result,'SUCCESS')
  console.log(hash,tx.statusName,leader.execution_result,error ?? '')
}
await verify(deployment.hash)
const script=JSON.parse(await file('evidence/script.json'))
assert.equal(script.address,address)
assert.ok(script.cases.some(item=>item.firstVersion.status==='CONFLICT' && item.final.version===2))
assert.ok(script.cases.some(item=>item.firstVersion.status==='VERIFIED' && item.final.version===1))
for (const item of script.cases) {
  assert.equal(item.final.status,'PUBLISHED')
  for (const tx of Object.values(item.transactions)) await verify(tx.hash,tx.sender,tx.expectedError)
  assert.deepEqual(await read(address,'get_issue',[item.id]),item.final)
  assert.deepEqual(await read(address,'get_version',[item.id,1]),item.firstVersion)
  assert.deepEqual(await read(address,'get_version',[item.id,item.final.version]),item.edition)
}
const browser=JSON.parse(await file('evidence/browser.json'))
for (const [method,hash] of Object.entries(browser.hashes)) await verify(hash,browser.signers[method==='audit'?1:0])
assert.equal(browser.final.status,'PUBLISHED')
assert.deepEqual(await read(address,'get_issue',[browser.id]),browser.final)
assert.deepEqual(await read(address,'get_version',[browser.id,browser.final.version]),browser.sheet)
