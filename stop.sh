#!/bin/bash
# LibreTV 停止脚本
cd "$(dirname "$0")"

# 端口单一来源：package.json 里 `next start -p <端口>`（当前 56422）
PORT=$(node -e 'const s=require("./package.json").scripts.start;const m=s.match(/-p[\s=]+(\d+)/);process.stdout.write(m?m[1]:"3000")' 2>/dev/null)
PORT=${PORT:-3000}

PID=$(lsof -ti :"$PORT" 2>/dev/null)
if [ -n "$PID" ]; then
  kill $PID && echo "LibreTV 已停止 (端口 $PORT, PID $PID)"
else
  echo "LibreTV 未在运行 (端口 $PORT)"
fi
