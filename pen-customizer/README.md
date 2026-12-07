# Perzonalize Pen

GitHub Pages serves `index.html` from the repository root. The browser version uses the compressed STL and builds the personalized insert in a Web Worker. It downloads the resulting STL through the browser. The browser engraver uses Manifold 3.5.5, OpenType.js 1.3.4, and Noto Sans CJK. Their licenses are in `vendor`.

## Local version

1. From this folder, run `node server.mjs` with Node.js 22 or newer.
2. Open [Perzonalize Pen](http://127.0.0.1:4173/) and click **Generate pen STL**. Enter an inscription for an engraved pen, or clear the field for an unengraved pen.
3. Open the file from `stl-exports` in your slicer in millimeters. The page also provides a **Download STL** link.

Keep the bundled `Pen_trial_1.stl.gz` or the original `Pen_trial_1.stl` beside the `pen-customizer` folder. The server uses the locally installed Blender 5.0 to engrave just the original insert mesh and combines it with the rest of the supplied STL. For another Blender installation path, set `PEN_BLENDER_EXE` to its executable path before starting the server. The on-page preview is illustrative.

The STL generator accepts up to 32 characters and uses installed Windows fonts for Latin and Chinese text. Longer inscriptions are scaled to fit the insert. Characters missing from the installed engraving fonts are reported before export.

The filename matches the engraving text, for example `2027 Bob.stl` or `2027 小明.stl`. An empty field generates `Unengraved Pen.stl`. Windows-prohibited characters become underscores in the filename. Repeat exports add a number to preserve earlier files.

To generate from another local client, send `POST /api/stl` with JSON `{"text":"2027 Bob"}` for engraving or `{}` for a blank insert. Set `Origin` to the workbench address. With `Accept: application/json` the response contains the filename, local path, and download URL. Otherwise it returns the STL as an attachment.
