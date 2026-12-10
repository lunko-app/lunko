import Constants from 'expo-constants'
import { Platform } from 'react-native'

import { deviceFacts, type FeedbackDevice } from '@/features/feedback/util/feedback'

// The phone's model, its system, LUNKO's version and the interface language: the only facts about
// the phone that go with feedback (DECISIONS P-24). Never a serial number, a build fingerprint or
// anything else Android lists next to the model.

interface AndroidConstants {
  Brand?: string
  Model?: string
  Release?: string
}

interface IosConstants {
  interfaceIdiom?: string
}

export function readDeviceFacts(language: string): FeedbackDevice {
  const constants = Platform.constants as AndroidConstants & IosConstants
  return deviceFacts({
    appVersion: Constants.expoConfig?.version,
    brand: constants.Brand,
    build: Constants.expoConfig?.android?.versionCode,
    idiom: constants.interfaceIdiom,
    language,
    model: constants.Model,
    os: Platform.OS,
    osVersion: Platform.OS === 'android' ? constants.Release : Platform.Version,
  })
}
