import { atom } from 'nanostores'

import { isSpqrLaunchSplashHost } from '@/store/spqr-launch-splash'

/** Suppresses SPQR windows until first-launch setup has resolved. */
export const $spqrOnboardingOpen = atom(isSpqrLaunchSplashHost())
export const $spqrOnboardingForced = atom(false)

export function openSpqrOnboarding(force = false) {
  $spqrOnboardingForced.set(force)
  $spqrOnboardingOpen.set(true)
}

export function closeSpqrOnboarding() {
  $spqrOnboardingForced.set(false)
  $spqrOnboardingOpen.set(false)
}
