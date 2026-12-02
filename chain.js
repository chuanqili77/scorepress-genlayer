import {createClient} from 'genlayer-js'
import {studionet} from 'genlayer-js/chains'

export const chain = studionet
export const explorer = 'https://explorer-studio.genlayer.com'
export const reader = createClient({chain})

export async function read(address, functionName, args) {
  const result = await reader.readContract({address, functionName, args, transactionHashVariant:'latest-final'})
  return result ? JSON.parse(result) : null
}

export const consensusAgreed = tx => tx.result_name === 'MAJORITY_AGREE' || tx.result === 'MAJORITY_AGREE'
export function leaderReceipt(tx) {
  const receipts = [tx.consensus_data?.leader_receipt].flat()
  return receipts.find(item => item?.mode === 'leader')
}
export async function waitForFinality(hash, onStatus = () => {}) {
  for (let attempt = 0; attempt < 120; attempt++) {
    const tx = await reader.getTransaction({hash}).catch(() => null)
    if (tx) {
      const label = tx.statusName ?? tx.status
      onStatus(label)
      if ([7, 'FINALIZED'].includes(tx.status) || label === 'FINALIZED') {
        const leader = leaderReceipt(tx)
        if (!consensusAgreed(tx) || leader?.execution_result !== 'SUCCESS') {
          const reason = typeof leader?.result?.payload === 'string' ? leader.result.payload : leader?.result?.payload?.readable
          throw Error('Finalized without successful execution.' + (reason ? ' ' + reason : ''))
        }
        return tx
      }
      if ([8, 'CANCELED', 'UNDETERMINED', 'LEADER_TIMEOUT', 'VALIDATORS_TIMEOUT'].includes(label)) {
        throw Error('Consensus stopped: ' + label)
      }
    }
    await new Promise(resolve => setTimeout(resolve, 3500))
  }
  throw Error('Finality is still unconfirmed. Use the transaction link before retrying.')
}
