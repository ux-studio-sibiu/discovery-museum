// The wall composer's markup (composer-app.js mounts it): its stage, the walls straight on, and its panel's sections.
// One copy for both pages that show it: composer.html, and the main page's compose tab.

// the room's walls seen straight on, side by side: each zone's photo straightened through its plane, the pictures
// hung on them, a row per variant. One is edited at a time, the others dimmed; a press on one picks it. The canvas fills
// the stage; the view zooms and moves on it (the camera).
export const STAGE_HTML = `
<canvas class="wall"></canvas>
<div class="drop-hint">Drop a picture</div>
<!-- on the room preview's name line, at the picture's right edge (composer-app.js drawPreview places it): the room's
     people in the preview too, set as the name line is -->
<div class="preview-toggles" hidden>
  <label class="preview-toggle" title="Show the camera's eye level in the preview: the horizon, where the walls' level lines meet"><input type="checkbox" id="previewEye">eye level</label>
  <label class="preview-toggle" title="Show the room's people in the preview, as they stand on the main page"><input type="checkbox" id="previewPeople">people</label>
</div>
<span class="stage-badge" role="status" aria-live="polite"></span>
`;

export const PANEL_HTML = `
<!-- variants: the room's walls again, a row each on the stage, the same zones with other pictures and backgrounds
     (composer.js). A row each here: a click edits it, the copy button duplicates it, the trashcan (twice) takes
     it away. The + adds an empty one. The main page shows one variant at a time. -->
<div class="grp" data-section="variants">
  <h3>Variants<button id="addVariant" class="iconbtn" data-mark="plus" title="Add a variant" aria-label="Add a variant"></button></h3>
  <div class="grp-body">
    <div class="zone-list variant-list" role="list" aria-label="The walls' variants"></div>
  </div>
</div>
<div class="grp" data-section="add" data-fold="add">
  <h3><span class="chev"></span>Add a picture<select id="pickFolder" class="header-filter" aria-label="Folder" title="Show the pictures of one folder"><option value="">all</option></select></h3>
  <div class="grp-body">
    <!-- The design system's image picker: a square tile for each picture of the art folder (catalog.js listArt,
         put in before the action tiles), then its dotted action tiles: a text, a random photo and an upload -->
    <div class="picture-picker" role="list" aria-label="Pictures to hang">
      <button type="button" id="addText" class="image-tile action-tile text-tile" data-mark="text" title="Hang a text: framed, on paper or straight on the wall, as a picture is"><span class="tile-name">Text</span></button>
      <button type="button" id="addRandom" class="image-tile action-tile random-tile" data-mark="randomize" title="Hang a random photo (picsum.photos)"><span class="tile-name">Random<br>photo</span></button>
      <label class="image-tile action-tile upload-tile" data-mark="upload" title="Hang a picture or a video of your own (the video plays muted, looping): it is kept in this browser"><input type="file" id="upload" accept="image/*,video/*" hidden><span class="tile-name">Upload</span></label>
    </div>
  </div>
</div>
<div class="grp item-group" data-section="item">
  <h3><span class="item-title">Picture</span><button id="itemFit" class="iconbtn" data-mark="fit-picture" title="Fit to picture" aria-label="Fit to the picture's proportions"></button><button id="itemBack" class="iconbtn" data-mark="to-back" title="To back: behind the picture under it" aria-label="To back"></button><button id="itemFront" class="iconbtn" data-mark="to-front" title="To front: over the picture above it" aria-label="To front"></button><button id="itemDelete" class="iconbtn" data-mark="trash" title="Take this picture off the wall (Delete)" aria-label="Delete picture"></button></h3>
  <div class="grp-body">
    <p class="item-empty">Pick a picture on the wall, or add one.</p>
    <div class="item-controls">
      <!-- Size and turn are set on the wall itself (the corner handles, the knob, the arrow keys). How the picture is
           mounted: framed with a passe-partout (frame and bevelled mat), or unframed on a plain sheet of paper, its
           edge torn (one of the raum project's four torn edges). Each shows its own settings only. -->
      <!-- the picture itself: its thumb (a click drops down the art folders' pictures, with their folder filter, to
           put one in its place), the dice (a random photo in its place) and the + (a file of your own); each keeps
           its size on the wall. Its crop: double-click it on the wall, then drag
           to move the picture in its window and the wheel (or zoom here) to zoom; the side handles reshape it. -->
      <div class="row pic-row"><label>image</label>
        <button type="button" id="picPick" class="pic-thumb" popovertarget="picPop" title="Pick another picture" aria-label="Pick another picture"></button>
        <button type="button" id="picRandom" class="iconbtn" data-mark="randomize" title="A random photo" aria-label="Random picture"></button>
        <!-- a picture or a video of your own, kept in this browser -->
        <button type="button" id="picUploadButton" class="iconbtn" data-mark="plus" title="Upload your own" aria-label="Upload a picture"></button><input type="file" id="picReplace" accept="image/*,video/*" hidden>
      </div>
      <!-- the pictures to put in its place, dropping down under the thumb (composer.js buildPicker): the art folders'
           tiles, one folder at a time as the add section's filter (the two kept the same), the picture's own outlined -->
      <div id="picPop" class="drop-pop tile-pop pic-pop" popover>
        <div class="pop-head"><select id="picFolder" aria-label="Folder" title="Show one folder"><option value="">all</option></select></div>
        <div class="texture-grid"></div>
      </div>
      <!-- a text instead (text-item.js): its words (a line break for a new line), its letters' size and colour; its
           window fits the text when they change -->
      <div class="row text-row"><label>text</label><textarea data-key="text" rows="2" spellcheck="false" title="The text: a line break starts a new line"></textarea></div>
      <div class="row text-size-row"><label>font size</label><input type="range" data-key="text-size" min="4" max="120" step="1" value="12" title="The letters' height"><output>12</output><input type="color" data-key="text-color" value="#1b1b1b" aria-label="Text colour" title="The letters' colour"></div>
      <div class="row"><label>zoom</label><input type="range" data-key="zoom" min="1" max="4" step="0.01" value="1" title="How far the picture is zoomed in its window: 1 just covers it. Double-click the picture to move it in its window (drag) and zoom it (wheel)"><output>1.00</output></div>
      <!-- the picture's colour: a button dropping down its four adjustments (0: as it is), the frame, mat and paper as
           they are; marked while any is set -->
      <div class="row adjust-row"><label>colour</label><button type="button" id="adjustPick" class="uploadbtn adjust-pick" popovertarget="adjustPop" title="Adjust colour"><span class="adjust-swatch"></span>Adjust</button></div>
      <div id="adjustPop" class="drop-pop adjust-pop" popover>
        <div class="row"><label>brightness</label><input type="range" data-key="brightness" min="-0.5" max="0.5" step="0.01" value="0" title="Lighter or darker"><output>0.00</output></div>
        <div class="row"><label>contrast</label><input type="range" data-key="contrast" min="-0.5" max="0.5" step="0.01" value="0" title="More or less contrast"><output>0.00</output></div>
        <div class="row"><label>saturation</label><input type="range" data-key="saturation" min="-1" max="1" step="0.01" value="0" title="Stronger or greyer colour"><output>0.00</output></div>
        <div class="row"><label>hue</label><input type="range" data-key="hue" min="-180" max="180" step="1" value="0" title="Shift the colours"><output>0</output></div>
        <div class="btnrow"><button type="button" id="adjustReset" class="uploadbtn" title="Back to as it is">Reset</button></div>
      </div>
      <!-- multiply: on the main page the room's light and shade show through it; unticked it is laid on as it is -->
      <div class="row"><label for="c_multiply">multiply</label><input id="c_multiply" type="checkbox" data-key="multiply" title="On the main page, multiply this picture onto the wall, so the room's light and shade show through it. Unticked, it is laid on as it is, in its own colours"></div>
      <!-- interactive: on the main page a click on it, once found, opens it in the lightbox; unticked it is only seen -->
      <div class="row"><label for="c_interactive">interactive</label><input id="c_interactive" type="checkbox" data-key="interactive" checked title="Opens on a click"></div>
      <div class="row"><label for="c_mount">mount</label><select id="c_mount" data-key="mount" title="How it is mounted">
        <option value="mat">passe-partout</option>
        <option value="paper">paper</option>
        <option value="plain">plain</option>
        <option value="canvas">canvas</option>
      </select></div>
      <div class="row frame-row"><label>frame</label><input type="range" data-key="frame" min="0" max="15" step="0.5" value="2" title="The frame's width; 0 for none"><output>2</output><input type="color" data-key="frame-color" value="#1b1b1b" aria-label="Frame colour" title="The frame's colour"></div>
      <!-- a canvas's thickness: how far its front stands off the wall (depth), in the panel's steps -->
      <div class="row depth-row"><label>thickness</label><input type="range" data-key="depth" min="0" max="40" step="0.5" value="4" title="Canvas thickness"><output>4</output><button type="button" id="depthDial" class="iconbtn row-cog" popovertarget="depthPop" data-mark="settings" title="Thickness on a dial" aria-label="Thickness dial"></button></div>
      <!-- the thickness dial, as the shadow's: the knob's angle is where the canvas's sides show, its distance from the
           middle the thickness. Double-click: the sides follow the photographer's place again (auto). The hidden
           slider keeps the direction, -1 for auto. -->
      <div id="depthPop" class="drop-pop dial-pop" popover>
        <input type="range" data-key="depth-dir" min="-1" max="360" step="1" value="-1" hidden>
        <div class="dial" title="Double-click for auto"><div class="dial-side"></div><div class="dial-picture"></div><div class="dial-knob"></div></div>
        <p class="dial-readout"><span class="dial-dir">auto</span><span class="dial-strength">4</span></p>
      </div>
      <div class="row edge-row"><label>torn edge</label><div class="chips edge-chips">
        <label class="edge-none" title="Not torn: a straight edge"><input type="radio" name="edge" data-key="edge" value="0">0</label>
        <label title="Finely torn"><input type="radio" name="edge" data-key="edge" value="1" checked>1</label>
        <label title="Finely torn"><input type="radio" name="edge" data-key="edge" value="2">2</label>
        <label title="Finely torn"><input type="radio" name="edge" data-key="edge" value="3">3</label>
        <label title="Gently torn"><input type="radio" name="edge" data-key="edge" value="4">4</label>
      </div></div>
      <div class="row mat-row"><label class="mat-label">passe-partout</label><input type="range" data-key="mat" min="0" max="30" step="0.5" value="6" title="The mat round the picture; 0 for none"><output>6</output><input type="color" data-key="mat-color" value="#f4f1ea" aria-label="Passe-partout colour" title="The mat's colour"></div>
      <div class="row shadow-row"><label>shadow</label><input type="range" data-key="shadow" min="0" max="1" step="0.05" value="0.5" title="The drop shadow's strength; its direction on the dial (the cog)"><output>0.50</output><button type="button" id="shadowDial" class="iconbtn row-cog" popovertarget="shadowPop" data-mark="settings" title="Set the shadow on a dial: drag round for its direction, in and out for its strength" aria-label="Shadow dial"></button></div>
      <!-- the shadow dial, dropping down under the cog (composer.js): the picture in the middle, its shadow falling the
           knob's way; the knob's angle is the direction, its distance from the middle the strength. Shift snaps to
           15 degrees. The direction has no slider of its own: the hidden one keeps it for the panel's handlers. -->
      <div id="shadowPop" class="drop-pop dial-pop" popover>
        <input type="range" data-key="shadow-dir" min="0" max="360" step="1" value="149" hidden>
        <div class="dial"><div class="dial-shadow"></div><div class="dial-picture"></div><div class="dial-knob"></div></div>
        <p class="dial-readout"><span class="dial-dir">149°</span><span class="dial-strength">0.50</span></p>
      </div>
      <div class="btnrow spaced">
        <button type="button" id="itemCopy" title="Hang another of this, beside it">duplicate</button>
      </div>
    </div>
  </div>
</div>
<div class="grp" data-section="wall" data-fold="wall" data-fold-shut>
  <h3><span class="chev"></span>Wall<button id="clearWall" class="iconbtn" data-mark="trash" title="Take every picture off this wall (Ctrl+Z brings them back)" aria-label="Clear the wall"></button></h3>
  <div class="grp-body">
    <!-- the wall's background, behind the pictures: a wall texture (the button: its thumbnail; it drops down the
         photos in art/wall-textures, referred to by their path there), a solid colour (the swatch), or a photo of
         your own (the +, kept in this browser). Each replaces the others. -->
    <div class="row bg-row"><label>background</label>
      <button type="button" id="bgPick" class="uploadbtn bg-pick" popovertarget="bgPop" title="Choose a wall texture to cover this wall, behind its pictures (from art/wall-textures)"><span class="bg-thumb"></span>Photo</button>
      <input type="color" id="bgColor" value="#e9e4da" title="A solid colour for this wall, behind its pictures (replaces a photo)" aria-label="Background colour">
      <button type="button" id="bgUploadButton" class="iconbtn" data-mark="plus" aria-label="Upload a background photo" title="Upload a photo of your own to cover this wall (kept in this browser; put it in art/wall-textures for anyone else)"></button><input type="file" id="bgUpload" accept="image/*" hidden>
      <button type="button" id="bgRemove" class="iconbtn" data-mark="trash" title="Take the background off (Ctrl+Z brings it back)" aria-label="Remove background" hidden></button>
    </div>
    <!-- the wall textures, dropping down under the Photo button: a tile each (composer.js buildTextures) -->
    <div id="bgPop" class="drop-pop tile-pop" popover><div class="texture-grid"></div></div>
    <div class="row bg-scale-row bg-option" hidden><label>scale</label><input type="range" id="bgScale" min="0.05" max="2" step="0.01" value="1" title="The background's size: 1 covers the wall, smaller repeats it as tiles, larger zooms in. Drag the photo on the wall to move it, double-click it to put it back in the middle"><output>1.00</output></div>
    <div class="row bg-option" hidden><label>rotation</label><input type="range" id="bgRot" min="-180" max="180" step="1" value="0" title="The background turned round the wall's middle, in degrees"><output>0</output></div>
    <div class="row bg-option" hidden><label for="bgMirror">mirror</label><input id="bgMirror" type="checkbox" title="Every other tile flipped, so the tiles meet seamlessly (shows once the photo repeats: scale below 1, or moved)"></div>
        <!-- the background photo's colour: the same drop-down and four adjustments as a picture's (0: as it is) -->
    <div class="row adjust-row bg-option" hidden><label>colour</label><button type="button" id="bgAdjustPick" class="uploadbtn adjust-pick" popovertarget="bgAdjustPop" title="Adjust colour"><span class="adjust-swatch"></span>Adjust</button></div>
    <div id="bgAdjustPop" class="drop-pop adjust-pop" popover>
      <div class="row"><label>brightness</label><input type="range" id="bgBrightness" min="-0.5" max="0.5" step="0.01" value="0" title="Lighter or darker"><output>0.00</output></div>
      <div class="row"><label>contrast</label><input type="range" id="bgContrast" min="-0.5" max="0.5" step="0.01" value="0" title="More or less contrast"><output>0.00</output></div>
      <div class="row"><label>saturation</label><input type="range" id="bgSaturation" min="-1" max="1" step="0.01" value="0" title="Stronger or greyer colour"><output>0.00</output></div>
      <div class="row"><label>hue</label><input type="range" id="bgHue" min="-180" max="180" step="1" value="0" title="Shift the colours"><output>0</output></div>
      <div class="btnrow"><button type="button" id="bgAdjustReset" class="uploadbtn" title="Back to as it is">Reset</button></div>
    </div>
    <div class="row bg-option" hidden><label>opacity</label><input type="range" id="bgOpacity" min="0" max="1" step="0.01" value="1" title="How solid the background is: 1 covers the wall, lower lets the wall show through"><output>1.00</output></div>
    <!-- the zone's own edges, as on the main page's zone settings (saved with the zone): what paint can reach -->
    <div class="row"><label>padding</label><input type="range" id="wallPad" min="0" max="0.1" step="0.002" value="0" title="How far in from the zone's outline the paint stops, with a hard edge (a share of the photo's height); the soft edge starts from there"><output>0.000</output></div>
    <div class="row"><label>soft edge</label><input type="range" id="wallSoft" min="0" max="0.2" step="0.005" value="0.04" title="How far in from the outline (or the padding) the wall fades in, a share of the photo's height"><output>0.040</output></div>
    <div class="row"><label for="c_snap">snap</label><input id="c_snap" type="checkbox" checked title="Pictures snap to the plane's middle and to each other's centres and edges"></div>
    <div class="btnrow spaced">
      <button type="button" id="saveImage" class="export-image" title="Export the wall straight on, with its pictures, as a JPEG of about 300 KB">Export img</button>
    </div>
  </div>
</div>
`;
