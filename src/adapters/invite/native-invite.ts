// The only module that talks to modules/invite-native.
import { InviteNative as RawInviteNative } from '../../../modules/invite-native'

import type { InviteNativePort } from './port'

export const InviteNative: InviteNativePort | null = RawInviteNative
