import { MACHINES } from './machines.js';

const weather = {
  input_schema: {
    type: 'object', required: ['location'], properties: { location: { type: 'string' } },
  },
  output_schema: { type: 'object', properties: { temperature_c: { type: 'number' } } },
};

const fixtures = [
  [MACHINES.rover, 'route', 'duration', [1080, 1140]],
  [MACHINES.station, 'grid', 'lmp_usd_per_mwh', [55, 57, 58]],
  [MACHINES.drone, 'weather', 'temperature_c', [19, 20]],
];

/** In-memory Fetch-compatible testnet simulator. @param {string} scenario @returns {typeof fetch} */
export function fixtureFetch(scenario) {
  return async (url, { method, body }) => {
    if (method === 'GET') {
      for (const [machine, prefix, , values] of fixtures) {
        if (url.endsWith(`/${machine.intent}/miners`)) {
          return Response.json({
            miners: values.map((_, index) => ({ id: `${prefix}-${'abc'[index]}` })),
          });
        }
      }
      if (url.endsWith(`/${MACHINES.drone.intent}`)) return Response.json(weather);
    } else if (method === 'POST') {
      const { intent } = JSON.parse(body);
      const fixture = fixtures.find(([machine]) => machine.intent === intent);
      if (fixture) {
        const [, prefix, field, values] = fixture;
        const miner = url.split('/').at(-1);
        const index = 'abc'.indexOf(miner.at(-1));
        if (miner === `${prefix}-${'abc'[index]}` && values[index] !== undefined) {
          const value = miner === 'grid-b' && scenario === 'guardrails' ? 125 : values[index];
          return Response.json({
            miner_id: miner, intent, result_shape: 'intent', result: { [field]: value },
            field_status: { [field]: 'ok' }, cost_usd: 0.01, signal_hash: `fixture-${miner}`,
            fulfillment: { payments: [{ miner, intent, amount_uusdc: 10000, receipt_hash: `receipt-${miner}` }] },
          });
        }
      }
    }
    return new Response(null, { status: 404 });
  };
}
