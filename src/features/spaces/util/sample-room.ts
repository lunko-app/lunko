import type { CallParticipant } from '@/adapters/calls'

// The voice room of the community preview runs on a calls adapter that connects to nobody. Its
// other people exist only in a sample room, where every one of them carries a "Sample" label; a
// room the person made, or a group read from the network, shows nobody but the person.

/** Inbox ids of the made-up people of a sample room: never a real inbox id (those are hex). */
const SAMPLE_PEER_PREFIX = 'sample-peer-'

export function isSamplePeer(participant: Pick<CallParticipant, 'inboxId'>): boolean {
  return participant.inboxId.startsWith(SAMPLE_PEER_PREFIX)
}

/** The made-up speakers of a sample room; none for any other room. */
export function sampleRoomPeers(room: {
  readonly isSample?: boolean
  readonly creatorDisplayName?: string
  readonly activeSpeakerName?: string
  readonly metadata: { readonly access: string }
}): readonly CallParticipant[] {
  if (!room.isSample) return []
  const host = room.activeSpeakerName ?? room.creatorDisplayName
  const isOpenRoom = room.metadata.access === 'public'
  const peers: CallParticipant[] = []
  if (host) {
    peers.push({
      displayName: host,
      inboxId: `${SAMPLE_PEER_PREFIX}host`,
      muted: false,
      raisedHand: false,
      role: 'host',
    })
  }
  const speaker = isOpenRoom ? 'Taras' : 'Olena'
  if (speaker !== host) {
    peers.push({
      displayName: speaker,
      inboxId: `${SAMPLE_PEER_PREFIX}speaker`,
      muted: false,
      raisedHand: false,
      role: 'speaker',
    })
  }
  if (!isOpenRoom) {
    peers.push({
      displayName: 'Marta',
      inboxId: `${SAMPLE_PEER_PREFIX}muted`,
      muted: true,
      raisedHand: false,
      role: 'speaker',
    })
  }
  return peers
}
