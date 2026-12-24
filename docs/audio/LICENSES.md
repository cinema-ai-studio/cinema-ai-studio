# Bundled music

All tracks are CC0 1.0 (public domain dedication): free for commercial use, no attribution
required, no permission needed. They are bundled so the app can offer music on a host that cannot
render it server-side (the free serverless function has no ffmpeg). The film mixes the chosen track
in the browser during export.

Source collection: https://opengameart.org/content/cc0-cinematic-music (OpenGameArt.org, licence
marked CC0 on the collection page).

| File | Title | Length | Licence | Source |
| --- | --- | --- | --- | --- |
| Fantasy_Choir_1.mp3 | Fantasy Choir 1 | 45 s | CC0 1.0 | https://opengameart.org/sites/default/files/Fantasy%20Choir%201.mp3 |
| ChoirChordsBassMaster.mp3 | Choir Chords Bass Master | 45 s | CC0 1.0 | https://opengameart.org/sites/default/files/ChoirChordsBassMaster.mp3 |
| BattleLoop2.mp3 | Battle Loop 2 | 37 s | CC0 1.0 | https://opengameart.org/sites/default/files/BattleLoop2.ogg |
| Ancient_Power_Of_Serpents.mp3 | Ancient Power Of Serpents | 45 s | CC0 1.0 | https://opengameart.org/sites/default/files/Ancient_Power_Of_Serpents.ogg |

Tracks were not auditioned by the agent: they are selected for length and genre tags, and she can
change or drop the track per project. The file list above is the licence evidence; if a track is
ever replaced, replace its row here in the same commit.

## Re-encoding (24 Dec)

The originals were re-encoded to 128 kbps stereo MP3, 44.1 kHz, trimmed to 45 seconds, so every
track has the same shape. A 320 kbps 53-second file stalled the in-browser export at 38%; the
uniform files export cleanly. Trimming and re-encoding does not change the licence: CC0 allows any
modification. Source URLs above are the originals.
