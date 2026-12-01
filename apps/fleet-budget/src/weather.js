const locationFields = ['location', 'site', 'city', 'city_name', 'location_name', 'address', 'query'];
const inputNames = ['input_schema', 'inputSchema', 'params_schema', 'paramsSchema', 'params', 'input', 'parameters'];
const outputNames = ['output_schema', 'outputSchema', 'result_schema', 'resultSchema', 'output', 'result', 'returns'];

/** @param {Record<string, unknown>} root @param {string[]} names */
function schemaFrom(root, names) {
  return names.map((name) => root[name]).find((schema) => schema?.properties);
}

function scaleOf(text) {
  if (typeof text !== 'string') return null;
  if (/^(c|°c|celsius|degrees_celsius)$/i.test(text)) return 'C';
  if (/^(f|°f|fahrenheit|degrees_fahrenheit)$/i.test(text)) return 'F';
  return null;
}

/**
 * Ask the public intent endpoint for the current WEATHER_CHECK_TEMPERATURE shape.
 * The offline fixture exposes input_schema.properties.location and
 * output_schema.properties.temperature_c. The repository has no live schema
 * snapshot. An unfamiliar or ambiguous shape leaves the drone grounded.
 * @param {import('../../../packages/core/src/telegraph.js').Telegraph} telegraph
 * @param {string} intent
 * @param {string} site
 */
export async function resolveWeather(telegraph, intent, site) {
  const response = await telegraph.getIntent(intent);
  const metadata = response?.intent && typeof response.intent === 'object' ? response.intent : response;
  if (!metadata || response.ok === false) return null;
  const input = schemaFrom(metadata, inputNames);
  const output = schemaFrom(metadata, outputNames);
  const location = locationFields.find((name) => input?.properties[name]?.type === 'string');
  if (!location || !output) return null;

  const params = { [location]: site };
  const unitKey = ['unit', 'units'].find((name) => Array.isArray(input.properties[name]?.enum));
  if (unitKey) {
    const celsius = input.properties[unitKey].enum.find((value) => scaleOf(value) === 'C');
    if (celsius) params[unitKey] = celsius;
  }
  if (input.required !== undefined
      && (!Array.isArray(input.required) || input.required.some((name) => !Object.hasOwn(params, name)))) return null;

  for (const name of ['temperature_c', 'temperature_celsius', 'temperature_f', 'temperature_fahrenheit', 'temperature', 'temp_c', 'temp_f']) {
    const field = output.properties[name];
    if (!['number', 'integer'].includes(field?.type)) continue;
    const scale = scaleOf(name.split('_').at(-1)) ?? scaleOf(field.unit ?? field.units)
      ?? (unitKey && Object.hasOwn(params, unitKey) ? 'C' : null);
    if (scale) return { params, field: name, unit: `°${scale}`, scale };
  }
  return null;
}
