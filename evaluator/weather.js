import { isDeepStrictEqual } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';

export const INTENT = 'WEATHER_CHECK_TEMPERATURE';
export const MAX_LINE_BYTES = 64 * 1024;
const MAX_SOURCE_BYTES = 32_000;
const MAX_UPSTREAM_BYTES = 1024 * 1024;
const MAX_OBSERVATION_AGE = 90 * 60 * 1000;
const STATIONS = [
  ['London', 'EGLL'],
  ['Karachi', 'OPKC'],
  ['Tokyo', 'RJTT'],
];
const BASE_URL = 'https://aviationweather.gov';
const METAR_PATH = '/api/data/metar?format=json';
const ENDPOINT = '/current-temperature';
const EVIDENCE_PREFIX = 'NOAA/NWS Aviation Weather Center republishes airport METAR observations. Verified samples (UTC, degrees Celsius): ';
const STATION_INSTRUCTIONS = 'Use exactly one ICAO station ID: London -> EGLL (Heathrow); Karachi -> OPKC (Jinnah); Tokyo -> RJTT (Haneda).';

export class EvaluatorError extends Error {}

function sourceUrl(ids) {
  const url = new URL(METAR_PATH, BASE_URL);
  url.searchParams.set('ids', ids);
  return url.href;
}

function validUtc(value) {
  if (typeof value !== 'string') return false;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString() === value;
}

function checkEvidence(evidence, city, station, nowMs) {
  const { fetchedAt, observedAt, temperatureC, rawMetar } = evidence ?? {};
  if (!validUtc(fetchedAt) || !validUtc(observedAt)) {
    throw new EvaluatorError(`${station}: observation or retrieval time is invalid.`);
  }
  const age = Date.parse(fetchedAt) - Date.parse(observedAt);
  if (age < 0 || age > MAX_OBSERVATION_AGE || Date.parse(fetchedAt) > nowMs) {
    throw new EvaluatorError(`${station}: observation is stale or the timestamps are out of order.`);
  }
  if (!Number.isFinite(temperatureC) || temperatureC < -90 || temperatureC > 60) {
    throw new EvaluatorError(`${station}: temperature is missing or outside the intent's Celsius range.`);
  }

  // These ICAO stations report whole degrees. Compare the decoded value and
  // observation day/time with the station's original METAR tokens.
  const raw = typeof rawMetar === 'string' && rawMetar.length <= 512 && /^[ -~]+$/.test(rawMetar)
    ? rawMetar.match(/^(?:(?:METAR|SPECI) )?(?:COR )?([A-Z]{4}) (\d{6})Z\b[^=]*? (M?\d{2})\/(?:M?\d{2}|\/\/)(?= |$|=)/)
    : null;
  const dateToken = observedAt.slice(8, 10) + observedAt.slice(11, 13) + observedAt.slice(14, 16);
  const rawTemp = raw && Number(raw[3].replace('M', '-'));
  if (!raw || raw[1] !== station || raw[2] !== dateToken || rawTemp !== temperatureC) {
    throw new EvaluatorError(`${station}: raw METAR does not confirm the station, observation time and temperature.`);
  }
  return { city, station, sourceUrl: sourceUrl(station), fetchedAt, observedAt, temperatureC, rawMetar };
}

function buildRow(evidence) {
  return {
    intent_id: INTENT,
    label_kind: 'truth_source',
    provenance: { source_kind: 'official', source_url: sourceUrl(STATIONS.map(([, id]) => id).join(',')) },
    source: {
      version: '1',
      kind: 'miner',
      id: 0,
      slug: 'truth-noaa-awc-metar',
      protocol: 'generic',
      name: 'NOAA Aviation Weather Center METAR',
      description: EVIDENCE_PREFIX + JSON.stringify(evidence),
      base_url: BASE_URL,
      auth: { type: 'none' },
      endpoints: [{
        path: ENDPOINT,
        external_path: METAR_PATH,
        method: 'GET',
        description: 'Latest observed airport air temperature in degrees Celsius. ' + STATION_INSTRUCTIONS,
        intents: [INTENT],
        params: {
          query: {
            required: [{
              name: 'ids',
              type: 'string',
              intents: [INTENT],
              description: STATION_INSTRUCTIONS,
            }],
          },
        },
      }],
      semantics: { supported_intents: [INTENT] },
      intent_mapping: {
        [INTENT]: {
          endpoint: ENDPOINT,
          input: { ids: { from: 'location', how: STATION_INSTRUCTIONS } },
          output: { temperature_c: { path: '0.temp', unit: 'Celsius' } },
        },
      },
    },
  };
}

async function fetchObservation(city, station, fetchImpl, now) {
  let response;
  try {
    response = await fetchImpl(sourceUrl(station), {
      headers: { Accept: 'application/json', 'User-Agent': 'telegraph-metar-evaluator/1.0' },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    throw new EvaluatorError(`${station}: public METAR request failed or timed out.`);
  }
  if (response.status !== 200) {
    throw new EvaluatorError(`${station}: public METAR request returned HTTP ${response.status}.`);
  }

  let body;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      if (size > MAX_UPSTREAM_BYTES) {
        throw new EvaluatorError(`${station}: public METAR response exceeds 1 MiB.`);
      }
      chunks.push(chunk);
    }
    body = Buffer.concat(chunks);
  } catch (error) {
    if (error instanceof EvaluatorError) throw error;
    throw new EvaluatorError(`${station}: public METAR response could not be read.`);
  }
  let reports;
  try {
    reports = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body));
  } catch {
    throw new EvaluatorError(`${station}: public METAR response is not valid JSON.`);
  }
  const fetchedAt = now();
  const report = reports?.[0];
  if (!Array.isArray(reports) || reports.length !== 1 || report?.icaoId !== station) {
    throw new EvaluatorError(`${station}: expected exactly one report for the requested station.`);
  }
  const obsMs = Number.isSafeInteger(report.obsTime) ? report.obsTime * 1000 : NaN;
  const observed = new Date(obsMs);
  const evidence = {
    fetchedAt: fetchedAt.toISOString(),
    observedAt: Number.isFinite(observed.getTime()) ? observed.toISOString() : null,
    temperatureC: report.temp,
    rawMetar: report.rawOb,
  };
  return checkEvidence(evidence, city, station, fetchedAt.getTime());
}

export async function generateRow({ fetchImpl = fetch, now = () => new Date() } = {}) {
  const evidence = [];
  for (const [city, station] of STATIONS) {
    if (evidence.length > 0) await delay(650);
    evidence.push(await fetchObservation(city, station, fetchImpl, now));
  }
  const body = Buffer.from(JSON.stringify(buildRow(evidence)) + '\n', 'utf8');
  validateRow(body, now().getTime());
  return body;
}

export function validateRow(body, nowMs = Date.now()) {
  // This evaluator describes a single API. Timestamp changes do not create
  // distinct truth sources, so the CLI accepts one row per file.
  if (body.length === 0 || body.length > MAX_LINE_BYTES + 2 || body.includes(0) ||
      body.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))) {
    throw new EvaluatorError('Expected one UTF-8 NDJSON row of at most 64 KiB, without a BOM or NUL.');
  }
  let row;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(body);
    const line = text.replace(/\r?\n$/, '');
    if (/\r|\n/.test(line) || Buffer.byteLength(line) > MAX_LINE_BYTES) throw new Error();
    row = JSON.parse(line);
  } catch {
    throw new EvaluatorError('Expected one valid UTF-8 NDJSON row of at most 64 KiB.');
  }
  if (row?.label_kind !== 'truth_source' || row.intent_id !== INTENT ||
      typeof row.source?.description !== 'string' ||
      !row.source.description.startsWith(EVIDENCE_PREFIX) ||
      Buffer.byteLength(JSON.stringify(row.source)) > MAX_SOURCE_BYTES) {
    throw new EvaluatorError('Expected the configured truth source with its observation evidence.');
  }

  let evidence;
  try {
    evidence = JSON.parse(row.source.description.slice(EVIDENCE_PREFIX.length));
  } catch {
    throw new EvaluatorError('Observation evidence is not valid JSON.');
  }
  if (!Array.isArray(evidence) || evidence.length !== STATIONS.length) {
    throw new EvaluatorError('Observation evidence must cover London, Karachi and Tokyo.');
  }
  const checked = STATIONS.map(([city, station], index) =>
    checkEvidence(evidence[index], city, station, nowMs));
  if (!isDeepStrictEqual(row, buildRow(checked))) {
    throw new EvaluatorError('The truth source, station mappings or provenance differ from the generated format.');
  }
  return checked;
}
