/** On screen the practice network is "Practice money"; technical network names stay in code. */
export function clusterDisplayLabel(cluster: { id: string; label: string }): string {
  return cluster.id === 'solana:devnet' ? 'Practice money' : cluster.label
}
