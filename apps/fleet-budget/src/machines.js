/** @typedef {'rover' | 'station' | 'drone'} MachineId */
/** @typedef {'AGREE' | 'DISAGREE' | 'UNKNOWN'} Verdict */
/** @typedef {{ value: number | null, verdict: Verdict, reason: string, scale?: 'F' }} Evidence */

export const MACHINES = Object.freeze({
  rover: {
    label: 'Delivery rover', subject: 'Route duration', intent: 'ROUTE_ETA_GENERAL',
    decision: 'Take route now?', safeAction: 'Wait before taking route',
    field: 'duration', unit: 's', absTol: 120, miners: 2,
    params: ({ origin, destination }) => ({ origin, destination }),
    act: (seconds) => seconds >= 0 && seconds <= 1800,
    action: 'Take route now', rule: 'take the route at 0–1,800 s',
  },
  station: {
    label: 'Solar charging station', subject: 'Grid price', intent: 'GRID_POWER_PRICE_GENERAL',
    decision: 'Charge from the grid now?', safeAction: 'Wait to charge',
    field: 'lmp_usd_per_mwh', unit: 'USD/MWh', absTol: 5, miners: 3,
    params: ({ node_or_zone, interval_start }) => ({ node_or_zone, interval_start }),
    act: (price) => price <= 65,
    action: 'Charge from the grid', rule: 'charge at or below 65 USD/MWh',
  },
  drone: {
    label: 'Inspection drone', subject: 'Temperature', intent: 'WEATHER_CHECK_TEMPERATURE',
    decision: 'Fly the inspection now?', safeAction: 'Keep drone grounded',
    absTol: 2, miners: 2,
    params: ({ site }) => ({ site }),
    act: (celsius) => celsius >= 5 && celsius <= 35,
    action: 'Fly the inspection', rule: 'fly at 5–35 °C',
  },
});

/** @param {MachineId} id @param {Record<string, unknown>} input */
export function makeRequest(id, input) {
  const machine = MACHINES[id];
  return {
    intent: machine.intent, params: machine.params(input), decision: machine.decision,
    safeAction: machine.safeAction, estimatedLossUsd: input.estimatedLossUsd,
  };
}

/** @param {MachineId} id @param {Evidence} evidence */
export function chooseAction(id, { verdict, value, reason, scale }) {
  const machine = MACHINES[id];
  if (verdict !== 'AGREE' || !Number.isFinite(value)) {
    return { action: machine.safeAction, explanation: reason, useful: false };
  }
  const comparable = scale === 'F' ? (value - 32) * 5 / 9 : value;
  const proceed = machine.act(comparable);
  return {
    action: proceed ? machine.action : machine.safeAction,
    explanation: `${reason} Policy: ${machine.rule}.`,
    useful: true,
  };
}
