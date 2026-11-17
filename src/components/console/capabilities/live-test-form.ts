/**
 * The inputs of the live-test dialog as a reducer, so the rule "a billing tick is good for one
 * run" is a pure, testable decision instead of an effect buried in the component.
 */

export interface LiveTestFormState {
  /** `''` = let the gateway pick the key. */
  credentialId: string;
  /** The operator's tick for a billed sample. */
  hasConfirmedBilling: boolean;
}

export type LiveTestFormEvent =
  | { type: 'reset' }
  | { type: 'credential'; id: string }
  | { type: 'confirm'; value: boolean }
  | { type: 'finished' };

export const INITIAL_LIVE_TEST_FORM: LiveTestFormState = {
  credentialId: '',
  hasConfirmedBilling: false,
};

/**
 * `finished` (a run ended, well or badly) withdraws the tick: the next billed run is a new
 * charge and must be confirmed again. The chosen key survives, because re-testing the same key
 * is the common follow-up.
 */
export function reduceLiveTestForm(
  state: LiveTestFormState,
  event: LiveTestFormEvent,
): LiveTestFormState {
  switch (event.type) {
    case 'reset':
      return INITIAL_LIVE_TEST_FORM;
    case 'credential':
      return { ...state, credentialId: event.id };
    case 'confirm':
      return { ...state, hasConfirmedBilling: event.value };
    case 'finished':
      return { ...state, hasConfirmedBilling: false };
  }
}
