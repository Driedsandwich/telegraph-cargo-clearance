# Telegraph Evaluator — 3 都市の観測気温

`WEATHER_CHECK_TEMPERATURE` は、指定都市の現在の外気温を °C で答える Intent です。この作品は、Telegraph が回答の数値を照合するための `truth_source` を 1 行生成します。Sepolia の Intent 定義は deterministic で、採点対象は `temperature_c`（°C）です。出題キーは London、Karachi、Tokyo の 3 つです。既存の比較器を使います。 [Intent 定義](https://devnode.telegraphprotocol.com/engine/v1/intents/WEATHER_CHECK_TEMPERATURE)

## なぜこの Intent か

2026-12-01 20:14 UTC に Sepolia の公開 evalpool を GET した時点の適格行数です。気温は比較した候補の中で適格行が最も少なく、3 都市を単一の公的 API でカバーできます。公開 API が返すのは件数と状態なので、同一ソースの登録有無は確かめていません。

| Intent | 適格行数 |
| --- | ---: |
| [WEATHER_CHECK_TEMPERATURE](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=WEATHER_CHECK_TEMPERATURE) | 8 |
| [FX_NOW_CAD](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=FX_NOW_CAD) | 13 |
| [CVE_LOOKUP_CVSS](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=CVE_LOOKUP_CVSS) | 67 |
| [SANCTIONS_SCREENING_MATCH_GENERAL](https://devnode.telegraphprotocol.com/api/evalpool/status?intent_id=SANCTIONS_SCREENING_MATCH_GENERAL) | 3,196 |

## 出どころと測り方

米国 NOAA/NWS の Aviation Weather Center が公式 API で配信する観測所の METAR を使います。取得はキー不要の HTTPS GET です。各都市を以下の空港観測所に対応づけ、1 回のリクエストには観測所コードを 1 つだけ指定します。数値は `GET /api/data/metar` の JSON にある `0.temp` で、出典の単位は °C です。 [AWC Data API](https://aviationweather.gov/data/api/) · [AWC OpenAPI](https://aviationweather.gov/data/schema/openapi.yaml)

| 出題キー | 観測地点 | 公式の観測 URL |
| --- | --- | --- |
| London | Heathrow / EGLL | [METAR](https://aviationweather.gov/api/data/metar?format=json&ids=EGLL) |
| Karachi | Jinnah / OPKC | [METAR](https://aviationweather.gov/api/data/metar?format=json&ids=OPKC) |
| Tokyo | Haneda / RJTT | [METAR](https://aviationweather.gov/api/data/metar?format=json&ids=RJTT) |

生成時は、応答が指定局の 1 件だけで、`temp` が Intent の範囲内（−90〜60 °C）の有限な数値であることを確認します。取得時点で 90 分以内の観測を採用します。さらに `rawOb` の局コード、UTC の日・時・分、整数の気温を JSON の値と照合します。0 °C と氷点下も扱います。HTTP エラー、タイムアウト、未着・欠損・古い観測、複数の候補、不一致が 1 都市でもあれば、行を作成しません。

アップロード用ファイルは 1 行 1 JSON オブジェクトです。 `label_kind` は `truth_source`、`source` は鉱夫設定と同形式の JSON オブジェクトです。 `provenance.source_url` に公式 URL、仕様で許可される `source.description` に局ごとの取得 URL・取得 UTC・観測 UTC・観測値・METAR 原文を収めます。この記録は取得時点の確認資料です。ノードはエポックごとに公開 API を呼び、読めたソース値の中央値を比較器の参照値にします。 [Contribute Evaluation Data — Truth sources](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#truth-sources-deterministic-intents)

## 再現手順

Node.js 22 以上、npm、Bash、POSIX のファイル権限を使います。リポジトリのルートから次を実行します。

```bash
cd evaluator
npm ci
node --test
```

下の例は、同梱の実測ファイルを使い、使い捨ての鍵で通信なしの検査を行います。シェルのトレースは無効にしています。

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

`mode` が `dry-run`、`rows` が `1`、`signatureVerified` が `true` なら成功です。新しい観測で試すには、次のコマンドで生成し、上の `--file` を生成先に変更します。生成先は存在しないパスを使います。

```bash
node cli.js generate --out /path/to/new-weather-truth.ndjson
```

`submit` は既定で `--dry-run` と同じ動作です。行を点検し、元のバイト列の SHA-256 と新しい nonce を使って EIP-191 で署名し、署名者アドレスをローカルで復元します。署名用の秘密鍵は `CONTRIBUTOR_PRIVATE_KEY` から読みます。 `keygen` は指定ファイルをパーミッション `0600` で新規作成し、既存ファイルを上書きしません。CLI の出力は公開アドレス・ファイルのハッシュ等の検査結果に限ります。

実送信には `submit --file … --send` の明示指定が必要です。送信先は Ethereum Sepolia の公開ノード、chain ID は `11155111` です。 `Content-Type: application/x-ndjson` と仕様の署名・nonce ヘッダーを使い、署名した入力バイト列をそのまま POST します。送信前の公開プール確認と、送信後の行状態の照会には仕様に掲載された GET を使えます。HTTP 200 の受付とプールでの適格判定は別です。通信が失敗したときは自動再送しません。 [Signing and uploading](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#signing-and-uploading) · [Checking your rows](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#checking-your-rows)

## 限界と保守

- 空港の一点観測です。都心との気温差、更新間隔、配信遅延があり、都市全域の温度は表しません。90 分は生成時の鮮度基準です。ノードが後から取得する観測の鮮度にこのローカル検査は適用されません。
- 配信 API の障害や仕様変更には依存します。観測が欠けたときの代替データは用意していません。同梱の NDJSON は採取時点の例で、再生成すると時刻や気温が変わります。同じ API の採取時刻を変えても、独立した参照元は増えません。
- この作業では一次 API の実取得、公開ノードの GET、ローカルの署名検査、模擬 POST の試験まで実施しました。実アップロード、ノードの受理・適格化、ノード側の地点変換と応答抽出、ランキングへの反映は確かめていません。地点変換は公開仕様の `intent_mapping` の `how` に依存し、ノードの設定や抽出によって結果が変わり得ます。 [YAML Configuration — Intent mapping](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/miners/yaml-config.md#intent-mapping-optional)
- 観測や仕様の変更を調べるときは、3 局のリンクと Intent 定義を再取得し、局コード、観測時刻、`0.temp` の単位を照合してください。再現できた不一致があれば、局コード、取得 UTC、HTTP 状態、テスト出力が調査に使えます。秘密鍵は共有しないでください。

## 対応する公開仕様

- 行形式、出典、サイズ上限、ソースの検査条件。 [What a row looks like](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#what-a-row-looks-like) · [Limits](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#limits) · [Uploading a truth source](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#uploading-a-truth-source) · [What a truth source must pass](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#what-a-truth-source-must-pass)
- ソース記述の形と応答フィールドの対応。 [Writing one](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#writing-one) · [YAML Configuration — Field Reference](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/miners/yaml-config.md#field-reference) · [Intent mapping](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/miners/yaml-config.md#intent-mapping-optional)
- evalpool の署名・アップロード・読み取り API。 [Signing and uploading](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#signing-and-uploading) · [The response](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#the-response) · [Errors](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#errors) · [Checking your rows](https://github.com/telegraphprotocol/telegraph-docs/blob/521aed4c701aa6e54683249cc33a4ecb27e1ca5c/scoring/contribute-evaluation-data.md#checking-your-rows)
