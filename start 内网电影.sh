#!/bin/bash
# LibreTV 启动脚本
cd "$(dirname "$0")"

# 双击或非交互执行时 PATH 里可能没有 nvm 的 npm，先尝试加载 nvm
if ! command -v npm >/dev/null 2>&1 && [ -s "$HOME/.nvm/nvm.sh" ]; then
  . "$HOME/.nvm/nvm.sh"
fi

# 端口单一来源：package.json 里 `next start -p <端口>`（当前 56422），改端口只需改 package.json
PORT=$(node -e 'const s=require("./package.json").scripts.start;const m=s.match(/-p[\s=]+(\d+)/);process.stdout.write(m?m[1]:"3000")' 2>/dev/null)
PORT=${PORT:-3000}

if lsof -i :"$PORT" >/dev/null 2>&1; then
  echo "LibreTV 已在运行 (http://localhost:$PORT)"
  exit 0
fi

if command -v npm >/dev/null 2>&1; then
  nohup npm start > libretv.log 2>&1 &
else
  echo "未找到 npm，请先安装 Node.js（或确认 nvm 已配置）" >&2
  exit 1
fi

echo "LibreTV 启动中: http://localhost:$PORT (日志: libretv.log)"
for _ in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15; do
  lsof -i :"$PORT" >/dev/null 2>&1 && break
  sleep 1
done
lsof -i :"$PORT" >/dev/null 2>&1 \
  && echo "LibreTV 已就绪: http://localhost:$PORT" \
  || echo "端口 $PORT 未监听，请查看 libretv.log"
