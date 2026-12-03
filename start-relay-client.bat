@echo off
setlocal
title Agent Gateway Relay Client
set SERVER=https://gw.dshnode.com
set TOKEN=ODg4MyAtQTV62hxr2P25NDDTOR_YxiTs
set LOG=D:\tool\claude_code\agent-mobile-gateway\relay-client.log

:loop
echo [%date% %time%] connecting %SERVER% to http://127.0.0.1:4300 >> "%LOG%"
D:\tool\node\node.exe D:\tool\claude_code\dsh-mobile-relay\client.mjs --server %SERVER% --token %TOKEN% --target http://127.0.0.1:4300 --parallel 12 >> "%LOG%" 2>&1
echo [%date% %time%] exited, retry in 5s >> "%LOG%"
ping -n 6 127.0.0.1 >nul
goto loop
