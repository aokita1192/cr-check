#!/bin/bash
# 常にこのフォルダの app.py だけを起動する。8501 の古いプロセスは先に止める。
cd "$(dirname "$0")" || exit 1

OLD_PIDS=$(lsof -nP -tiTCP:8501 -sTCP:LISTEN 2>/dev/null)
if [ -n "$OLD_PIDS" ]; then
  echo "8501 ポートの古いプロセスを停止します: $OLD_PIDS"
  kill $OLD_PIDS
  sleep 1
fi

echo "起動フォルダ: $(pwd)"
exec streamlit run app.py --server.port 8501
