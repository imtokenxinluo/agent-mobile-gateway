@echo off
cd /d D:\tool\claude_code\agent-mobile-gateway
D:\tool\node\node.exe bin\gateway.js --agent pi --port 4301 --host 127.0.0.1 --token pi-test-token-123 --cwd D:\tool\claude_code >> D:\tool\claude_code\agent-mobile-gateway\gateway-pi.log 2>&1
