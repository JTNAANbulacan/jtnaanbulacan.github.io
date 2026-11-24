# JTNAAN Worship Team Hub — Free Local Server Setup

This setup uses a church-owned Windows laptop as the local server. It has no paid hosting dependency and does not require internet access for devices on the same Wi-Fi/LAN.

## Important status

This is the local account-service foundation only. It is **not yet connected to the live portal, Worship Hub, or Presenter**. Those pages still use the existing Supabase integration. Do not use this server as the production login yet, and do not remove or change Supabase.

## Recommended arrangement for 2–3 laptops

- **Laptop 1 — server:** Keep it powered on, connected to the church router, and prevent it from sleeping during services. Store the church server database under Windows ProgramData, outside the Git checkout.
- **Laptop 2 — presenter:** Connect to the same Wi-Fi. Use the server's LAN address when the frontend integration is completed.
- **Laptop 3 — musician/display:** Connect to the same Wi-Fi. It can be used for musician or audience testing after the frontend integration is completed.
- **Router:** Use the router's private Wi-Fi/LAN. A mobile hotspot can be a backup network, but changing networks may change the server laptop's IP address.

## Requirements

- Windows 10 or Windows 11.
- Node.js 20 LTS or newer on the server laptop.
- The repository cloned/downloaded to the server laptop.
- All client laptops connected to the same trusted private Wi-Fi/LAN.

## First-time installation

1. Install Node.js 20 LTS or newer from the official Node.js website.
2. Open the repository folder on the server laptop.
3. Open PowerShell in `worship-team-hub/local-server/windows`.
4. Run:

   ```powershell
   Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
   .\Install-LocalServer.ps1
   ```

5. If Windows Firewall blocks LAN access, run PowerShell as Administrator and execute `Allow-LAN-Firewall.ps1`. The rule is restricted to the local subnet and Private network profile.
6. Start the server:

   ```powershell
   .\Start-LocalServer.ps1
   ```

7. On the server laptop, open `http://localhost:8787/api/health`.
8. On another laptop on the same Wi-Fi, open the LAN address printed by the startup script, ending in `:8787/api/health`. The health response should contain `"ok":true`.

Keep the server PowerShell window open. Closing it stops the service. Do not expose port 8787 directly to the public internet or configure router port forwarding.

## Initial Super Admin

After the server has started once, stop it with Ctrl+C. In the same PowerShell window, set the same data directory and run the one-time bootstrap:

```powershell
$env:DATA_DIR = "$env:ProgramData\JTNAAN\WorshipHub\data"
npm run bootstrap-admin
```

Use a strong password and store it securely. The bootstrap tool refuses to create a second Super Admin. This creates a new local account; it does not import or change the existing Admin@Mart Supabase account or password.

Start the server again after bootstrap.

## Backups

Run `Backup-LocalData.ps1` from the Windows folder. It creates a consistent SQLite backup under `Documents\JTNAAN-Backups`. Copy backups periodically to a separate external drive. A backup stored only on the server laptop is not sufficient protection against disk failure.

## Network notes

- Reserve a stable LAN IP for the server laptop in the router's DHCP settings if supported.
- Set the server laptop's Wi-Fi network profile to Private only on a trusted church network.
- Disable sleep while plugged in during services.
- Keep the laptop connected to power.
- If using a hotspot, make sure client isolation is disabled; some hotspots prevent devices from seeing one another.
- Never publish the server's private LAN address as a public internet address.

## Current limitations / next engineering gates

The API currently supports local registration, login, logout, current account, password change, and Super Admin account/permission management. It does not yet provide the unified app frontend, song/media data migration, live-session WebSockets, multi-server replication, offline conflict resolution, or secure remote access. The current cookie strategy is intended for same-origin local use. Remote access needs a separate reviewed HTTPS and authentication design; do not simply open the local port to the internet.

Before any production cutover: create and verify full backups of the existing Supabase database, auth/account data, storage objects and metadata; build and test the replacement data APIs; migrate the portal, Worship Hub and Presenter together; then run multi-device acceptance tests while Supabase remains available for rollback.
