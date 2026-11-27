# BlockBeat — maps

Map catalog for **BlockBeat**, a first-person rhythm + aim mod for Minecraft (Fabric 1.21.1).

**Site:** https://yay99857.github.io/blockbeat · **Play in the browser:** https://yay99857.github.io/blockbeat/demo/

In-game, `/blockbeat browse` opens this catalog and downloads maps. On servers, `/bbduel challenge <player> <map>`
challenges someone; if they don't have the song, the mod downloads it from here before the duel starts.

## Submitting a map

1. Build the `.bbmap` (format in [`SPEC.md`](https://github.com/yay99857/blockbeat/blob/main/SPEC.md)):
   - from an osu! beatmap (`.osz` or `.osu` + audio), with the project's converter:
     `node scripts/osu2bbmap.js song.osz --id my-map --mapper YourNick`
   - or in Minecraft, with `/blockbeat export <song>` (automatically generated map).
2. The file must be named `<id>.bbmap`, with `id` in `[a-z0-9-]` (4 to 32 characters), and `audio.sha256`
   must match the audio inside the package. The build checks all of this.
3. Open a pull request adding the file to `maps/`. Once it is merged, the site is republished automatically.

If the map came from an osu! beatmap made by someone else, ask for permission and credit them in `mapper`.

## Requesting removal

If you hold the rights to a song or to a map published here and want it taken down,
[open an issue](https://github.com/yay99857/blockbeat/issues/new?title=Map%20removal)
saying which map (the `id`) and whom you represent.

## Development

```
npm ci
npm run build                     # generates _site/
python -m http.server -d _site    # http://localhost:8000
```

`/blockbeat api http://localhost:8000` points the mod at the local site.

## License

Code (scripts and pages): MIT, © 2026 yay1147. Maps belong to their creators; songs, to their rights holders.
