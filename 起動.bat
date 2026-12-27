@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 有馬記念2026 比較サイトを起動します。ブラウザで http://localhost:8000/ を開いてください。
echo 終了するときはこのウィンドウを閉じます。
start "" http://localhost:8000/
python -m http.server 8000
