#!/bin/bash
# Alfred Text Editor - Start script
cd "$(dirname "$0")"

# Check for websockets
if ! python3 -c "import websockets" 2>/dev/null; then
    echo "Installing required package: websockets"
    pip3 install websockets --break-system-packages
fi

python3 server.py
