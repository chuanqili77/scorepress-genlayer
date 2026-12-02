import assert from 'node:assert/strict'
import {readFile,writeFile} from 'node:fs/promises'
import {createAccount,createClient} from 'genlayer-js'
import {chain,reader,read,waitForFinality,leaderReceipt,consensusAgreed} from '../chain.js'
import {transactionFees} from '../fees.js'
import {fund} from './faucet.mjs'

const path = name => new URL('../evidence/'+name,import.meta.url)
const {address} = JSON.parse(await readFile(path('deployment.json')))
assert.equal(Number(await reader.getChainId()),61999)
const game = 813024
const url = 'https://statsapi.mlb.com/api/v1.1/game/'+game+'/feed/live?fields=gamePk,gameData,status,abstractGameState,detailedState,teams,away,home,abbreviation,liveData,linescore,innings,num,runs'
const response = await fetch(url)
assert.ok(response.ok)
const source = await response.json()
assert.equal(source.gameData.status.detailedState,'Final')
const rows = ['away','home'].map(side=>source.liveData.linescore.innings.map(inning=>inning[side].runs ?? 'X'))
const normal = rows.map(row=>row.join(','))
const conflict = rows.map(row=>row.slice())
const first = conflict[0].findIndex(cell=>cell>0)
const second = conflict[0].findIndex(cell=>cell===0)
conflict[0][first]--
conflict[0][second]++
assert.equal(conflict[0].reduce((a,b)=>a+b,0),rows[0].reduce((a,b)=>a+b,0))

const evidence = {network:61999,signer:'In-memory SDK acceptance accounts',address,sourceUrl:url,source,cases:[]}
let checkpoint = Promise.resolve()
function save() {
  checkpoint=checkpoint.then(()=>writeFile(path('script.json'),JSON.stringify(evidence,null,2)+'\n'))
  return checkpoint
}
async function run(title,correction) {
  const editor=createAccount(), auditor=createAccount()
  const record={title,editor:editor.address,auditor:auditor.address,correction,transactions:{}}
  evidence.cases.push(record)
  await Promise.all([fund(editor),fund(auditor)])
  async function send(label, signer, functionName,args,expectedError) {
    const client=createClient({chain,account:signer})
    const fees=await transactionFees(client,signer.address)
    const hash=await client.writeContract({address,functionName,args,value:0n,fees,leaderOnly:false})
    const item={hash,sender:signer.address,functionName,args,expectedError}
    record.transactions[label]=item
    console.log(title,label,hash)
    await save()
    if (expectedError) await assert.rejects(waitForFinality(hash),new RegExp(expectedError))
    const tx=expectedError?await reader.getTransaction({hash}):await waitForFinality(hash)
    assert.equal(tx.statusName,'FINALIZED')
    assert.ok(consensusAgreed(tx))
    const leader=leaderReceipt(tx)
    if (expectedError) {
      assert.notEqual(leader.execution_result,'SUCCESS')
      assert.match(JSON.stringify(leader.result.payload),new RegExp(expectedError))
      item.actualError=leader.result.payload
    } else assert.equal(leader.execution_result,'SUCCESS')
    Object.assign(item,{status:'FINALIZED',execution:leader.execution_result})
    await save()
  }
  await send('Filed',editor,'submit',[game,...(correction?conflict.map(row=>row.join(',')):normal)])
  const id=Number(await reader.readContract({address,functionName:'lookup',args:[editor.address,game],transactionHashVariant:'latest-final'}))
  assert.ok(id>0)
  record.id=id
  const state=()=>read(address,'get_issue',[id])
  const version=v=>read(address,'get_version',[id,v])
  assert.equal((await state()).status,'DRAFT')
  await send(correction?'Conflict audit':'Audit',auditor,'audit',[id,1])
  const initial=await state()
  assert.equal(initial.status,correction?'CONFLICT':'VERIFIED')
  record.firstVersion=await version(1)
  assert.deepEqual(record.firstVersion.official.runs,rows)
  if (correction) {
    await send('Conflicting publication blocked',editor,'publish',[id,1],'VERIFIED_CURRENT_DRAFT_REQUIRED')
    assert.deepEqual(await state(),initial)
    await send('Correction',editor,'revise',[id,...normal])
    assert.equal((await state()).version,2)
    await send('Correction audit',auditor,'audit',[id,2])
    assert.equal((await state()).status,'VERIFIED')
  } else {
    await send('Unauthorized publication blocked',auditor,'publish',[id,1],'EDITOR_ONLY')
    assert.deepEqual(await state(),initial)
  }
  const v=correction?2:1
  await send('Publication',editor,'publish',[id,v])
  if (!correction) await send('Repeated publication blocked',editor,'publish',[id,v],'VERIFIED_CURRENT_DRAFT_REQUIRED')
  record.final=await state()
  record.edition=await version(v)
  assert.equal(record.final.status,'PUBLISHED')
  assert.deepEqual(record.edition.draft,rows)
  assert.deepEqual(await version(1),record.firstVersion)
  await save()
}
await Promise.all([run('Clean score sheet',false),run('Same total, wrong innings',true)])
await writeFile(path('cases.json'),JSON.stringify(evidence.cases.sort((a,b)=>Number(a.correction)-Number(b.correction)).map(record=>({
  id:record.id,title:record.title,version:record.correction?1:record.final.version,
  transactions:Object.fromEntries(Object.entries(record.transactions).filter(([,item])=>item.execution==='SUCCESS').map(([name,item])=>[name,item.hash]))
})),null,2)+'\n')
