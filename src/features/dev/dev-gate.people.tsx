import type { ComponentProps, PropsWithChildren, ReactElement } from 'react'

import type { ClusterUiSelect } from '@/features/cluster/ui/cluster-ui-select'

// The build for people: no device check tools (owner rule B-09). Metro picks this file over
// dev-gate.tsx when LUNKO_DEVICE_TOOLS=0 (metro.config.js); type imports leave no code behind.

export function DevNetworkSelect(_props: ComponentProps<typeof ClusterUiSelect>) {
  return null
}

export function DevShareListener() {
  return null
}

export function DevSecretTaps({ children }: PropsWithChildren) {
  return <>{children}</>
}

export function DevSettingsLinks() {
  return null
}

export function devTabScreens(_visible: boolean): ReactElement[] {
  return []
}

export function devSettingsScreens(_foregroundColor: string, _tintColor: string): ReactElement[] {
  return []
}

// Both doors offer the same names: tsc fails here when this file drifts from dev-gate.tsx.
type ToolsDoor = keyof typeof import('@/features/dev/dev-gate')
type PeopleDoor = keyof typeof import('@/features/dev/dev-gate.people')
const doorsInStep: [ToolsDoor] extends [PeopleDoor] ? ([PeopleDoor] extends [ToolsDoor] ? true : never) : never = true
void doorsInStep
