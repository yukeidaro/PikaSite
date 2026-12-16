# PikaSite 設備カタログと配置試算の読み方

2026年12月16日確認。メーカーの公開資料から設備選定に使える数値を整理しました。PikaSiteで示すIT容量は敷地と設備スペースから求めた配置上限です。電力会社の供給可否、冷却性能、冗長性、国内調達可否は別途確認してください。

## 石狩サンプルでの比較

同一敷地・初期の配置条件で施設タイプと製品だけを変更した例です。受電電力はピーク設計PUE 1.3を掛けた概算です。

| 配置案 | 配置数 | IT容量 | ラックの目安 | 想定受電 |
|---|---:|---:|---:|---:|
| 大型施設 | 6棟 | 8.961 MW | 約896ラック（10 kW/ラック換算） | 11.65 MW |
| 日立システムズ 高負荷サーバーモデル | 6式（2連棟×6） | 4.8 MW | 120ラック | 6.24 MW |
| Huawei FusionDC1000A IT-N+X-380V | 12式 | 0.648 MW | 96ラック | 0.842 MW |

メーカー公表のラック数は筐体の最大収容数です。全ラックを同時に最大負荷で運用できることを保証する値ではありません。日立モデルの2連棟は1式として計算しています。

## 3D設備で選択できる製品

「コンテナ」から製品を選ぶと配置とIT容量を再計算します。登録した製品を変更する際は、配置案の「複製して仕様を編集」から個別仕様を作れます。メーカーの標準構成は残ります。

| メーカー・公式資料 | 製品・仕様 | IT負荷／式 | ラック／式 | 冷却 | モデルの根拠 |
|---|---|---:|---:|---|---|
| [日立システムズ](https://www.hitachi-systems.com/news/2025/20250508.html) | 高負荷サーバーモデル | 800 kW | 20 | 水冷 | 40 ft × 2連棟 |
| [日立システムズ](https://www.hitachi-systems.com/news/2025/20250508.html) | サーバールームモデル | 100 kW | 8 | 空冷 | 36 ft × 2連棟 |
| [日立システムズ](https://www.hitachi-systems.com/news/2025/20250508.html) | エッジコンピューティングモデル | 25 kW | 4 | 空冷 | 20 ft × 1 |
| [Huawei](https://digitalpower.huawei.com/en/data-center-facility/fusiondc1000a) | FusionDC1000A IT-N+X-380V | 最大54 kW | 8 | 列間直膨式 | 12.192 × 2.438 × 2.896 m |
| [Huawei](https://digitalpower.huawei.com/en/data-center-facility/fusiondc1000a) | FusionDC1000A IT-2N-380V-Tier III | 最大54 kW | 6 | 列間直膨式 | 12.192 × 2.438 × 2.896 m |
| [Vertiv 米国仕様書・6ページ](https://www.vertiv.com/49aa7f/globalassets/products/critical-power/integrated-solutions/smartmod-max/smartmod-max-brochure.pdf#page=6) | SmartMod Max DX | 最大200 kW | 最大26 | 列間直膨式 | 52 ftの輸送時長さを採用。15.85 × 5.81 × 3.33 m |

- 日立システムズは公式発表のモデル名で登録しました。個別型番と実測外寸は未確認です。公称長をメートルに換算し、幅は1連2.5 m、高さは3 mと仮定しています。
- Huaweiの容量はIT/CT合計の上限です。Vertivは北米向けの最大仕様を組み合わせた検討条件です。国内電源、必要電圧・周波数、保守条件を確認してください。
- 各製品とも周囲離隔を3 mと仮定し、道路幅の半分が大きければそちらを採用します。内蔵設備と別置設備の分担は未確定です。既存の配置計算では付帯設備用地も確保します。

## 建屋の参考設計

「大型施設」または「小規模建屋」でデータホールを選択し、「目標容量と水冷を適用」を押すと、敷地の配置上限に対して目標の過不足を確認できます。建物形状はPikaSiteで敷地ごとに生成します。

| 用途 | 資料 | 設計容量 | 適用条件 |
|---|---|---:|---|
| 小規模建屋 | [Schneider Electric RD100](https://www.se.com/us/en/download/document/RD100DSR0_EN/) | 3.818 MW | 冷水を使用する液冷・空冷併用の参考例。画面では水冷に簡略化 |
| 大型施設 | [Schneider Electric RD113](https://www.se.com/us/en/download/document/RD113DS/) | 10.4～11.4 MW | 液冷AI向け。下限の10.4 MWを比較用の目標に設定 |

## 冷却設備のCAD図面

[Carrier公式のCAD配布ページ](https://www.carrier.com/us/en/commercial/software/dxf-cad-templates/)から両機種の平面・正面・右側面の計6図面を取得し、DXFのDIM-UNIT層で本体外形を照合しました。下記リンクはメーカー配布のZIPファイルです。

| 空冷チラー | 本体寸法（長さ × 幅 × 高さ） | 公式図面 |
|---|---|---|
| Carrier 30RB060 | 2,394 × 2,235 × 2,283 mm | [平面](https://brandportal.carrier.com/m/7ac4ed1c87fc4063/original/30RB060-P.zip)・[正面](https://brandportal.carrier.com/m/3838ee33224cdd89/original/30RB060-F.zip)・[右側面](https://brandportal.carrier.com/m/3ded2002788d6611/original/30RB060-RE.zip) |
| Carrier 30RB120 | 4,782 × 2,235 × 2,283 mm | [平面](https://brandportal.carrier.com/m/3812cd0eb97bed0c/original/30RB120-P.zip)・[正面](https://brandportal.carrier.com/m/165177a4fbb121bd/original/30RB120-F.zip)・[右側面](https://brandportal.carrier.com/m/1186eeed43011eb3/original/30RB120-RE.zip) |

冷却区画を選択すると、屋外機種を切り替え、全区画合計の台数を増減できます。「1台を拡大」で外形を確認できます。3Dモデルは図面の外形寸法に合わせた模式図です。ファン・配管・外装の細部は推定です。元のCADファイルは公式サイトから取得できます。

各面の離隔は配置検討用に1.83 mを仮定しました。画面上の上限は配置グリッドと表示上限48台の小さい方です。機器の運転条件や熱収支、保守作業領域、配管、設置基礎の確認が必要です。冷却機の台数はIT容量の計算に加算しません。コンテナ内部の冷却方式と屋外の排熱設備は別々に扱います。

その他の調査資料として、[Vertiv CRVのBIM](https://www.bimobject.com/en/vertiv/product/vertiv-crv)と[Traneのデータセンター向け設計資料](https://www.trane.com/commercial/north-america/us/en/markets/data-centers/reference-design.html)も確認しました。屋内機やプラント一式を現在の屋外単体機と同一条件で扱えないため、参照先のみ掲載しています。

## 近くで見る（設備3Dクローズアップ）

3D設備カードの「近くで見る（3D）」で、three.jsの別画面を開きます。地図の3D表示とは別に、設備を人の目線や至近距離から確認するための画面です。歩き回る操作はなく、次の視点を切り替えます。

- 全体：配置全体を斜め上から見ます。
- 人の目線：高さ1.6 mの視点で、押すたびに南・西・北・東側へ回ります。
- 設備を選ぶ：選んだ設備へ寄り、他の建物に隠れない角度を自動で選びます。カードに寸法と、分かる場合はメーカー・型番を表示します。

各設備の大きさは配置計画の区画（メーカー寸法がある設備はその値）に合わせています。発電機の消音器、変圧器の放熱器とブッシング、チラーのファンなどの細部は一般的な形を表した概念モデルで、メーカーのCADではありません。地面には地理院タイル（シームレス空中写真）を使い、外部通信を切っている場合は同梱済みのタイルだけを使います。

three.jsとこの画面は開いたときだけ読み込み、常時読み込むJavaScriptの上限（832,000 gzip bytes）とは別枠の上限で管理しています。
