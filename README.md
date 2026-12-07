# Perzonalize Pen

Generate a personalized or unengraved pen STL from the bundled template. The app can read `Pen_trial_1.stl.gz` directly or use an original `Pen_trial_1.stl` placed beside it.

The [GitHub Pages version](https://sophimotion.github.io/pen/) generates the mesh in your browser. Enter an engraving or leave it blank, click **Generate pen STL**, then click **Download STL**.

## Local version

On Windows with Node.js 22 or newer and Blender 5.0 installed, run this from the repository root.

```powershell
node pen-customizer/server.mjs
```

Open [Perzonalize Pen](http://127.0.0.1:4173/). Enter an engraving or leave the field blank, then select **Generate pen STL**. Exports are saved locally in `stl-exports`.

See the [app README](pen-customizer/README.md) for setup and API details.
