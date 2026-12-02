import {createAccount,createClient} from 'genlayer-js'
import {chain,reader} from '../chain.js'
import {fund} from '../scripts/faucet.mjs'
import {transactionFees} from '../fees.js'

export function installAcceptance({setIdentity,eventNotice,setWriter}) {
  let generation = 0
  const funded = new Set()
  const accounts = Array.from({length:2},()=>createAccount())
  const panel = document.createElement('aside')
  panel.id = 'acceptance'
  panel.innerHTML = '<p>Acceptance build · ephemeral browser wallets</p><button data-role="0">Editor</button><button data-role="1">Auditor</button><button id="test-disconnect">Disconnect</button><button id="test-reset">Reset wallets</button><p id="test-addresses"></p>'
  document.body.prepend(panel)
  const addresses = panel.querySelector('#test-addresses')
  const refresh = () => {addresses.textContent = accounts.map(account=>account.address).join(' / ')}
  refresh()
  panel.querySelector('#test-disconnect').onclick = () => { generation++; setIdentity({}) }
  panel.querySelector('#test-reset').onclick = () => {
    generation++
    setIdentity({})
    accounts.splice(0,2,createAccount(),createAccount())
    refresh()
  }
  panel.querySelectorAll('[data-role]').forEach(node=>node.onclick=async()=>{
    const current = ++generation
    const account = accounts[Number(node.dataset.role)]
    try {
      if (!funded.has(account.address)) {await fund(account); funded.add(account.address)}
    } catch (error) {eventNotice(error.message);return}
    if (current !== generation) return
    setIdentity({selected:{info:{name:'Ephemeral test signer'}},address:account.address,network:'0xf22f'})
    setWriter(async (payload, identity) => {
      if (current !== generation || identity.toLowerCase() !== account.address.toLowerCase()) throw Error('Acceptance wallet changed.')
      return createClient({chain,account}).writeContract({...payload,value:0n,leaderOnly:false,fees:await transactionFees(reader,account.address)})
    })
    eventNotice('Ephemeral acceptance wallet selected.')
  })
}
