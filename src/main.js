import './style.css'
import {wallets} from './wallet.js'
import {reader,read,explorer,waitForFinality} from '../chain.js'
import deployment from '../evidence/deployment.json'
import cases from '../evidence/cases.json'

const $ = id => document.getElementById(id)
const esc = value => String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[ch])
const abbrev = value => value ? value.slice(0,6)+'…'+value.slice(-4) : ''
const equal = (a,b) => !!a && !!b && a.toLowerCase() === b.toLowerCase()
const address = deployment.address
const source = game => 'https://statsapi.mlb.com/api/v1.1/game/'+game+'/feed/live?fields=gamePk,gameData,status,detailedState,teams,away,home,abbreviation,liveData,linescore,innings,num,runs'
const statusLabels = {DRAFT:'Awaiting audit',CONFLICT:'Correction required',VERIFIED:'Verified',PUBLISHED:'Published'}
let identity = {}, current, sheet, number, version, revision = 0, busy = false, latestHash, pendingRead, selectedCell
let localReceipts = {}
const prompt = $('prompt')
$('app').innerHTML = `
<header><a class="logo" href="./">SCORE<span>PRESS</span></a><a href="#editions" class="nav-link">Editions</a><button id="connect">Connect Wallet</button></header>
<aside id="network" hidden><b>Wrong network.</b> <button id="switch">Switch to Stable Studionet</button></aside>
<section class="mast"><div><p>THE BOX SCORE AUDIT DESK</p><h1>Check<br>every inning<span>.</span></h1></div><div class="mast-aside"><p>Lock a game sheet. Compare it with MLB’s final feed. Publish the audited edition.</p><button id="new" class="ink-btn">File a score sheet <span aria-hidden="true">→</span></button></div></section>
<section id="press" class="press" aria-label="Score sheet"><div id="board" aria-live="polite"></div><div id="inspection" aria-live="polite"></div><div id="actions"></div></section>
<section id="editions" class="edition"><div><p class="kicker">OPEN EDITION</p><h2>Read the tape.</h2></div><div><form id="lookup"><label for="lookup-id">Issue number</label><div class="row"><input id="lookup-id" type="number" min="1" required><button>Open issue</button></div></form><div class="examples" id="examples"></div></div></section>
<section id="filing" class="edition filing" hidden><div><p class="kicker">EDITOR’S DESK</p><h2>Set the type.</h2><p id="filing-note">Use the MLB Game ID and enter each team's runs in inning order.</p></div><form id="draft">
<label>MLB Game ID<input name="game" type="number" min="1" max="99999999" placeholder="813024" required></label>
<label>Away runs by inning<input name="away" placeholder="0,0,1,0,0,0,0,0,0" required></label>
<label>Home runs by inning<input name="home" placeholder="0,0,0,0,2,0,0,0,X" required></label>
<p class="hint">Use commas. Enter X if the final home half was skipped.</p><button id="file" class="ink-btn">Review score sheet</button>
</form></section>
<aside id="activity" aria-live="polite" hidden></aside>
<footer><strong>SCOREPRESS</strong><span>Stable Studionet · 61999</span>${address ? `<a href="${explorer}/address/${address}">Contract</a>` : ''}</footer>`

const canWrite = () => address && identity.address && Number(identity.network) === 61999 && !identity.connecting && !busy && !pendingRead

function setIdentity(value) {
  if (identity.address && (identity.address !== value.address || identity.network !== value.network) && $('disconnect')) prompt.close()
  identity = value
  $('connect').textContent = value.connecting ? 'Connecting…' : value.address ? abbrev(value.address)+' ▾' : 'Connect Wallet'
  $('connect').disabled = !!value.connecting
  $('network').hidden = !value.address || Number(value.network) === 61999
  controls()
}
const wallet = wallets(setIdentity)
let sign = (payload,account) => wallet.write(payload,account)
const sum = cells => cells.reduce((total,cell)=>total+(typeof cell==='number'?cell:0),0)
const txLink = hash => `${explorer}/tx/${hash}`
function message(text) {
  $('activity').hidden = !text
  $('activity').innerHTML = text ? `<span>${esc(text)}</span> ${latestHash ? `<a href="${txLink(latestHash)}">Transaction</a>` : ''} ${pendingRead ? '<button id="retry">Read again</button>' : ''}` : ''
  if ($('retry')) $('retry').onclick = readResult
}
function compare(side, inning) {
  if (!sheet?.official) return false
  return sheet.draft[side][inning] !== sheet.official.runs[side][inning]
}
function render(note='') {
  if (!sheet || !current) {
    $('board').innerHTML = `<div class="score-empty"><span>INNINGS / RUNS</span><h2>Press room</h2><p>${esc(note || 'Open a public issue to inspect the score tape.')}</p></div>`
    $('inspection').replaceChildren()
    controls()
    return
  }
  const historical = version !== current.version
  const status = historical ? sheet.status : current.status
  const labels = sheet.official?.teams ?? ['AWAY','HOME']
  const total = Math.max(sheet.draft[0].length,sheet.official?.runs[0].length ?? 0)
  const innings = Array.from({length:total},(_,i)=>i)
  const corrections = innings.filter(i=>compare(0,i)||compare(1,i)).map(i=>i+1)
  const remembered = cases.find(item=>item.id===number)
  const transactions = {...remembered?.transactions,...localReceipts[number]}
  $('board').innerHTML = `<div class="score-meta"><span>GAME ${current.game} / ISSUE ${number}</span><span class="stamp ${status.toLowerCase()}">${statusLabels[status]}</span></div>
    <div class="marquee"><div><span>${esc(labels[0])}</span><strong>${sum(sheet.draft[0])}</strong></div><b>:</b><div><strong>${sum(sheet.draft[1])}</strong><span>${esc(labels[1])}</span></div></div>
    <div class="tape-scroll" tabindex="0" aria-label="Scrollable innings"><table><thead><tr><th scope="col">Runs</th>${innings.map(i=>`<th scope="col">${i+1}</th>`).join('')}<th scope="col">TOTAL</th></tr></thead>
    <tbody>${sheet.draft.map((cells,side)=>`<tr><th scope="row">${esc(labels[side])}</th>${innings.map(i=>`<td><button class="cell ${compare(side,i)?'delta':''}" data-cell="${side}:${i}" aria-label="${esc(labels[side])}, inning ${i+1}${compare(side,i)?', discrepancy':''}">${cells[i] ?? '—'}</button></td>`).join('')}<td class="total">${sum(cells)}</td></tr>`).join('')}</tbody></table></div>
    <div class="proof"><a href="${source(current.game)}">MLB source</a>${Object.entries(transactions).map(([label,hash])=>`<a href="${txLink(hash)}">${esc(label)}</a>`).join('')}</div>
    <div class="byline">Editor <code>${esc(current.owner)}</code>${sheet.auditor?`<br>Auditor <code>${esc(sheet.auditor)}</code>`:''}</div>
    <div class="versions"><span>VERSIONS</span>${Array.from({length:current.version},(_,i)=>`<button aria-pressed="${i+1===version}" data-version="${i+1}">V${i+1}</button>`).join('')}</div>`
  $('board').querySelectorAll('[data-cell]').forEach(button=>button.onclick=()=>{
    selectedCell=button.dataset.cell.split(':').map(Number)
    inspect(corrections)
  })
  $('board').querySelectorAll('[data-version]').forEach(button=>button.onclick=()=>
    openIssue(number,Number(button.dataset.version)).catch(error=>message(error.message)))
  inspect(corrections)
  controls()
}
function inspect(corrections) {
  const output = $('inspection')
  if (selectedCell) {
    const [side,i] = selectedCell
    const label = sheet.official?.teams[side] ?? ['Away','Home'][side]
    output.innerHTML = `<b>${esc(label)} / INNING ${i+1}</b><span>Filed ${sheet.draft[side][i] ?? '—'} · MLB ${sheet.official?.runs[side][i] ?? '—'}</span>`
  } else output.innerHTML = `<b>${corrections.length ? 'MARKED FOR CORRECTION' : 'SCORE TAPE'}</b><span>${corrections.length ? 'Inspect innings '+corrections.join(', ') : 'Select any inning cell to inspect it.'}</span>`
}
function controls() {
  if (!$('file')) return
  $('file').disabled = !canWrite()
  const container = $('actions')
  container.replaceChildren()
  if (!sheet || !current || version!==current.version) return
  const owner = equal(current.owner,identity.address)
  const status = current.status
  const descriptions = {DRAFT:'Any connected wallet can audit this locked score sheet.',CONFLICT:'The editor can file a corrected version. This tape stays in history.',VERIFIED:'Only the editor can publish this verified version.',PUBLISHED:'This verified sheet is available for download.'}
  container.innerHTML = `<p>${descriptions[status]}</p>`
  function action(id,label,handler,disabled=false) {
    const button=document.createElement('button')
    button.id=id
    button.textContent=label
    button.disabled=disabled
    button.onclick=handler
    container.append(button)
  }
  if (status==='DRAFT') action('audit','Audit against MLB',()=>confirm('audit',[number,version],'Verify issue '+number+' / V'+version),!canWrite())
  if (status==='CONFLICT' && owner) action('revise','File correction',()=>showDraft(true),!canWrite())
  if (status==='VERIFIED' && owner) action('publish','Publish verified edition',()=>confirm('publish',[number,version],'Publish issue '+number+' / V'+version),!canWrite())
  if (status==='PUBLISHED') action('export','Download verified JSON',download)
}
function download() {
  if (current.status!=='PUBLISHED' || version!==current.version) return
  const transactions = {...cases.find(item=>item.id===number)?.transactions,...localReceipts[number]}
  const blob = new Blob([JSON.stringify({issue:number,version,contract:address,chainId:61999,source:source(current.game),edition:current,sheet,transactions},null,2)],{type:'application/json'})
  const href = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href=href
  link.download='scorepress-'+number+'-v'+version+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(href),1000)
}
async function openIssue(id, requested) {
  if (!address || !Number.isSafeInteger(id) || id<1) throw Error('Enter a valid issue number.')
  const token = ++revision
  const record=await read(address,'get_issue',[id])
  const v=requested ?? record?.version
  const data=record && await read(address,'get_version',[id,v])
  if (token!==revision) return
  if (!record || !data) throw Error('That issue or version was not found.')
  current=record
  sheet=data
  number=id
  version=v
  selectedCell=undefined
  $('lookup-id').value=id
  history.replaceState(null,'','#issue-'+id+'-v'+v)
  render()
  return {record,data}
}
function showDraft(correction=false) {
  const form=$('draft')
  form.dataset.issue=correction?String(number):''
  form.elements.game.readOnly=correction
  form.elements.game.value=correction?current.game:''
  form.elements.away.value=correction?sheet.draft[0].join(','):''
  form.elements.home.value=correction?sheet.draft[1].join(','):''
  $('filing-note').textContent=correction?'File a new version. The current comparison remains in the edition history.':'Use the MLB Game ID and enter each team’s runs in inning order.'
  $('filing').hidden=false
  $('filing').scrollIntoView()
}
function dialog(html) {
  prompt.innerHTML=`<button id="dismiss" aria-label="Close">×</button>${html}`
  $('dismiss').onclick=()=>prompt.close()
  if (!prompt.open) prompt.showModal()
}
async function connect(option) {
  try {await wallet.connect(option);prompt.close();message('')}
  catch (error) {message('Wallet authorization failed. '+error.message)}
}
function chooser() {
  const options=identity.options ?? []
  dialog(`<h2>Choose wallet</h2>${options.length ? options.map((item,i)=>`<button class="wallet-option" data-wallet="${i}">${esc(item.info.name)}</button>`).join(''):'<p>No wallet extension detected. Install MetaMask or OKX Wallet.</p>'}`)
  prompt.querySelectorAll('[data-wallet]').forEach(button=>button.onclick=()=>!identity.connecting && connect(options[Number(button.dataset.wallet)]))
}
$('connect').onclick=async()=>{
  if (!identity.address) {
    if (identity.options?.length===1) return connect(identity.options[0])
    return chooser()
  }
  const account=identity.address
  dialog(`<h2>${esc(identity.selected.info.name)}</h2><p><code>${esc(account)}</code></p><p>${Number(identity.network)===61999?'Stable Studionet':esc(identity.network)}</p><p id="balance">Reading balance…</p><button id="copy">Copy address</button> <button id="disconnect">Disconnect</button> <button id="change">Change wallet</button>`)
  $('copy').onclick=()=>navigator.clipboard.writeText(account).then(()=>{$('copy').textContent='Copied'}).catch(()=>message('Clipboard unavailable.'))
  $('disconnect').onclick=()=>{wallet.disconnect();setIdentity({});prompt.close()}
  $('change').onclick=chooser
  const balance=$('balance')
  try {balance.textContent=(await reader.getBalance({address:account})).toString()+' test wei'}
  catch {balance.textContent='Balance unavailable'}
}
$('switch').onclick=()=>wallet.switchNetwork().catch(error=>message(error.message))
const businessErrors={EDITOR_ONLY:'Only the original editor can take this action.',VERIFIED_CURRENT_DRAFT_REQUIRED:'Publish requires the current version to pass audit.',GAME_NOT_FINAL:'The official game is still open or lacks a supported final result.',DRAFT_NO_LONGER_CURRENT:'This version has already been audited or superseded.',ISSUE_ALREADY_EXISTS:'This wallet already has an issue for that game.',INVALID_RUNS:'Use comma-separated whole numbers and X only for an unplayed final home half.'}
async function readResult() {
  const data=pendingRead
  if (!data) return
  try {
    let id=data.args[0]
    if (data.method==='submit')
      id=Number(await reader.readContract({address,functionName:'lookup',args:[data.account,data.args[0]],transactionHashVariant:'latest-final'}))
    localReceipts[id]={...localReceipts[id],[data.method+' '+latestHash.slice(2,8)]:latestHash}
    const result=await openIssue(id)
    if (!result) throw Error('The score sheet did not load.')
    const state=result.record.status
    if (data.method === 'audit') {
      const audited = await read(address,'get_version',[id,data.args[1]])
      if (!['VERIFIED','CONFLICT'].includes(audited?.status)) throw Error('The audited version did not return a verdict.')
    }
    if (data.method === 'publish' && state !== 'PUBLISHED') throw Error('The publication was not visible.')
    pendingRead=undefined
    if (['submit','revise'].includes(data.method)) $('filing').hidden=true
    $('press').scrollIntoView()
    message('Finalized · Success · '+statusLabels[state])
  } catch (error) {message('Execution succeeded. Readback failed: '+error.message)}
  controls()
}
function confirm(method,args,description) {
  if (!canWrite()) return
  const account=identity.address
  dialog(`<h2>Confirm edition action</h2><p>${esc(description)}</p><dl><dt>Wallet</dt><dd>${esc(account)}</dd><dt>Network</dt><dd>Stable Studionet · 61999</dd><dt>Protocol fee</dt><dd>Quoted in test GEN at submission</dd></dl><button id="sign">Sign in wallet</button>`)
  $('sign').onclick=async()=>{
    prompt.close()
    busy=true
    latestHash=undefined
    controls()
    message('Waiting for signature…')
    try {
      latestHash=await sign({address,functionName:method,args},account)
      message('Submitted · waiting for consensus')
      await waitForFinality(latestHash,status=>message('Transaction · '+status))
      pendingRead={account,method,args}
      await readResult()
    } catch (error) {
      const reason=Object.keys(businessErrors).find(key=>error.message.includes(key))
      message(reason?businessErrors[reason]:error.message)
    } finally {busy=false;controls()}
  }
}
function showIssue(id, version) {
  openIssue(id, version).then(()=>$('press').scrollIntoView()).catch(error=>message(error.message))
}
$('new').onclick=()=>showDraft()
$('lookup').onsubmit=event=>{event.preventDefault();showIssue(Number($('lookup-id').value))}
$('examples').innerHTML=cases.map(item=>`<button data-issue="${item.id}" data-edition="${item.version}">${esc(item.title)}</button>`).join('')
$('examples').querySelectorAll('button').forEach(button=>button.onclick=()=>showIssue(Number(button.dataset.issue),Number(button.dataset.edition) || undefined))
$('draft').onsubmit=event=>{
  event.preventDefault()
  const fields=new FormData(event.target)
  const issue=Number(event.target.dataset.issue)
  const game=Number(fields.get('game'))
  const scores=['away','home'].map(key=>fields.get(key).replaceAll(/\s/g,'').toUpperCase())
  confirm(issue?'revise':'submit',[issue || game,...scores],(issue?'File correction for issue '+issue:'File MLB game '+game)+' · away '+scores[0]+' · home '+scores[1])
}
if (import.meta.env.VITE_BROWSER_ACCEPTANCE==='1') {
  import('./test-wallet.js').then(({installAcceptance})=>{
    installAcceptance({setIdentity,eventNotice:message,setWriter:writer=>{sign=writer}})
  }).catch(error=>message('Acceptance signer unavailable: '+error.message))
}
render('Reading finalized issue…')
const deep=/^#issue-(\d+)(?:-v(\d+))?$/.exec(location.hash)
if (address && (deep || cases.length)) openIssue(deep?Number(deep[1]):cases[0].id,deep?.[2]?Number(deep[2]):undefined).catch(error=>render(error.message))
else render(address?'Open an issue by number.':'Deployment details are unavailable.')
