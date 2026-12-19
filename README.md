# たしざんマッチョ

2026-11-20のCodePen版「たしざんマッチョ_引き算式出題処理統一_3ファイル.zip」をGitHub Pages向けに移植した学習アプリです。

- 2桁の足し算 Lv.1〜6、各日の7問×10セット、段階的なヒント、進級条件、チュートリアル、5×5マス補習を元のまま維持。
- Googleログイン・Firebaseによる記録同期を追加（ひきざんざむらいと同じ方式）。保存先は `users/{uid}/apps/tashizan-maccho`。
- 端末内のゲストデータとアカウント別データを分離。同期先の版番号を比較して競合時に上書きしない。
- CodePenの端末内記録はドメインが異なり自動移行されません。BOSSメニューは元のCodePenへのリンクを維持しています。
- 画像：元のPostimages画像。BGM・効果音：OtoLogic（https://otologic.jp/）。

## 公開
GitHub Pages の Settings > Pages で Deploy from a branch、main、/(root) を選択。

## 確認済み
JavaScriptの構文、元の出題・進級ロジックの一致、全ステージの出題数、1セット7問の進行・保存、ゲストと複数アカウントの分離、模擬Firestoreによる競合防止。DOMとFirebaseを模擬したテストで確認しました。実ブラウザーでの操作・音声・本番Firebaseログイン／同期は未確認です。
