import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile, writeFile} from 'node:fs/promises'
import {createAccount, createClient} from 'genlayer-js'
import {chain, reader, waitForFinality} from '../chain.js'

import {transactionFees} from '../fees.js'
import {fund} from './faucet.mjs'

const source = await readFile(new URL('../contracts/scorepress.py', import.meta.url), 'utf8')
const target = new URL('../evidence/deployment.json', import.meta.url)
const prior = JSON.parse(await readFile(target,'utf8'))
const sha256 = createHash('sha256').update(source).digest('hex')
const account = createAccount()
const client = createClient({chain, account})
assert.equal(Number(await client.getChainId()), 61999)
assert.equal(BigInt(await client.request({method:'eth_gasPrice', params:[]})), 0n)
if (prior.hash) assert.equal(prior.sha256,sha256,'Use a separate deployment record for changed source')
let hash = prior.hash
if (!hash) {
  await fund(account)
  const fees = await transactionFees(client,account.address)
  console.log('Protocol fee quote (test wei)',fees.feeValue.toString())
  hash = await client.deployContract({code:source,args:[],leaderOnly:false,fees})
}
const save = value => writeFile(target, JSON.stringify(value,null,2)+'\n')
if (!prior.hash) await save({hash,sha256})
console.log(hash)
const receipt = await waitForFinality(hash, status => console.log(status))
const address = receipt.data.contract_address
assert.match(address,/^0x[0-9a-f]{40}$/i)
assert.equal(await reader.getContractCode(address),source)
await save({address,hash,sha256,chainId:61999,status:'FINALIZED',execution:'SUCCESS'})
console.log(address)
