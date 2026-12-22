# データの出典と更新

[English](DATA.md) · **日本語**

同梱データは `public/data/` にあります。マニフェストには元の URL、実際のクエリ、範囲（バウンディングボックス）、取得日時、収録範囲・状態を保存しています。

```sh
npm run fetch:power
npm run fetch:tiles
npm run fetch:zoning
```

- `fetch-power.mjs`：OSM の実在する変電所・送電線・データセンタータグ・地域の道路に加え、サンプル周辺については**全道路種別・建物・鉄道・水路**の詳細データを取得します。User-Agent を送信し、一時的な失敗はバックオフして再試行し、不完全な結果は破棄します。代替の Overpass エンドポイントにも対応しています。詳細地物のマニフェストには実際のクエリと収録範囲を保存しています。
- `fetch-tiles.mjs`：GSI・ハザードの PNG と航空写真の JPG を**無加工のまま**ダウンロードし、不整形ポリゴンの範囲から正確な収録範囲を算出します。`--japan` は全国の低ズームのネイティブタイルを、`--observed` は `public/data/navigation-tile-coverage.json` に記録された実際のナビゲーション時のリクエストを取得します。実行後に `node scripts/prepare-data.mjs` を実行してください。取得処理と実行時は、公式のレイヤー ID・URL・拡張子・サンプルのズームを共有しています。実際の HTTP 404 による範囲外は通信障害と区別し、成功または 404 のエントリは再利用します。
- `fetch-zoning.mjs`：国土交通省の国土数値情報 A29 の公式アーカイブをダウンロードし、元の **2019年** の GeoJSON を展開して、デモ地点の周辺に空間的に絞り込みます。システムの `unzip` コマンドが必要です。用途地域を捏造することはなく、収録外の地点は不明とします。この過去のデータセットは、現行の法的な確認にはなりません。
- `samples.json`：航空写真と OSM を参考にした、9つの異なる不整形の例示ブロック（凹形・細長い形を含む）です。**地番境界、空き地、売り物件、所有権を示すものではありません**。それぞれに境界と現況の根拠を記載しています。8つは地図上の内部横断や建物を避けており、**白井は道路横断に注意が必要な例として意図的に含めています**。10番目の**響灘沖**は海底データセンター構想のための例示的な海域ポリゴンで、許可済み・測量済み・漁業権調整済みの区域ではありません。`scripts/reshape-samples.mjs` は形状の決め方を再現できるように記録したもので、公式の地番データではありません。
- `prepare-data.mjs` は取得後・ビルド前に実行します。使用するソース属性とジオメトリ種別だけを残し、座標を小数点以下6桁に丸め、道路を 0.1° のセルに分割して、評価する敷地ごとに近傍だけを読み込みます。地域ごとの電力データは非圧縮で 1.6〜12.8 MB から約 0.17〜0.79 MB になりました。ソース ID、元のクエリ、データの年次、取得日はデータとマニフェストに残っており、この処理は新たなデータ取得ではありません。実行時は冗長な来歴台帳の代わりにコンパクトなタイルインデックスを使います。同梱 GeoJSON の取得に成功した場合も使用前に検証し、不正なデータは利用不可・再試行の状態として明示します。

出典：[国土地理院](https://maps.gsi.go.jp/development/ichiran.html)、[ハザードマップポータルサイト](https://disaportal.gsi.go.jp/hazardmapportal/hazardmap/copyright/opendata.html)、[国土数値情報 用途地域（A29）](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A29-v2_1.html)、[© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)、ODbL 1.0。

本番では、淡色・標準地図と航空写真の背景タイルは外部サービスをオンにすると地理院から取得します。同梱するのは広域の淡色地図（z4–7）、沿線の提案シート用写真、評価用タイルです。A55 の市区町村別データは本番では `.json.gz` のみを配信し、ブラウザーで展開します。座標・属性は変えていません。

## 活断層図・ウェルカムゾーンマップ

[国土地理院の活断層図](https://maps.gsi.go.jp/development/ichiran.html#afm)は、地理院タイル `https://cyberjapandata.gsi.go.jp/xyz/afm/{z}/{x}/{y}.png`（z11–16）を出典付きで表示します。[利用規約](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html)・[利用上の注意](https://www.gsi.go.jp/bousaichiri/use.html)、[z16の応答](https://cyberjapandata.gsi.go.jp/xyz/afm/16/58412/25221.png)、[図郭の諸元情報](https://cyberjapandata.gsi.go.jp/xyz/afm_spec/2/3/1.geojson)を2026-12-21に確認しました。諸元情報は収録図郭であり、断層線ではありません。

外部サービスがオンの場合、敷地と境界からの設定距離（既定1 km）に対し、z16で[凡例](https://www.gsi.go.jp/common/000084060.pdf)の赤色記号に相当する連続画素を照合します。黒・緑の記号（推定活断層や海域等）は原図で要確認です。図郭外・欠落タイルは断層なしとは判定しません。評価の点数には加えず、調査成果表では11番「ハザードの状況」に記載します。

[経済産業省の資料](https://www.meti.go.jp/shingikai/enecho/denryoku_gas/saisei_kano/smart_power_grid_wg/pdf/001_05_00.pdf)では、ウェルカムゾーンマップは一般送配電事業者が公表する立地検討資料です。[送配電網協議会の一覧](https://www.tdgc.jp/areainfo/zonemap/)から全10エリアの公開資料を2026-12-21に確認しました。PDF・画像・閲覧用ウェブ地図を公式リンクで案内します。北海道のウェブ地図は内部でGeoJSONを使いますが、第三者の重ね合わせに利用できるGISデータ公開は確認できませんでした。掲載情報は供給の確約ではありません。

## 沿線スキャン

空地抽出は[国土地理院ベクトルタイル提供実験](https://github.com/gsi-cyberjapan/gsimaps-vector-experiment)の z16 `building`・`waterarea` を加工して使用します。試験提供タイルは基本測量成果には位置付けられていません。[国土地理院コンテンツ利用規約](https://www.gsi.go.jp/kikakuchousei/kikakuchousei40182.html)（PDL 1.0）に従い、加工元を明記しています。`corridor/open/index.json` に取得日時、建物タイルのURL、OSMスナップショット、各地域5タイルの比較結果を収録しました。帯内の地理院建物片ごとに、面積の半分以上をOSM建物が覆う場合を一致とし、面積ベースの被覆率も別に計算します。全建物に対する網羅率ではありません。

帯周辺の地理院建物外形・候補の輪郭・航空写真のサンプルは JavaScript には含めず、静的データとして分離しています。[地理院タイル `seamlessphoto`](https://maps.gsi.go.jp/development/ichiran.html#seamlessphoto) は z18 を使用し、取得日を撮影日とはみなしません。更新手順は [英語版](DATA.md#railway-corridor-scan) を参照してください。

空地の除外には、[国土数値情報 P29 学校（2023年度）](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P29-2023.html)の地点、[A55（2024年度）](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A55-2024.html)の都市公園・土地区画整理事業区域（ともに CC BY 4.0）、地理院 z16 の水域、Geofabrik の OSM 抽出を使用します。配布元・取得日時（2026年12月22日 JST）は地域別マニフェストに、個々の水域タイルは `*-water-coverage.json.gz` に記録しています。[P13 都市公園（2011年度）](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P13.html)は非商用のため同梱せず、A55 を使用しました。都市計画上の指定であり、供用開始、区画整理の進捗、保留地の有無や売却状況は未確認です。`corridor/aerial-obstructions.geojson` は地理院の写真で見える構造物2件を概略で図化したもので、元タイルと取得日時を記録しています。現況や工事種別の確定資料ではありません。

浜松・静岡・名古屋の東海道新幹線・東海道本線に加え、名古屋の中央本線を収録しています。[OpenStreetMap](https://www.openstreetmap.org/copyright)（ODbL 1.0）から**2026年12月21日**に取得し、線形・ウェイID・路線区分・橋／階層タグによる高架フラグを抽出しました。クエリ、取得元、取得日時、対象範囲は `public/data/corridor/index.json` にあります。用途地域には既存の[国土数値情報 A55（2024年度）](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A55-2024.html)を使用します。

沿線の電力データは[Geofabrikの中部OSM抽出](https://download.geofabrik.de/asia/japan/chubu/chubu-261220.osm.pbf)（OSM時点：2026年12月20日 UTC、取得：**2026年12月22日 JST**）から、線路全体の外接範囲を6 km広げて取得しました。片側1 kmの全区間と隣接市町村を含み、変電所・電圧タグがある送電線・既存DCの判定に使うタグを保持します。`*-power.geojson.gz` に範囲、出典、日時を記録しています。名称・事業者名や投稿者情報は保持しません。同じ出典から、運動場、野球のタグ、鉄道貨物ヤードを抽出しています。写真で確認した野球の内野を含む運動場・交通用緑地・水際の作業用地は、地理院写真から概略を図化し、元タイルと**2026年12月22日 JST**の取得日時を [`aerial-land-use.geojson`](../public/data/corridor/aerial-land-use.geojson) に記録しています。取得日は撮影日ではありません。

全収録区間の片側1 kmにかかる市区町村のA55を読み込みます。空白を用途指定なしと断定しません。同じ範囲を対象に、[ハザードマップポータル](https://disaportal.gsi.go.jp/hazardmapportal/hazardmap/copyright/opendata.html)の z16 洪水（想定最大規模）、高潮、津波、土砂3種と、[地理院タイル](https://maps.gsi.go.jp/development/ichiran.html)の標高・航空写真（`seamlessphoto`）を取得します。2026年12月21〜22日の取得日時と実際のHTTP 200／404は `tile-manifest.json` と `corridor/photos.json` に記録しています。配信範囲外と通信未確認は区別します。航空写真の取得日は撮影日ではありません。

試用時の非開示候補には、代表点を含む[国土数値情報 N03 行政区域](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-N03-v3_1.html)の市区町村名を表示します。[静岡県](https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_22_GML.zip)・[愛知県](https://nlftp.mlit.go.jp/ksj/gml/data/N03/N03-2025/N03-20250101_23_GML.zip)のデータを**2026年12月22日 JST**に取得し、沿線周辺を切り出しました（CC BY 4.0）。範囲外や一致しない候補は「市区町村未確認」とし、判定や順位には使いません。

鉄道施設の面、建物外形、駐車場、道路・線路は[OSM Overpass](https://overpass-api.de/)および[Geofabrikの中部抽出](https://download.geofabrik.de/asia/japan/chubu.html)（ODbL 1.0）から取得しました。Overpassの取得済み範囲と、代替データの取得日・データ時点をマニフェストに記録しています。未取得範囲は取得スクリプトで特定・再試行できます。鉄道施設は面の分類・OSM ID・事業者／名称タグの有無を保存し、名称の値は保存しません。OSMにない地物が実際にないとは限りません。区域別のデータは必要な時だけ読み込み、出典・取得日は地域別マニフェストに従います。

[AIGIDの法務省登記所備付地図（2026年版）](https://www.geospatial.jp/ckan/dataset?q=aigid-moj)（CC BY 4.0）は、対象範囲にかかる公共座標の筆だけを既存の形式で同梱しています。市区町村ごとの出典・取得日・収録可否は `corridor/registry.json` にあります。所有者情報はありません。液状化は[静岡県の第4次地震被害想定・南海トラフ基本ケース](https://www.geospatial.jp/ckan/dataset/shizuokakenhigaisoutei1811-02)（CC BY）と[名古屋市の地震ハザードマップ](https://data.bodik.jp/dataset/231002_0200030000_31)（CC BY 4.0）のPL値を使います。公表範囲外または有効値がない範囲は未確認です。地域別ファイルに配布元と取得日を記録しています。

任意の `corridor/public-plans.geojson` には、静岡県が公表した東静岡駅南口県有地の[西側のサウンディング調査結果](https://www.pref.shizuoka.jp/machizukuri/chiikishinko/miryokuchiiki/1040208/1056713.html)と[東側の暫定利用公募](https://www.pref.shizuoka.jp/kensei/nyusatsukobai/nyusatsusports/1087017.html)を収録しています（**2026年12月22日**取得）。[西側の対象用地図](https://www.pref.shizuoka.jp/_res/projects/default_project/_page_/001/056/713/02.pdf)と[東側の公募資料の配置図](https://www.pref.shizuoka.jp/_res/projects/default_project/_page_/001/087/017/03_siryou1.pdf)を[登記所備付地図](https://www.geospatial.jp/ckan/dataset/aigid-moj-22102)（CC BY 4.0、**2026年12月21日 UTC**取得）の道路・筆の縁と照合して概略範囲を作成しました。計画の網羅や現時点の利用可否、法的な境界は保証しません。

更新は `node scripts/fetch-corridor.mjs`、`node scripts/fetch-corridor-coverage.mjs --hazards` と `--photos-only`、最後に `node scripts/prepare-data.mjs` を実行します。OSM・登記・液状化の再生成手順は各取得スクリプト（`scripts/fetch-corridor-osm.mjs`、`scripts/moj/corridor_osm.py`、`scripts/moj/corridor.py`、`scripts/moj/corridor_liquefaction.py`）を参照してください。

## 調査成果表の根拠図

「調査成果表・用地調査票」から「根拠図」を開きます。位置図、用途地域、農地、森林、災害ごとの図は同じ敷地と縮尺を使います。斜線は未取得の部分です。無着色の部分も未収録の可能性があります。提出用の用地調査票では、印刷時だけ位置図を末尾に付けられます。

森林は国土交通省の[国土数値情報 森林地域（A13・2015年度版）](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-A13-2015.html)を加工しています（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）。利用条件により岡山県は除外しています。原図は約5万分の1で、作成年度は地域によって異なります。国有林・地域森林計画対象民有林・保安林を約6 mの許容差で簡略化し、緯度経度0.25度単位に分割しています。窓口の回答を優先し、図形との重なりだけで現行の指定を確定しません。

再生成には次のコマンドを使用します。新しい版を取り込む場合は空のキャッシュと出力先を使い、利用条件と各県の収録状況を再確認してください。末尾に2桁の都道府県コードを追加すると処理対象を絞れます。

```sh
uv run --with shapely --with pyogrio --with numpy scripts/prepare-forest.py /tmp/pika-a13 public/data/forest
```

## 同梱した地番の検索

徳島県板野郡板野町の登記所備付地図は、法務省のデータを[AIGIDがGeoJSONへ変換した2026年版](https://www.geospatial.jp/ckan/dataset/aigid-moj-36404)から公共座標の筆を抽出・加工しています（[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）。再生成は `scripts/moj/registry.py` を参照してください。住所の検索起点は大字・字ごとに生成し、筆の形状には元の座標を使います。

外部データをオフにして「徳島県板野郡板野町大寺字郡頭84-1、84-2、85-1、85-2」を検索すると、4筆を選んで調査票を開けます。現地周辺の背景地図・航空写真は外部サービスをオンにすると表示できます。[ハザードマップポータルサイト](https://disaportal.gsi.go.jp/hazardmap/copyright/opendata.html)の6種の配信結果（ズーム16）は同梱し、重ね合わせ用に加工しています。斜線は未取得、無着色は表示範囲に着色なしを示します。無着色だけで安全とは判断できません。

### 田畑と指定区域の比較

農林水産省統計部の[筆ポリゴンデータ（2026年版）](https://www.maff.go.jp/j/tokei/census/shuraku_data/2025/mb/index.html)を2026年12月19日に利用し、印西・白井・板野・高知・釧路・石狩周辺の6範囲を抽出・加工しました。対象範囲は `public/data/fields/index.json` で確認できます。市町村全域の収録は保証しません。01・12・36・39の道県ごとに全分割データを連結・展開し、pyogrioとshapely 2を導入した環境で `python scripts/field-map.py 展開先` を実行すると再生成できます。

田・畑の概算は、表示範囲が収録範囲に収まる場合に限り、各筆ポリゴンと敷地との交差面積を耕地別に合計します。農業地域・農用地区域は別資料の国土数値情報（A12）です。登記上の地目・現行の農振法区分・転用の可否は確定できません。[eMAFF農地ナビ](https://map.maff.go.jp/)と農業委員会で地番ごとに照合してください。[WAGRI農地ピンAPI](https://wagri.naro.go.jp/wagri_api/agriculturalland2-searchbylongitudelatitude/)には[会員認証](https://wagri.naro.go.jp/wagri_api/token/)が必要です。公開サイトには認証情報を置きません。[EADASのFAQ](https://eadas.env.go.jp/eiadb/ebidbs/Service/QA)ではGISデータは配布対象外とされており、森林の自動照合には上記A13を使います。

水道台帳の照会用位置図は、市町村に応じて公式の閲覧先・窓口を案内します。たとえば[印西市](https://www.city.inzai.lg.jp/0000000913.html)は事業者が3つあり、[千葉県営の閲覧先](https://www.pref.chiba.lg.jp/suidou/kyuusui/etsuran.html)は県営区域に限られます。[釧路市](https://www.city.kushiro.lg.jp/kurashi/shinseisho/1007230/1007231/1007235.html)では閲覧申込が必要です。事業者の案内が未登録の地域では、[J-LISの自治体一覧](https://www.j-lis.go.jp/spd/map-search/cms_1069.html)から給水区域や台帳の公開状況を確認します。[国土数値情報の給水区域（P21）](https://nlftp.mlit.go.jp/ksj/gml/datalist/KsjTmplt-P21.html)は2010年度時点の非商用データなので、管轄判定には使用しません。

### 原典を照合

右側の「地図に重ねる」の下から選択します。

- **水道台帳**　給水事業者が不明な間は管轄と閲覧先を確認する文面が表示されます。給水区域を確認して事業者名を入力し、本管の有無・位置・口径・引き込みの可否を記録します。照会文には未確認項目だけが残ります。資料に記載がない場合は「未確認」のままにします。「なし」は本管がないと確認できた場合に選びます。照会文はコピー用で、自動送信はありません。
- **森林（EADAS）**　「境界をGeoJSONで保存」で敷地の形状のみを書き出します。EADASの利用条件を確認後、[作図メモの読込方法](https://eadas.env.go.jp/eiadb/ebidbs/contents/gisbackmanual.pdf#page=39)に従い、森林地域の各区分と見比べます。確認日と照合メモを入力し、必要に応じて[URL出力](https://eadas.env.go.jp/eiadb/ebidbs/contents/addfunc.pdf#page=7)のリンクを添えます。図形を再表示する必要がある場合はGeoJSONも保持してください。

「調査成果表に反映」を押すと、備考に記録され、CSVにも含まれます。候補地を保存すると比較リストから再度開けます。照合メモは窓口回答、点数、地図上の図形を変更しません。境界を変更した場合、新しい範囲で再照合してください。

水道の案内の更新時は `public/data/water-directory.json` の都道府県コード順を保ち、自治体コード、名称、公式ページを確認してください。政令市に限り、複数の行政区を表すコード先頭4桁も使用します。

## デモ地域の追加

1. 安定した地域 ID、範囲、**utilityArea** の方針（`kanto`、`kansai`、`chubu`、`hokkaido`、`kyushu`）を `scripts/regions.mjs` とマーカーのメタデータに追加し、実際の境界・現況の注記を付けた不整形の例示ポリゴンを `public/data/samples.json` に追加します。電圧帯はサンプル ID ではなく電力供給区域のメタデータで決まります。新しい供給区域には、文書化した方針と回帰テストが必要です。
2. 該当する A29 の公式アーカイブ・都道府県を `scripts/fetch-zoning.mjs` に追加します。データの年次を保持し、本当に収録外の用途地域は不明とします。他の地域の用途地域を流用してはいけません。
3. 3つの取得コマンドをすべて実行します。`power-manifest.json` が地域 ID を正しい GeoJSON・範囲に結び付けていること、用途地域がサンプル周辺を含むか明示的に不明となっていること、必要なタイルすべてに実際のソース・状態・日付があることを確認します。タイルの収録範囲は ID の許可リストではなく、サンプルの形状から算出します。
4. ビルドしてブラウザテストを一通り実行します。地域のスモークテストは**すべてのサンプル**を巡回します。根拠と敷地・周辺の画像を確認し、電力設備がないことと同梱データのダウンロード失敗が区別されていることを確かめ、出典表記を維持してください。
