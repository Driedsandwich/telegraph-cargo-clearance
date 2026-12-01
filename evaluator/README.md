# Telegraph Evaluator — Observed Temperatures in 3 Cities

`WEATHER_CHECK_TEMPERATURE` is an Intent that reports the current outdoor temperature in °C for a specified city. This project generates 1 `truth_source` row that Telegraph uses to check numerical answers. The Sepolia Intent is defined as deterministic, and `temperature_c` (°C) is the field scored. There are 3 query keys: London, Karachi, and Tokyo. The project uses the existing comparator. [Intent definition](https://devnode.telegraphprotocol.com/engine/v1/intents/WEATHER_CHECK_TEMPERATURE)

## Why This Intent?

The table shows the eligible row counts returned by a GET request to Sepolia's public evalpool at 2026-12-01 20:14 UTC. Temperature had the fewest eligible rows among the candidates we compared, and a single official API covers all 3 cities. The public API returns counts and statuses, so whether the same source was already registered remains unverified.

| Intent | Eligible Rows |
| --- | ---: |
| [WEATHER_CHECK_TEMPERATURE](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=WEATHER_CHECK_TEMPERATURE) | 8 |
| [FX_NOW_CAD](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=FX_NOW_CAD) | 13 |
| [CVE_LOOKUP_CVSS](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=CVE_LOOKUP_CVSS) | 67 |
| [SANCTIONS_SCREENING_MATCH_GENERAL](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=SANCTIONS_SCREENING_MATCH_GENERAL) | 3,196 |

## Data Source and Measurement Method

We use station METAR reports published through the official API of the U.S. NOAA/NWS Aviation Weather Center. The data is retrieved via HTTPS GET without an API key. Each city maps to the airport station below. We specify only 1 station code in any 1 request. The value is `0.temp` in the JSON response from `GET /api/data/metar`, and the source reports it in °C. [AWC Data API](https://aviationweather.gov/data/api/) · [AWC OpenAPI](https://aviationweather.gov/data/schema/openapi.yaml)

| Query Key | Observation Site | Official Observation URL |
| --- | --- | --- |
| London | Heathrow / EGLL | [METAR](https://aviationweather.gov/api/data/metar?format=json&ids=EGLL) |
| Karachi | Jinnah / OPKC | [METAR](https://aviationweather.gov/api/data/metar?format=json&ids=OPKC) |
| Tokyo | Haneda / RJTT | [METAR](https://aviationweather.gov/api/data/metar?format=json&ids=RJTT) |

During generation, we check that the response contains exactly 1 report from the requested station and that `temp` is a finite number within the Intent's range (−90 to 60 °C). We accept observations made within 90 minutes of retrieval. We also check the station code, UTC day, hour, and minute, and integer temperature in `rawOb` against the JSON values. The checks handle 0 °C and subzero temperatures. If even 1 city has an HTTP error, a timeout, an unavailable, incomplete, or stale observation, multiple candidates, or a mismatch, generation produces no row.

In the upload file, 1 line contains 1 JSON object. The `label_kind` is `truth_source`, and `source` is a JSON object in the same format as the miner configuration. The official URL goes in `provenance.source_url`. The specification permits `source.description`, which records each station's retrieval URL, retrieval time in UTC, observation time in UTC, observed value, and raw METAR report. This record documents what was verified at retrieval time. The node calls the public API each epoch and uses the median of the source values it can read as the comparator's reference value. [Contribute Evaluation Data — Truth sources](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#truth-sources-deterministic-intents)

## Reproduction Steps

The procedure uses Node.js 22 or later, npm, Bash, and POSIX file permissions. Run the following from the repository root.

```bash
cd evaluator
npm ci
node --test
```

The example below uses the bundled file of actual observations and a disposable key to run an offline check. Shell tracing is disabled.

```bash
(
  set +x
  set -e
  keydir=$(mktemp -d)
  trap 'rm -r -- "$keydir"' EXIT
  node cli.js keygen --out "$keydir/contributor.key"
  CONTRIBUTOR_PRIVATE_KEY="$(< "$keydir/contributor.key")" \
    node cli.js submit --file examples/weather-truth.ndjson --dry-run
)
```

The check succeeds when `mode` is `dry-run`, `rows` is `1`, and `signatureVerified` is `true`. To try it with fresh observations, run the following command and change `--file` above to point to the generated file. Use an output path that does not already exist.

```bash
node cli.js generate --out /path/to/new-weather-truth.ndjson
```

By default, `submit` behaves as it does with `--dry-run`. It validates the row, signs using EIP-191 with the SHA-256 hash of the original bytes and a fresh nonce, and recovers the signer address locally. It reads the signing key from `CONTRIBUTOR_PRIVATE_KEY`. The `keygen` command creates the specified file with permissions `0600` and leaves existing files untouched. CLI output is limited to verification results such as the public address and file hash.

An actual submission requires the explicit `submit --file … --send` invocation. The destination is the public Ethereum Sepolia node, and the chain ID is `11155111`. The command uses `Content-Type: application/x-ndjson` and the signature and nonce headers specified in the documentation, then sends the signed input bytes unchanged in a POST request. The GET endpoints in the specification can be used to check the public pool before submitting and to look up row status afterward. An HTTP 200 acknowledges receipt. The pool determines eligibility separately. The command does not automatically retry failed requests. [Signing and uploading](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#signing-and-uploading) · [Checking your rows](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#checking-your-rows)

## Limitations and Maintenance

- Each airport provides a single-point observation. Temperatures can differ from those downtown, and update intervals and publication delays apply. The observations do not represent the entire city. The 90-minute freshness limit applies at generation time. This local check does not apply to the freshness of observations the node retrieves later.
- The project is subject to outages and specification changes in the data API. No fallback data is available for missing observations. The bundled NDJSON is an example from the time of collection. Regenerating it changes the timestamps and temperatures. Collecting data from the same API at different times does not add independent reference sources.
- We retrieved data from the primary API, sent GET requests to the public node, verified signatures locally, and tested a mock POST. The actual upload, node acceptance and eligibility, node-side location mapping and response extraction, and any effect on rankings remain unverified. Location mapping depends on the `how` field in `intent_mapping` in the public specification, and results may vary with the node's configuration and extraction behavior. [YAML Configuration — Intent mapping](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/miners/yaml-config.md#intent-mapping-optional)
- When investigating changes to observations or the specification, retrieve the 3 station links and the Intent definition again, then check the station codes, observation times, and units of `0.temp`. If you can reproduce a mismatch, the station code, retrieval time in UTC, HTTP status, and test output can help with the investigation. Keep private keys confidential.

## Relevant Public Specifications

- Row format, provenance, size limits, and source validation requirements. [What a row looks like](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#what-a-row-looks-like) · [Limits](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#limits) · [Uploading a truth source](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#uploading-a-truth-source) · [What a truth source must pass](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#what-a-truth-source-must-pass)
- Source description format and response field mapping. [Writing one](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#writing-one) · [YAML Configuration — Field Reference](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/miners/yaml-config.md#field-reference) · [Intent mapping](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/miners/yaml-config.md#intent-mapping-optional)
- Signing, upload, and read APIs for the evalpool. [Signing and uploading](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#signing-and-uploading) · [The response](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#the-response) · [Errors](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#errors) · [Checking your rows](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#checking-your-rows)
