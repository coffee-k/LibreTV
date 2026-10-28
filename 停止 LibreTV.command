#!/bin/bash
# 双击停止 LibreTV（会在终端窗口里执行）
cd "$(dirname "$0")" || exit 1
./stop.sh
echo
read -n 1 -s -r -p "按任意键关闭窗口..."
echo
