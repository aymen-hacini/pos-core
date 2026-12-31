# Tutorial videos

Narrated MP4 tutorials in Algerian Arabic, filmed from the real app: 41 features, 120 videos in four sets
(`البقالة`, `المطعم`, `الملابس`, `عام لكل النشاطات`). The scripts are in `videos/`. Change a sentence there and only that
sentence needs a new voice clip, whichever films use it.

Needs Playwright with Chromium, and ffmpeg.

```
npx vite --port 1420                          # the app the films are recorded from
cd tutorials
node build.mjs --still grocery/sale           # one picture per step, to check a script quickly
node build.mjs --jobs 2 grocery               # films, in /tmp/tutorials/out (TUTORIALS_DIR changes it)
```

Voices:

```
node takes.mjs                                # what still has no voice
node takes.mjs profit+staff                   # the text to read, saved as /tmp/tutorials/takes/profit+staff.json
node split-voice.mjs /tmp/tutorials/takes/profit+staff.mp3 -v    # cuts the recording into one clip per sentence
```

The voice is "Ilyas Osm - Natural" on ElevenLabs, model `eleven_v4`. A sentence without a clip is filmed silently, with its subtitle.

**Voices made on the ElevenLabs free plan may not be used commercially, even after upgrading.** Before the
videos ship with the USB, empty the `voice` folder, voice every text again on a paid plan (about 17,000 characters) and rebuild.
