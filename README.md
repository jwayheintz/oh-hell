# Oh Hell Online

Play Oh Hell with family from anywhere, with live video of everyone around the table.
Works in any modern browser on PC, Mac, or iPad (Chrome, Edge, Safari, Firefox).

## Putting it online (about 15 minutes, free)

You'll use two free services: **GitHub** holds the code, **Render** runs it.

### 1. Put the code on GitHub
1. Go to **github.com** and create a free account (skip if you have one).
2. Click the **+** in the top right → **New repository**.
3. Name it `oh-hell`, leave it **Public**, and click **Create repository**.
4. On the next page, click the link **"uploading an existing file"**.
5. Unzip `oh-hell-online.zip` on your computer. Open the `oh-hell-online` folder, select **everything inside it**
   (`server.js`, `game.js`, `package.json`, `render.yaml`, `README.md`, and the `public` and `test` folders),
   and drag it all onto the GitHub page.
6. Click **Commit changes**.

> Make sure `server.js` ends up at the top level of the repository, not inside an extra folder.

### 2. Run it on Render
1. Go to **render.com** and click **Get Started**. Choose **Sign up with GitHub** (easiest).
2. In the Render dashboard, click **New** → **Web Service**.
3. Pick your `oh-hell` repository (click **Connect**). If you don't see it, click "Configure account" and give Render access to it.
4. Fill in:
   - **Language / Runtime:** Node
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
   - **Instance Type:** **Free**
5. Click **Create Web Service** (or **Deploy**). After a couple of minutes you'll see **Live** and an address like
   `https://oh-hell-xxxx.onrender.com`. That's your game!

### 3. Play
1. Open your game address and click **Start a new table**.
2. Click **Copy invite link** and text it to your family. They open it, type their name, and click **Join**.
3. Everyone clicks **Turn on camera & mic** and allows camera access when the browser asks.
4. When 3-7 people are in, the host clicks **Start game**.

## Good to know
- **First load can be slow.** The free plan puts the game to sleep after 15 minutes with nobody using it. The first
  person to open it may wait 30-60 seconds while it wakes up. Once you're playing, it stays awake.
- **Refreshing is safe.** If someone's browser closes or the internet blips, they just reopen the link (same name)
  and they're back in their seat with their cards. The game waits for them.
- **iPad:** use Safari or Chrome, allow the camera, and keep the game on screen. iPads pause video in background tabs.
- **If someone's video won't connect** (rare: some work, school, or hotel networks block it), they can still play
  the game normally. Use a phone call or FaceTime alongside for that person.
- **Video works best with up to about 6 cameras.** Each person sends video to everyone else, so very slow
  connections may struggle with all 7 cameras on. Turning a camera off keeps your voice on.
- **Updating later:** upload changed files to GitHub the same way; Render redeploys automatically.
  (A redeploy ends any game in progress, so don't update during game night.)

## House rules built in
- 13 rounds: 7, 6, 5, 4, 3, 2, 1, 2, 3, 4, 5, 6, 7 cards.
- After the deal, the next card is turned up and its suit is trump (called "OBAMA" in the game).
- Bidding goes clockwise from the dealer's left; the dealer bids last.
- Minimum bid is 1 when 4-7 cards are dealt, 0 when 1-3 cards are dealt.
- The dealer can't bid an amount that makes total bids equal the number of tricks.
- Highest bidder leads the first trick (ties: whoever bid first). Trick winners lead after that.
- Must follow suit if able; otherwise trump or discard.
- Scoring: make your bid exactly = bid + 10. Miss = 1 point per trick taken.
- The dealer moves one seat clockwise each round. The first dealer is random.
- In the 1-card round, the dealer can't see their own card: it stays face down until they play it.

## For the curious (running it yourself)
No packages to install. With Node.js 18+: `node server.js`, then open http://localhost:3000.
Tests (Node 22+): `npm test`. The same code runs on a Raspberry Pi later: copy the folder, run `node server.js`,
and expose it with Cloudflare Tunnel.
