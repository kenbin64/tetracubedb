# Deploying TetraCubeDB on a home PC, published with Cloudflare Tunnel

Goal: run the ButterflyFx manifold server (and FastTrack) on an old PC with Ubuntu, and publish
it on your real domains over the open internet with no open ports, no port forwarding, and no
paid hosting. Cloudflare Tunnel carries traffic in over an outbound connection, so it works
behind an ISP that blocks inbound or uses CGNAT.

Your domains being currently tied to the (down) VPS does not block any of this. DNS is changed at
your registrar, not on the VPS. Moving a domain to Cloudflare actually brings it back online,
pointed at the home PC, independent of the VPS.

## Phase 1 - Cloudflare, from your laptop (browser)
1. Create a free account at https://dash.cloudflare.com.
2. "Add a site" and enter `tetracubedb.com`. Choose the Free plan.
3. Cloudflare tries to import existing DNS records. If the VPS was the nameserver and is down, it
   may find none; that is fine, we add what we need later.
4. Cloudflare shows two nameservers (like `xxx.ns.cloudflare.com`). At your domain **registrar**
   (where you bought `tetracubedb.com`), replace the current nameservers with those two.
5. Wait for Cloudflare to show the domain "Active" (minutes to a few hours).
6. Do this for one domain first (`tetracubedb.com`). The others can follow the same way later.

Note on email: if any of these domains receive email, copy their MX records into Cloudflare DNS
during setup so mail keeps working. If they do not, skip this.

## Phase 2 - Ubuntu on the old PC
1. On the laptop, download Ubuntu Server 24.04 LTS, and write it to a USB stick with Rufus or
   balenaEtcher.
2. Boot the PC from the USB and install Ubuntu. During install, enable **OpenSSH server** so it can
   be managed from the laptop.
3. After install, find the PC's local IP (`ip a`) and confirm you can `ssh user@<that-ip>` from the
   laptop on the same network.
4. (Optional, GPU) install the NVIDIA driver later if you want the card for local compute; it is
   not needed for the server itself.

## Phase 3 - the manifold server (automated)
On the PC (or over SSH from the laptop):
```
curl -fsSL https://raw.githubusercontent.com/kenbin64/tetracubedb/deploy/manifold-fasttrack/deploy/setup.sh -o setup.sh
bash setup.sh
```
This installs Node 20, clones this repo, builds dependencies (including the native SQLite module),
self-tests `/health`, and installs a systemd service so the server starts on boot and listens on
`localhost:4747`. To allow database writes, edit `DATASET_WRITE_KEY=` in
`/etc/systemd/system/tetracubedb.service` and `sudo systemctl restart tetracubedb`.

## Phase 4 - Cloudflare Tunnel (publish it)
On the PC:
```
# install cloudflared
curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg | sudo tee /usr/share/keyrings/cloudflare-main.gpg >/dev/null
echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" | sudo tee /etc/apt/sources.list.d/cloudflared.list
sudo apt-get update && sudo apt-get install -y cloudflared

cloudflared tunnel login                 # opens a browser link; approve tetracubedb.com
cloudflared tunnel create tetracubedb    # prints a TUNNEL_UUID and writes a credentials JSON
```
Put `deploy/cloudflared.example.yml` at `~/.cloudflared/config.yml`, fill in the UUID and the
credentials path, then:
```
cloudflared tunnel route dns tetracubedb tetracubedb.com
cloudflared tunnel route dns tetracubedb www.tetracubedb.com
sudo cloudflared service install         # run the tunnel on boot
```
Now `https://tetracubedb.com` reaches the PC through the tunnel, with Cloudflare providing HTTPS.
No router port was opened.

## Phase 5 - verify and retire the VPS
- From any network, open `https://tetracubedb.com` and run the two-way decode demo.
- Once FastTrack and the other games are moved over the same way, you can stop paying the VPS.
