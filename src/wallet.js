import {createClient} from 'genlayer-js'
import {chain,reader} from '../chain.js'
import {transactionFees} from '../fees.js'

const memory = 'scorepress-wallet'
const target = '0xf22f'

export function wallets(update) {
  const options = []
  let selected, address, network, dispose = () => {}
  let connecting = false
  let epoch = 0
  const notify = () => update({options: options.slice(), selected, address, network, connecting})
  function add(info, provider, fallback = false) {
    if (options.some(item => item.provider === provider || item.info.uuid === info.uuid)) return
    const index = options.findIndex(item => item.info.rdns === info.rdns && item.fallback)
    if (fallback && options.some(item => item.info.rdns === info.rdns)) return
    if (index >= 0) {
      if (selected === options[index]) return
      options.splice(index,1)
    }
    options.push({info, provider, fallback})
    notify()
  }
  window.addEventListener('eip6963:announceProvider', event => {
    const {info, provider} = event.detail
    if (info?.uuid && provider?.request) add(info, provider)
  })
  window.dispatchEvent(new Event('eip6963:requestProvider'))
  function disconnect() {
    epoch++
    dispose()
    selected = address = network = undefined
    connecting = false
    localStorage.removeItem(memory)
    notify()
  }
  async function connect(option, interactive = true) {
    const current = ++epoch
    connecting = true
    notify()
    const request = method => option.provider.request({method})
    try {
      const [accounts, chainId] = await Promise.all([
        request(interactive ? 'eth_requestAccounts' : 'eth_accounts'), request('eth_chainId')
      ])
      if (current !== epoch) return
      if (!/^0x[0-9a-f]{40}$/i.test(accounts?.[0] ?? '')) throw Error('Wallet did not authorize an account.')
      dispose()
      selected = option
      address = accounts[0]
      network = chainId
      localStorage.setItem(memory, option.info.uuid)
      const changed = accounts => {
        if (!/^0x[0-9a-f]{40}$/i.test(accounts?.[0] ?? '')) return disconnect()
        address = accounts[0]
        notify()
      }
      const chainChanged = id => { network = id; notify() }
      option.provider.on?.('accountsChanged', changed)
      option.provider.on?.('chainChanged', chainChanged)
      option.provider.on?.('disconnect', disconnect)
      dispose = () => {
        option.provider.removeListener?.('accountsChanged', changed)
        option.provider.removeListener?.('chainChanged', chainChanged)
        option.provider.removeListener?.('disconnect', disconnect)
      }
    } catch (error) {
      if (current === epoch && !interactive) disconnect()
      if (interactive) throw error
    } finally {
      if (current === epoch) { connecting = false; notify() }
    }
  }
  setTimeout(() => {
    const ethereum = window.ethereum
    for (const provider of [window.okxwallet, ...(ethereum?.providers ?? [ethereum])]) {
      if (!provider?.request) continue
      const okx = provider === window.okxwallet || provider.isOkxWallet || provider.isOKExWallet
      if (!okx && !provider.isMetaMask) continue
      const rdns = okx ? 'com.okex.wallet' : 'io.metamask'
      if (okx && options.some(item => /okx|okex/i.test(item.info.rdns + item.info.name))) continue
      add({rdns, uuid: rdns, name: okx ? 'OKX Wallet' : 'MetaMask'}, provider, true)
    }
    const remembered = options.find(item => item.info.uuid === localStorage.getItem(memory))
    if (remembered && !connecting && !selected) void connect(remembered, false)
  },250)
  return {
    connect, disconnect,
    async switchNetwork() {
      const {provider} = selected
      try {
        await provider.request({method:'wallet_switchEthereumChain',params:[{chainId:target}]})
      } catch (error) {
        if (Number(error.code) !== 4902) throw error
        await provider.request({method:'wallet_addEthereumChain',params:[{
          chainId:target, chainName:'Stable Studionet',
          rpcUrls:['https://studio.genlayer.com/api'],
          nativeCurrency:{name:'GEN',symbol:'GEN',decimals:18},
          blockExplorerUrls:['https://explorer-studio.genlayer.com']
        }]})
        await provider.request({method:'wallet_switchEthereumChain',params:[{chainId:target}]})
      }
      if (selected?.provider === provider) { network = await provider.request({method:'eth_chainId'}); notify() }
    },
    async write(payload, identity) {
      const {provider} = selected ?? {}
      if (!provider || address?.toLowerCase() !== identity?.toLowerCase()) throw Error('Wallet changed. Review the action again.')
      const [accounts,id,fees] = await Promise.all([
        provider.request({method:'eth_accounts'}), provider.request({method:'eth_chainId'}), transactionFees(reader,identity)
      ])
      if (selected?.provider !== provider || accounts?.[0]?.toLowerCase() !== identity.toLowerCase() || Number(id) !== 61999)
        throw Error('Wallet identity or network changed. Review the action again.')
      return createClient({chain, provider}).writeContract({...payload, account:identity, value:0n, leaderOnly:false, fees})
    }
  }
}
