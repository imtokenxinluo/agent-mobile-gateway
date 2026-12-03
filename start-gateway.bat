@echo off
cd /d D:\tool\claude_code\agent-mobile-gateway
D:\tool\node\node.exe bin\gateway.js --agent dsh --port 4300 --host 127.0.0.1 --token gw-71f3a9c2 >> D:\tool\claude_code\agent-mobile-gateway\gateway.log 2>&1
