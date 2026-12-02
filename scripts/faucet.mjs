import {reader} from '../chain.js'

export async function fund(account) {
  if (Number(await reader.getChainId()) !== 61999) throw Error('Unexpected test network')
  const response = await fetch('https://studio.genlayer.com/api',{
    method:'POST',headers:{'content-type':'application/json'},
    body:'{"jsonrpc":"2.0","id":1,"method":"sim_fundAccount","params":['+JSON.stringify(account.address)+',1000000000000000000]}'
  })
  const result = await response.json()
  if (!response.ok || result.error) throw Error('Studionet faucet refused test funding: '+JSON.stringify(result.error))
  if (await reader.getBalance({address:account.address}) <= 0n) throw Error('Studionet faucet did not credit the wallet')
}
