export async function transactionFees(client, address) {
  const estimate = await client.estimateTransactionFees({
    leaderTimeunitsAllocation: 600n,
    validatorTimeunitsAllocation: 600n
  })
  const balance = await client.getBalance({address})
  if (balance < estimate.feeValue) throw Error('Insufficient Stable Studionet test GEN for the quoted protocol fee.')
  return {distribution:estimate.distribution,feeValue:estimate.feeValue}
}
