#!/bin/bash
# 双击启动 LibreTV（会在终端窗口里执行）
cd "$(dirname "$0")" || exit 1
"./start 内网电影.sh"

# 端口单一来源：package.json 里 `next start -p <端口>`（当前 56422）
PORT=$(node -e 'const s=require("./package.json").scripts.start;const m=s.match(/-p[\s=]+(\d+)/);process.stdout.write(m?m[1]:"3000")' 2>/dev/null)
PORT=${PORT:-3000}

open "http://localhost:$PORT" >/dev/null 2>&1
echo
read -n 1 -s -r -p "按任意键关闭窗口..."
echo
