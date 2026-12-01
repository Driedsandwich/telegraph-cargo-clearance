# X1472 レビュー台帳 v1 対応結果

## A Cargo Clearance

| 項目 | 対応 |
|---|---|
| A1 | fixed: 両ページで Run checks を判定枠の上に移動し、直下に testnet と上限を表示。本番の上限は設定 API から取得。 |
| A2 | fixed: 見本の最上部に全幅バナーを追加し、判定枠に EXAMPLE を表示。ハッシュは `0x…example` に置換。本番は同じ枠に受領件数と UTC 時刻、購入なしの場合はその旨を表示。 |
| A3 | fixed: 両ページで入力の選択名を Preset ticket に変更。 |
| A4 | fixed: 本番の初期判定を小さな Not run yet に変え、Run checks を案内。 |
| A5 | fixed: 判定と Check evidence を同じ列で組み、直下に配置。 |
| A6 | fixed: 指標の直下に、1 test USDC を 1 USD としてトン当たりの USD マージンから差し引く計算を読みやすく明記。 |
| A7 | fixed: Telegraph testnet の枠を外し、テキストの札に変更。 |
| A8 | fixed: 狭い幅では判定と証拠を入力より上に置き、指標を最大2列、証拠を行ごとのカードにして長い識別子を折り返す。 |

## B Fleet budget

| 項目 | 対応 |
|---|---|
| B1 | fixed: 本番の初期 HTML からサンプルの数値、機械の結果、受領を外し、Not run yet と Run fleet の案内を表示。 |
| B2 | fixed: fixture 結果の先頭に OFFLINE FIXTURE · nothing was bought を大きく表示し、成立扱いは Would buy (fixture) と表示。見本は全幅バナーと SAMPLE 表示を付け、Would buy (sample) に変更。 |
| B3 | fixed: 予算、残高、費用、枠、入札額を test USDC で表示し、実世界の損失見積りに $ を使用。 |
| B4 | fixed: Run fleet の直下に testnet と実効上限を表示。上限は設定 API と入力予算の低い方を使い、選択や編集に追随。 |
| B5 | fixed: 両ページの選択欄に Scenario ラベルを追加。 |
| B6 | fixed: Edit run input を Run fleet と同じ操作列のボタンに変更。 |
| B7 | fixed: 機械ごとのカードに、その機械の受領識別子をコピーできる行を追加。見本は `0x…example` を使用。 |
| B8 | fixed: ブランド名の横にあった中空の四角を削除。 |
| B9 | fixed: 狭い幅で操作欄と予算区画を縦に積み、機械カードのラベルを値の上に置く。受領表を行ごとのカードにして長い識別子を折り返す。 |

## C Config Buyer

| 項目 | 対応 |
|---|---|
| C1 | fixed: 見本の全幅バナー、判定、Purchases に例示の印を付け、ハッシュを `0x…example` に置換。 |
| C2 | fixed: 小さな Not run yet と Press Buy and verify to run this task を表示。 |
| C3 | fixed: Buy and verify の直下に testnet と上限を表示。本番の上限は設定 API から取得。 |
| C4 | fixed: 質問文の CLI フラグを等幅のコード表示にし、フラグ内の折り返しを防止。 |
| C5 | fixed: 指標のタイトルを Spend this run と Cost per verified configuration · all runs に変更。 |
| C6 | fixed: Purchases、Cost leaderboard、Recent runs の空表示を No runs yet に統一。 |
| C7 | fixed: Local verification の空表示に Results appear after a run. を追加。 |
| C8 | fixed: 狭い幅で指標と操作欄を1列にし、Purchases を行ごとのカードにして識別子を折り返す。 |

## 3画面共通

| 項目 | 対応 |
|---|---|
| 1 | fixed: 見本、fixture、成功した testnet 実行、購入なしを結果ヘッダーで区別。成功した testnet 実行は受領件数と UTC 時刻を表示し、Config Buyer の保存結果は Recorded run と時刻を表示。Fleet の HTTP 実行はキーが設定されていれば testnet、未設定なら fixture を既定とし、FLEET_MODE を優先。実行前にモードを表示。 |
| 2 | fixed: 各実行ボタンを画面上部に配置し、直下に testnet と上限を表示。本番の `GET /api/config` は上限を返し、Fleet ではモードも返す。試験通貨は test USDC 表記に統一。 |
| 3 | fixed: 初期状態を小さな Not run yet と次の操作の案内に統一し、結果が空の区画に実行後の表示内容を記載。 |

## 検証範囲

オフラインのテストで設定 API、実行モード、結果表示を確認。Chromium の共有ライブラリが不足しているため、1260px と 375px の実測およびスクリーンショットは未確認。実際の testnet 購入も未確認。
