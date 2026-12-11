// The only module that talks to modules/invite-native (A-02).
import { InviteNative as RawInviteNative } from '../../../modules/invite-native'

import type { InviteNativePort } from './port'

export const InviteNative: InviteNativePort | null = RawInviteNative
