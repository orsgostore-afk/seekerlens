import { clusterApiUrl } from '@solana/web3.js'
import { Cluster } from '@/components/cluster/cluster'
import { ClusterNetwork } from '@/components/cluster/cluster-network'

export class AppConfig {
  static name = 'SeekerLens'
  // MWA app identity URI (must be absolute https). Shown by the wallet during authorization.
  static uri = 'https://github.com/orsgostore-afk/seekerlens'
  // Devnet first: judges can test the full connect + sign flow with the Fake Wallet at zero cost.
  static clusters: Cluster[] = [
    {
      id: 'solana:devnet',
      name: 'Devnet',
      endpoint: clusterApiUrl('devnet'),
      network: ClusterNetwork.Devnet,
    },
    {
      id: 'solana:mainnet',
      name: 'Mainnet',
      endpoint: 'https://solana-rpc.publicnode.com',
      network: ClusterNetwork.Mainnet,
    },
  ]
}
