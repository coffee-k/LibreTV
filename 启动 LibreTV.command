#!/bin/bash
# 双击启动 LibreTV（会在终端窗口里执行）
cd "$(dirname "$0")" || exit 1
"./start 内网电影.sh"
open "http://localhost:8080" >/dev/null 2>&1
echo
read -n 1 -s -r -p "按任意键关闭窗口..."
echo
