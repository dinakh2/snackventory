# Snackventory

<img src="screenshot-store.webp" width="280" alt="A floating convenience store at dusk, snack models on its shelves and a cat out front"> <img src="screenshot-item.webp" width="280" alt="An item card for a low-poly double cheeseburger, rated common, with a game-style description">

A food diary that turns every photo of your food into a little low-poly 3D model, gives it a rarity and a video-game description, and stocks it on the shelves of a floating PS1-style convenience store. The weather around the store matches the real weather where you are.

This repo is for making **your own copy**. It runs entirely in your browser: there is no server and no account, your photos go to Claude using **your own Anthropic API key**, and your bag of items stays on your device. Nobody else sees your key, your photos, or your bag.

## What you need

- An Anthropic API key (setup below). Each photo costs one Claude request with an image, and so does **Remake**. Renaming an item uses one small, cheap request.
- Python 3 or Node.js, to run it on your computer.
- Optional: a free static host (GitHub Pages or Cloudflare Pages) to use it on your phone.

## 1. Make a separate API key with a spend limit

Don't reuse a key you use for other things. If this key ever leaked, a spend limit caps the damage. When the limit is reached, the app tells you so instead of making a model, and nothing is saved.

1. Go to [platform.claude.com](https://platform.claude.com) and sign in. Add billing if you haven't.
2. Create a new **workspace** called `snackventory`, so this key and its limit stay separate from anything else you use.
3. In that workspace, set a **monthly spend limit**, for example $5 (that's enough for well over 100 photos).
4. Create an API key in that workspace. Copy it; it starts with `sk-ant-`.

## 2. Run it on your computer

```
git clone https://github.com/dinakh2/snackventory.git
cd snackventory
python3 -m http.server 8000
```

On Windows type `python` instead of `python3`. `npx serve` works too. No git? Use **Code → Download ZIP** on this page, unzip it, and run the last line inside the folder.

Open **http://localhost:8000**, paste your key, and take or upload a photo of some food.

It has to be served by something. Opening `index.html` directly as a file won't work, because browsers block JavaScript modules on `file://` pages.

## 3. Put it on your phone

Your phone's location only works on a real `https://` address, so host the folder as a static site. Either works, both are free:

- **GitHub Pages:** click **Fork** at the top of this page to make your own copy of the repo. In your fork, go to Settings → Pages → Deploy from a branch → `main`, folder `/ (root)`. Your app will be at `https://YOUR-GITHUB-NAME.github.io/snackventory/`.
- **Cloudflare Pages:** in the Cloudflare dashboard, Workers & Pages → Create → Pages → upload the folder you downloaded (or connect your fork). Cloudflare also applies the extra security headers in `_headers`.

Then open your address on your phone and add it to your home screen:

- **iPhone:** Safari → Share → Add to Home Screen.
- **Android:** Chrome → ⋮ menu → Add to Home screen / Install app.

Adding it to your home screen makes it open full-screen. On iPhone it also protects your data. Safari can clear a website's saved data after about a week without a visit, but apps added to the home screen are kept.

Your hosted copy is just a web page. Your key and your bag live in your phone's browser, not on the host. If someone else opens your address, they get an empty app that asks for their own key.

## Your API key

- The key is sent only to `api.anthropic.com`, straight from your browser. The app makes no other use of it.
- It's kept only for the current session, never stored for later: it goes away when you close the app, so you paste it each time you open it. A password manager makes that quick. If your desktop browser restores closed tabs, it comes back with the tab.
- **≡ menu → Forget my API key** removes it right away.
- Anything that can read pages in your browser can read the key, including browser extensions.
- Never commit your key to the repo.

The page loads no outside code. three.js and the font are included in this repo, and a content security policy only allows scripts and styles from the site itself, and network calls only to Anthropic, OpenStreetMap and Open-Meteo.

## Your data

- Your bag is stored in your browser (IndexedDB), on your device only.
- **≡ menu → Export bag** downloads a backup file. **Import bag** adds the items from a backup, on this or another device. Items already on the device are left as they are.
- Exports leave out exact GPS coordinates unless you tick **Include map locations**. Place names you see on items are always included.
- Place names looked up from OpenStreetMap are also cached in this browser (localStorage), keyed by rounded coordinates, so nearby photos don't repeat the lookup. Turning **Look up place names** off clears that cache.

## Privacy

- Photos are resized, stripped of their metadata, and sent to Anthropic through your API key to build the model. See [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy).
- Your location, if you allow it, is sent to OpenStreetMap's Nominatim service to look up the place name (unless you switch that off in the ≡ menu), and, rounded to about 1 km, to Open-Meteo for the weather. If a gallery photo has GPS in it, that location is used instead.
- No analytics, ads, cookies or trackers.

## Place names and weather: the free services' rules

Place names come from OpenStreetMap's public [Nominatim](https://nominatim.org) service, and weather from [Open-Meteo](https://open-meteo.com). Both are free, and both have usage rules:

- **Nominatim** ([usage policy](https://operations.osmfoundation.org/policies/nominatim/)): at most 1 request per second; results should be cached; OpenStreetMap must be credited; and it must be possible to stop using the service without a software update. Snackventory looks up a place only when you add a photo, caches every result in your browser, waits at least a second between lookups, credits OpenStreetMap on every place name it fills in, and has a **Look up place names** switch in the ≡ menu. If Nominatim ever answers "too many requests" or "forbidden", the app turns the lookup off by itself. If you change the code to share one copy with many people, you'd need your own geocoder instead.
- **Open-Meteo** ([terms](https://open-meteo.com/en/terms)): the free API is for non-commercial use only (no ads or subscriptions), with daily and hourly call limits, and the data is under CC BY 4.0, credited in the ≡ menu. Snackventory asks for the weather about once per session. If you build something commercial on this code, you'd need a paid Open-Meteo plan.

## Changing things

- The models are `SCULPT_MODEL` and `QUICK_MODEL` at the top of `app.js`.
- The prompt that turns a photo into a model is the `PROMPT` constant in `app.js`. The request also sets `output_config.effort` to `low` to keep thinking short; raise it (and `max_tokens`) for more detailed models at a higher cost.

## Development

Open the app with **`?mock=1`** at the end of the address (for example `http://localhost:8000/?mock=1`) to run without a key and without any network calls.

## Credits and licenses

- Snackventory code: MIT, see `LICENSE`.
- [three.js](https://threejs.org) r160: MIT, see `vendor/three-LICENSE.txt`.
- [DotGothic16](https://github.com/fontworks-fonts/DotGothic16) font by Fontworks: SIL Open Font License 1.1, see `fonts/OFL.txt`.
- Place names © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the Open Database License, via [Nominatim](https://nominatim.org). See the rules above.
- [Weather data by Open-Meteo.com](https://open-meteo.com), licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See the rules above.
- 3D models are made by [Claude](https://www.anthropic.com/claude), through your API key.
