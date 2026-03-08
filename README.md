# Alfred Editor

A local-network collaborative text editor built with Python 3 and WebSockets.

## Requirements

- Python 3.12+
- `websockets` library

```bash
pip3 install websockets --break-system-packages
```

## Running the Server

```bash
python3 server.py
```

The server starts on port 3000. It will print a **Network URL** — share that with other devices on the same network.

## Accessing from Another Device (e.g. MacBook)

Open the Network URL printed by the server in a browser:

```
http://<windows-wifi-ip>:3000
```

### WSL2 Setup (required for Windows users)

If running on WSL2, you need to enable **mirrored networking** so the server is reachable from other devices.

**Step 1:** Edit (or create) `C:\Users\<YourUsername>\.wslconfig` on Windows and add:

```ini
[wsl2]
networkingMode=mirrored
```

**Step 2:** Restart WSL from PowerShell:

```powershell
wsl --shutdown
```

**Step 3:** Allow port 3000 through Windows Firewall (run PowerShell as Administrator):

```powershell
netsh advfirewall firewall add rule name="Alfred Editor" dir=in action=allow protocol=TCP localport=3000
```

Then start the server again and connect using your Windows machine's Wi-Fi IP.

### Finding Your Windows Wi-Fi IP

Run in CMD or PowerShell:

```
ipconfig
```

Look for the **Wi-Fi** section → **IPv4 Address** (e.g. `192.168.1.x`).

### Troubleshooting

| Problem | Cause | Fix |
|---|---|---|
| Site unreachable | Windows Firewall blocking port | Add firewall rule (see above) |
| Can't connect from MacBook | Different Wi-Fi band (2.4GHz vs 5GHz) | Make sure both devices are on the same band/network |
| WSL IP not reachable | Mirrored networking not enabled | Follow WSL2 setup steps above |

## File Storage

Saved documents are stored in the `./documents/` directory.

## Supported File Types

`.txt` `.md` `.csv` `.log` `.py` `.js` `.json` `.html` `.css`
